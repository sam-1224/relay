from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


def _find_env_file() -> Path | None:
    """Nearest .env walking up from this file (repo root in local dev).

    In the Docker image the tree is shallower (/app/src/...) and there is no
    .env at all — config comes from real env vars — so never index a fixed
    parents[n] (IndexError crashed the container on boot)."""
    for parent in Path(__file__).resolve().parents:
        candidate = parent / ".env"
        if candidate.is_file():
            return candidate
    return None


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=_find_env_file(), env_file_encoding="utf-8", extra="ignore"
    )

    app_name: str = "Relay"
    environment: str = "development"
    app_origin: str = "http://localhost:3000"  # CORS locked to app origin (spec §10)

    database_url: str = "postgresql+asyncpg://relay:relay@localhost:5432/relay"
    redis_url: str = "redis://localhost:6379/0"

    clerk_jwks_url: str = ""
    clerk_issuer: str = ""

    openai_api_key: str = ""
    google_api_key: str = ""
    tavily_api_key: str = ""

    # Where the bundled MCP servers live (set in the Docker image); empty →
    # resolve to <repo>/mcp-servers for local dev.
    mcp_servers_dir: str = ""
    github_token: str = ""

    # Agent loop caps (spec §4/F8)
    max_iterations: int = 8
    task_token_budget: int = 25_000

    # Timeout budgets (seconds) per spec §8
    llm_timeout_s: float = 60.0
    tool_timeout_s: float = 20.0
    db_timeout_s: float = 5.0
    redis_timeout_s: float = 0.5
    readyz_check_timeout_s: float = 2.0
    readyz_cache_ttl_s: float = 10.0


@lru_cache
def get_settings() -> Settings:
    return Settings()
