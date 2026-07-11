"""Document endpoints (spec §6): upload, list, retry (F4)."""

import asyncio
import uuid
from typing import Any

import structlog
from fastapi import APIRouter, Depends, File, UploadFile
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from agent_service.api.tasks import get_or_create_user
from agent_service.core.problems import ProblemException
from agent_service.core.security import get_current_clerk_id
from agent_service.db.models import DocChunk, Document
from agent_service.db.session import get_db, get_session_factory
from agent_service.services.documents import (
    ALLOWED_EXTENSIONS,
    MAX_FILE_BYTES,
    DocumentError,
    chunk_text,
    embed_texts,
    extension_of,
    parse_document,
    sanitize_filename,
)

logger = structlog.get_logger()
router = APIRouter(prefix="/v1", tags=["documents"])

PROCESS_ATTEMPTS = 3  # F4: retry job ×3, then user-visible retry button

# Raw bytes held in memory between upload and background processing.
# v1 single-instance only; object storage lands with multi-instance deploy.
_pending_files: dict[uuid.UUID, bytes] = {}


def _doc_json(doc: Document) -> dict[str, Any]:
    return {
        "id": str(doc.id),
        "filename": doc.filename,
        "status": doc.status,
        "size": doc.size,
        "created_at": doc.created_at.isoformat(),
    }


@router.post("/documents", status_code=202)
async def upload_document(
    file: UploadFile = File(...),
    clerk_id: str = Depends(get_current_clerk_id),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    user = await get_or_create_user(session, clerk_id)

    data = await file.read()
    if len(data) > MAX_FILE_BYTES:
        raise ProblemException(status_code=413, title="File exceeds the 10 MB limit")
    if not data:
        raise ProblemException(status_code=422, title="Empty file")

    filename = sanitize_filename(file.filename or "unnamed")
    ext = extension_of(filename)
    if ext not in ALLOWED_EXTENSIONS:
        raise ProblemException(
            status_code=422,
            title=f"Unsupported file type {ext or '(none)'}; allowed: pdf, md, txt, docx",
        )

    doc = Document(user_id=user.id, filename=filename, status="processing", size=len(data))
    session.add(doc)
    await session.commit()
    await session.refresh(doc)

    _pending_files[doc.id] = data
    asyncio.create_task(_process_document(doc.id))
    return {"doc_id": str(doc.id), "status": doc.status}


async def _process_document(doc_id: uuid.UUID) -> None:
    factory = get_session_factory()
    data = _pending_files.pop(doc_id, None)
    if data is None:
        return

    async with factory() as session:
        doc = await session.get(Document, doc_id)
        if doc is None:
            return
        filename = doc.filename

    last_error = ""
    for attempt in range(1, PROCESS_ATTEMPTS + 1):
        try:
            text = parse_document(filename, data)
            chunks = chunk_text(text)
            embeddings = await embed_texts(chunks)
            async with factory() as session:
                # Idempotent reprocess: clear any partial chunks first.
                existing = await session.execute(
                    select(DocChunk).where(DocChunk.document_id == doc_id)
                )
                for row in existing.scalars():
                    await session.delete(row)
                for idx, (content, embedding) in enumerate(zip(chunks, embeddings, strict=True)):
                    session.add(
                        DocChunk(
                            document_id=doc_id,
                            chunk_index=idx,
                            content=content,
                            embedding=embedding,
                        )
                    )
                doc = await session.get(Document, doc_id)
                if doc is not None:
                    doc.status = "ready"
                await session.commit()
            logger.info("document_ready", doc_id=str(doc_id), chunks=len(chunks))
            return
        except DocumentError as exc:
            last_error = str(exc)
            logger.warning(
                "document_process_failed",
                doc_id=str(doc_id),
                attempt=attempt,
                error=last_error,
            )
            await asyncio.sleep(min(2**attempt, 8))
        except Exception:
            logger.exception("document_process_crashed", doc_id=str(doc_id))
            last_error = "internal error"
            break

    _pending_files[doc_id] = data  # keep bytes so the retry endpoint can rerun
    async with factory() as session:
        doc = await session.get(Document, doc_id)
        if doc is not None:
            doc.status = "failed"
            await session.commit()
    logger.warning("document_failed", doc_id=str(doc_id), error=last_error)


@router.get("/documents")
async def list_documents(
    clerk_id: str = Depends(get_current_clerk_id),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    user = await get_or_create_user(session, clerk_id)
    result = await session.execute(
        select(Document).where(Document.user_id == user.id).order_by(Document.created_at.desc())
    )
    return [_doc_json(d) for d in result.scalars()]


@router.delete("/documents/{doc_id}", status_code=204)
async def delete_document(
    doc_id: uuid.UUID,
    clerk_id: str = Depends(get_current_clerk_id),
    session: AsyncSession = Depends(get_db),
) -> None:
    user = await get_or_create_user(session, clerk_id)
    doc = await session.get(Document, doc_id)
    if doc is None or doc.user_id != user.id:
        raise ProblemException(status_code=404, title="Document not found")
    _pending_files.pop(doc_id, None)
    await session.delete(doc)  # chunks cascade
    await session.commit()


@router.post("/documents/{doc_id}/retry", status_code=202)
async def retry_document(
    doc_id: uuid.UUID,
    clerk_id: str = Depends(get_current_clerk_id),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    user = await get_or_create_user(session, clerk_id)
    doc = await session.get(Document, doc_id)
    if doc is None or doc.user_id != user.id:
        raise ProblemException(status_code=404, title="Document not found")
    if doc.status != "failed":
        raise ProblemException(status_code=409, title="Only failed documents can be retried")
    if doc_id not in _pending_files:
        raise ProblemException(
            status_code=410,
            title="Original file no longer available — please upload again",
        )
    doc.status = "processing"
    await session.commit()
    asyncio.create_task(_process_document(doc_id))
    return {"doc_id": str(doc_id), "status": "processing"}
