"""Relay web-search MCP server — Tavily-backed (spec §3).

Run over stdio; the agent service launches it as a subprocess.
Requires TAVILY_API_KEY in the environment.
"""

import os

import httpx
from fastmcp import FastMCP

mcp = FastMCP(
    "relay-web-search",
    instructions=(
        "Live web search. Results include title, url, and content snippet — "
        "always cite the url of any result you use."
    ),
)

TAVILY_URL = "https://api.tavily.com/search"


@mcp.tool
async def web_search(query: str, max_results: int = 5) -> list[dict[str, str]]:
    """Search the live web. Returns results with title, url, and content snippet.

    Cite the url of every result used in an answer.
    """
    api_key = os.environ.get("TAVILY_API_KEY", "")
    if not api_key:
        raise RuntimeError("TAVILY_API_KEY not configured")
    max_results = max(1, min(max_results, 10))
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.post(
            TAVILY_URL,
            json={
                "api_key": api_key,
                "query": query,
                "max_results": max_results,
                # advanced: full-page extraction instead of snippet scraping —
                # basic depth misses JS-heavy pages (schedules, scores).
                "search_depth": "advanced",
                # Tavily's own synthesized answer rides along as extra signal.
                "include_answer": True,
            },
        )
        resp.raise_for_status()
        data = resp.json()
    results: list[dict[str, str]] = [
        {
            "title": r.get("title", ""),
            "url": r.get("url", ""),
            "content": (r.get("content") or "")[:2000],
        }
        for r in data.get("results", [])
    ]
    if data.get("answer"):
        results.insert(
            0,
            {
                "title": "Search engine summary (verify against sources below)",
                "url": "",
                "content": str(data["answer"])[:1500],
            },
        )
    return results


if __name__ == "__main__":
    mcp.run()
