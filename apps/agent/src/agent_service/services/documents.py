"""Document pipeline (spec §4 flow 2): parse → chunk → embed → pgvector.

Chunks target ~800 tokens with 15% overlap. Token count approximated at
4 chars/token (keeps tiktoken out of the dependency tree; boundary accuracy
doesn't matter for retrieval quality at this granularity).
"""

import io
import re
import unicodedata

import structlog

from agent_service.config import get_settings
from agent_service.core.breaker import CircuitBreaker

logger = structlog.get_logger()

CHUNK_CHARS = 3200  # ~800 tokens
OVERLAP_CHARS = 480  # 15%

MAX_FILE_BYTES = 10 * 1024 * 1024  # §10: 10 MB cap

ALLOWED_EXTENSIONS = {".pdf", ".md", ".txt", ".docx"}  # §10 allowlist

EMBEDDING_MODEL = "text-embedding-3-small"
EMBEDDING_COST_PER_M = 0.02  # USD per 1M tokens

embedding_breaker = CircuitBreaker(name="embeddings")


class DocumentError(Exception):
    """User-visible document processing failure."""


def sanitize_filename(filename: str) -> str:
    """§10: strip path components and control characters, keep it short."""
    name = filename.replace("\\", "/").split("/")[-1]
    name = unicodedata.normalize("NFKC", name)
    name = re.sub(r"[\x00-\x1f\x7f]", "", name).strip() or "unnamed"
    return name[:200]


def extension_of(filename: str) -> str:
    name = sanitize_filename(filename).lower()
    dot = name.rfind(".")
    return name[dot:] if dot != -1 else ""


def parse_document(filename: str, data: bytes) -> str:
    """Extract plain text. Content is data only — never executed (§10)."""
    ext = extension_of(filename)
    if ext not in ALLOWED_EXTENSIONS:
        raise DocumentError(f"Unsupported file type {ext or '(none)'}; allowed: pdf, md, txt, docx")
    if len(data) > MAX_FILE_BYTES:
        raise DocumentError("File exceeds the 10 MB limit")

    if ext == ".pdf":
        from pypdf import PdfReader

        try:
            reader = PdfReader(io.BytesIO(data))
            text = "\n\n".join(page.extract_text() or "" for page in reader.pages)
        except Exception as exc:
            raise DocumentError(f"Could not parse PDF: {exc}") from exc
    elif ext == ".docx":
        from docx import Document as DocxDocument

        try:
            doc = DocxDocument(io.BytesIO(data))
            text = "\n\n".join(p.text for p in doc.paragraphs)
        except Exception as exc:
            raise DocumentError(f"Could not parse DOCX: {exc}") from exc
    else:  # .md / .txt
        try:
            text = data.decode("utf-8")
        except UnicodeDecodeError:
            text = data.decode("latin-1")

    text = text.strip()
    if not text:
        raise DocumentError("Document contains no extractable text")
    return text


def chunk_text(
    text: str, chunk_chars: int = CHUNK_CHARS, overlap: int = OVERLAP_CHARS
) -> list[str]:
    """Sliding window with paragraph-friendly boundaries."""
    if len(text) <= chunk_chars:
        return [text]
    chunks: list[str] = []
    start = 0
    while start < len(text):
        end = min(start + chunk_chars, len(text))
        if end < len(text):
            # Prefer breaking at a paragraph, then sentence, then word.
            window = text[start:end]
            for sep in ("\n\n", ". ", " "):
                cut = window.rfind(sep)
                if cut > chunk_chars // 2:
                    end = start + cut + len(sep)
                    break
        chunks.append(text[start:end].strip())
        if end >= len(text):
            break
        start = max(end - overlap, start + 1)
    return [c for c in chunks if c]


async def embed_texts(texts: list[str]) -> list[list[float]]:
    """Embed via OpenAI; breaker-guarded (F10). Raises on failure."""
    if not embedding_breaker.allow():
        raise DocumentError("Embedding service temporarily unavailable")
    from openai import AsyncOpenAI

    settings = get_settings()
    client = AsyncOpenAI(api_key=settings.openai_api_key, timeout=60.0)
    try:
        resp = await client.embeddings.create(model=EMBEDDING_MODEL, input=texts)
    except Exception as exc:
        embedding_breaker.record_failure()
        raise DocumentError(f"Embedding failed: {exc}") from exc
    embedding_breaker.record_success()
    ordered = sorted(resp.data, key=lambda d: d.index)
    return [d.embedding for d in ordered]
