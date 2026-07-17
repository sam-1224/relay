from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

# apps/agent/src/agent_service/config.py -> repo root is 4 parents up.
# Resolved by file location, not cwd, so `.env` loads whether commands run
# from the repo root or from apps/agent.
_REPO_ROOT_ENV = Path(__file__).resolve().parents[4] / ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=_REPO_ROOT_ENV, env_file_encoding="utf-8", extra="ignore"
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
