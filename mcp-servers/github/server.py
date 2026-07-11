"""Relay GitHub MCP server — READ-ONLY repo tools over the GitHub REST API.

Custom FastMCP server instead of the official github-mcp-server: the
official one ships as Docker/Go binary and includes write tools; this
one is ~100 lines and structurally incapable of writes (spec §14.1).

GITHUB_TOKEN optional — public repos work unauthenticated at lower
rate limits (60 req/h vs 5000 req/h).
"""

import base64
import os
from typing import Any

import httpx
from fastmcp import FastMCP

mcp = FastMCP(
    "relay-github",
    instructions=(
        "Read-only tools for public GitHub repositories. REQUIRED: include "
        "the html_url of every file, issue, commit, or repo you reference "
        "in your final answer as a markdown link."
    ),
)

API = "https://api.github.com"


def _headers() -> dict[str, str]:
    headers = {
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "relay-github-mcp",
    }
    token = os.environ.get("GITHUB_TOKEN", "")
    if token:
        headers["Authorization"] = f"Bearer {token}"
    return headers


async def _get(path: str, params: dict[str, Any] | None = None) -> Any:
    # follow_redirects: renamed/transferred repos 301 (e.g. tiangolo/typer
    # -> fastapi/typer); without this every tool call on them fails.
    async with httpx.AsyncClient(
        timeout=15.0, headers=_headers(), follow_redirects=True
    ) as client:
        resp = await client.get(f"{API}{path}", params=params)
        resp.raise_for_status()
        return resp.json()


@mcp.tool
async def get_repo_info(owner: str, repo: str) -> dict[str, Any]:
    """Repository overview: description, language, stars, topics, default branch."""
    data = await _get(f"/repos/{owner}/{repo}")
    return {
        "full_name": data.get("full_name"),
        "description": data.get("description"),
        "language": data.get("language"),
        "stars": data.get("stargazers_count"),
        "forks": data.get("forks_count"),
        "open_issues": data.get("open_issues_count"),
        "topics": data.get("topics", []),
        "default_branch": data.get("default_branch"),
        "license": (data.get("license") or {}).get("spdx_id"),
        "html_url": data.get("html_url"),
        "updated_at": data.get("updated_at"),
    }


@mcp.tool
async def list_directory(owner: str, repo: str, path: str = "") -> list[dict[str, str]]:
    """List files/directories at a path in the repo (default branch)."""
    data = await _get(f"/repos/{owner}/{repo}/contents/{path}")
    if isinstance(data, dict):  # single file
        data = [data]
    return [
        {"name": e["name"], "path": e["path"], "type": e["type"], "html_url": e["html_url"]}
        for e in data
    ]


@mcp.tool
async def get_file(owner: str, repo: str, path: str) -> dict[str, str]:
    """Fetch a file's content (text files, up to ~100 KB returned)."""
    data = await _get(f"/repos/{owner}/{repo}/contents/{path}")
    if data.get("type") != "file":
        return {"error": f"{path} is not a file"}
    if data.get("encoding") == "base64" and data.get("content"):
        try:
            content = base64.b64decode(data["content"]).decode("utf-8", errors="replace")
        except Exception:
            return {"error": "File is binary or could not be decoded"}
    else:
        content = data.get("content", "")
    return {
        "path": data["path"],
        "html_url": data["html_url"],
        "size": str(data.get("size", 0)),
        "content": content[:100_000],
    }


@mcp.tool
async def search_code(owner: str, repo: str, query: str) -> list[dict[str, str]]:
    """Search code inside one repository. Returns matching file paths."""
    data = await _get("/search/code", params={"q": f"{query} repo:{owner}/{repo}", "per_page": 10})
    return [
        {"path": item["path"], "html_url": item["html_url"]}
        for item in data.get("items", [])
    ]


@mcp.tool
async def list_issues(
    owner: str, repo: str, state: str = "open", limit: int = 10
) -> list[dict[str, str]]:
    """List recent issues (state: open|closed|all). Pull requests excluded."""
    limit = max(1, min(limit, 20))
    # The issues endpoint interleaves PRs; over-fetch so the PR filter
    # doesn't leave an empty result on PR-heavy repos.
    data = await _get(
        f"/repos/{owner}/{repo}/issues",
        params={"state": state, "per_page": 50, "sort": "updated"},
    )
    issues = [i for i in data if "pull_request" not in i]
    return [
        {
            "number": str(i["number"]),
            "title": i["title"],
            "state": i["state"],
            "html_url": i["html_url"],
            "updated_at": i["updated_at"],
        }
        for i in issues[:limit]
    ]


@mcp.tool
async def list_commits(owner: str, repo: str, limit: int = 10) -> list[dict[str, str]]:
    """Recent commits on the default branch."""
    limit = max(1, min(limit, 20))
    data = await _get(f"/repos/{owner}/{repo}/commits", params={"per_page": limit})
    return [
        {
            "sha": c["sha"][:10],
            "message": c["commit"]["message"].split("\n")[0][:150],
            "author": (c["commit"]["author"] or {}).get("name", ""),
            "date": (c["commit"]["author"] or {}).get("date", ""),
            "html_url": c["html_url"],
        }
        for c in data
    ]


if __name__ == "__main__":
    mcp.run()
