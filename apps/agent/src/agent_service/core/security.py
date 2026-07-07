"""Clerk JWT verification via JWKS (spec §10)."""

import time
from typing import Any

import httpx
from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jose import JWTError, jwt

from agent_service.config import get_settings
from agent_service.core.problems import ProblemException

_bearer = HTTPBearer(auto_error=False)

_jwks_cache: dict[str, Any] = {}
_jwks_fetched_at: float = 0.0
_JWKS_TTL_S = 3600.0


class AuthError(ProblemException):
    def __init__(self, detail: str = "Invalid or missing credentials") -> None:
        super().__init__(status_code=401, title="Unauthorized", detail=detail)


async def _get_jwks() -> dict[str, Any]:
    global _jwks_cache, _jwks_fetched_at
    settings = get_settings()
    if not settings.clerk_jwks_url:
        raise AuthError("Auth not configured on server")
    now = time.monotonic()
    if _jwks_cache and now - _jwks_fetched_at < _JWKS_TTL_S:
        return _jwks_cache
    async with httpx.AsyncClient(timeout=5.0) as client:
        resp = await client.get(settings.clerk_jwks_url)
        resp.raise_for_status()
        _jwks_cache = resp.json()
        _jwks_fetched_at = now
    return _jwks_cache


async def verify_token(token: str) -> dict[str, Any]:
    settings = get_settings()
    jwks = await _get_jwks()
    try:
        header = jwt.get_unverified_header(token)
        key = next((k for k in jwks.get("keys", []) if k.get("kid") == header.get("kid")), None)
        if key is None:
            raise AuthError("Unknown signing key")
        claims: dict[str, Any] = jwt.decode(
            token,
            key,
            algorithms=["RS256"],
            issuer=settings.clerk_issuer or None,
            options={"verify_aud": False},
        )
        return claims
    except JWTError as exc:
        raise AuthError(str(exc)) from exc


async def get_current_clerk_id(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),  # noqa: B008
) -> str:
    if credentials is None:
        raise AuthError()
    claims = await verify_token(credentials.credentials)
    sub = claims.get("sub")
    if not isinstance(sub, str) or not sub:
        raise AuthError("Token missing subject")
    request.state.clerk_id = sub
    return sub
