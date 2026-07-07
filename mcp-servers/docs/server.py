"""Relay docs MCP server — semantic search over the user's documents.

Tools query pgvector directly (same Postgres as the agent service).
Every tool takes user_id; the agent service injects it server-side from the
authenticated task context — the LLM never controls it (spec §10).

Env: DATABASE_URL (postgres:// form), OPENAI_API_KEY.
"""

import asyncio
import json
import os
import sys

import asyncpg
from fastmcp import FastMCP

if sys.platform == "win32":
    asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())

mcp = FastMCP(
    "relay-docs",
    instructions=(
        "Semantic search over the user's uploaded documents. Cite the "
        "chunk_id of every chunk used in an answer."
    ),
)

EMBEDDING_MODEL = "text-embedding-3-small"


def _dsn() -> str:
    url = os.environ.get("DATABASE_URL", "")
    # SQLAlchemy-style prefix → plain asyncpg DSN.
    return url.replace("postgresql+asyncpg://", "postgresql://", 1)


async def _connect() -> asyncpg.Connection:
    return await asyncpg.connect(_dsn(), statement_cache_size=0, timeout=10)


async def _embed_query(query: str) -> list[float]:
    from openai import AsyncOpenAI

    client = AsyncOpenAI(api_key=os.environ.get("OPENAI_API_KEY", ""), timeout=30.0)
    resp = await client.embeddings.create(model=EMBEDDING_MODEL, input=[query])
    return resp.data[0].embedding


@mcp.tool
async def list_documents(user_id: str) -> list[dict[str, str]]:
    """List the user's uploaded documents with status."""
    conn = await _connect()
    try:
        rows = await conn.fetch(
            """
            SELECT d.id, d.filename, d.status, d.created_at
            FROM documents d JOIN users u ON u.id = d.user_id
            WHERE u.id = $1::uuid
            ORDER BY d.created_at DESC
            """,
            user_id,
        )
        return [
            {
                "doc_id": str(r["id"]),
                "filename": r["filename"],
                "status": r["status"],
                "created_at": r["created_at"].isoformat(),
            }
            for r in rows
        ]
    finally:
        await conn.close()


@mcp.tool
async def search_documents(user_id: str, query: str, top_k: int = 5) -> list[dict[str, str]]:
    """Semantic search over the user's ready documents.

    Returns chunks with chunk_id, document filename, and content.
    REQUIRED: in your final answer, cite every chunk you used inline as
    [chunk:<chunk_id>] immediately after the claim it supports.
    """
    top_k = max(1, min(top_k, 10))
    embedding = await _embed_query(query)
    vector_literal = json.dumps(embedding)
    conn = await _connect()
    try:
        rows = await conn.fetch(
            """
            SELECT c.id AS chunk_id, d.filename, c.chunk_index, c.content,
                   1 - (c.embedding <=> $2::vector) AS similarity
            FROM doc_chunks c
            JOIN documents d ON d.id = c.document_id
            WHERE d.user_id = $1::uuid AND d.status = 'ready'
              AND c.embedding IS NOT NULL
            ORDER BY c.embedding <=> $2::vector
            LIMIT $3
            """,
            user_id,
            vector_literal,
            top_k,
        )
        return [
            {
                "chunk_id": str(r["chunk_id"]),
                "document": r["filename"],
                "chunk_index": str(r["chunk_index"]),
                "similarity": f"{r['similarity']:.3f}",
                "content": r["content"][:2000],
            }
            for r in rows
        ]
    finally:
        await conn.close()


@mcp.tool
async def get_chunk(user_id: str, chunk_id: str) -> dict[str, str]:
    """Fetch one chunk by ID (for citation verification / more context)."""
    conn = await _connect()
    try:
        row = await conn.fetchrow(
            """
            SELECT c.id, d.filename, c.chunk_index, c.content
            FROM doc_chunks c JOIN documents d ON d.id = c.document_id
            WHERE c.id = $1::uuid AND d.user_id = $2::uuid
            """,
            chunk_id,
            user_id,
        )
        if row is None:
            return {"error": "Chunk not found"}
        return {
            "chunk_id": str(row["id"]),
            "document": row["filename"],
            "chunk_index": str(row["chunk_index"]),
            "content": row["content"],
        }
    finally:
        await conn.close()


if __name__ == "__main__":
    mcp.run()
