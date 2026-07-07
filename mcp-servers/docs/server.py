"""Relay docs MCP server — document tools over FastMCP.

Week 1: skeleton with tool signatures. Week 3 wires parsing (pypdf),
chunking (~800 tokens, 15% overlap), embeddings (text-embedding-3-small),
and pgvector semantic search per spec §4 flow 2.
"""

from fastmcp import FastMCP

mcp = FastMCP(
    "relay-docs",
    instructions=(
        "Tools for reading and semantically searching the user's uploaded "
        "documents. Results include chunk IDs suitable for citation."
    ),
)


@mcp.tool
def list_documents(user_id: str) -> list[dict[str, str]]:
    """List the user's uploaded documents with status."""
    # Week 3: query Postgres documents table scoped to user_id.
    return []


@mcp.tool
def search_documents(user_id: str, query: str, top_k: int = 5) -> list[dict[str, str]]:
    """Semantic search over the user's document chunks.

    Returns chunks with `chunk_id`, `document`, and `content` — cite chunk_id.
    """
    # Week 3: embed query, pgvector cosine search scoped to user_id.
    return []


@mcp.tool
def get_chunk(user_id: str, chunk_id: str) -> dict[str, str]:
    """Fetch a single chunk by ID for citation verification."""
    # Week 3: SELECT by chunk id, enforce user scoping.
    return {"chunk_id": chunk_id, "content": ""}


if __name__ == "__main__":
    mcp.run()
