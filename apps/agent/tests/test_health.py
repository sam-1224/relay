from typing import Any
from unittest.mock import patch

from fastapi.testclient import TestClient

import agent_service.api.health as health


def _fresh_cache() -> Any:
    """Reset the readyz component cache between tests."""
    health._cache = {}
    health._cache_at = 0.0


def test_healthz_always_200(client: TestClient) -> None:
    resp = client.get("/healthz")
    assert resp.status_code == 200
    assert resp.json() == {"status": "alive"}


def test_healthz_carries_request_id(client: TestClient) -> None:
    resp = client.get("/healthz")
    assert resp.headers.get("x-request-id")


def test_request_id_passthrough(client: TestClient) -> None:
    resp = client.get("/healthz", headers={"x-request-id": "test-id-123"})
    assert resp.headers["x-request-id"] == "test-id-123"


def test_readyz_503_when_db_down(client: TestClient) -> None:
    _fresh_cache()
    with (
        patch.object(health, "_check_db", return_value="down"),
        patch.object(health, "_check_redis", return_value="down"),
    ):
        resp = client.get("/readyz")
    assert resp.status_code == 503
    body = resp.json()
    assert body["status"] == "not_ready"
    assert body["components"]["database"] == "down"


def test_readyz_200_when_db_up_redis_down(client: TestClient) -> None:
    """Redis down is degraded, not dead (fallback F5)."""
    _fresh_cache()
    with (
        patch.object(health, "_check_db", return_value="ok"),
        patch.object(health, "_check_redis", return_value="down"),
    ):
        resp = client.get("/readyz")
    assert resp.status_code == 200
    assert resp.json()["components"]["redis"] == "down"


def test_status_degraded_when_component_down(client: TestClient) -> None:
    _fresh_cache()
    with (
        patch.object(health, "_check_db", return_value="ok"),
        patch.object(health, "_check_redis", return_value="down"),
    ):
        resp = client.get("/v1/status")
    assert resp.status_code == 200
    assert resp.json()["status"] == "degraded"


def test_status_outage_when_db_down(client: TestClient) -> None:
    _fresh_cache()
    with (
        patch.object(health, "_check_db", return_value="down"),
        patch.object(health, "_check_redis", return_value="ok"),
    ):
        resp = client.get("/v1/status")
    assert resp.json()["status"] == "outage"


def test_readyz_result_cached(client: TestClient) -> None:
    _fresh_cache()
    with (
        patch.object(health, "_check_db", return_value="ok") as db_mock,
        patch.object(health, "_check_redis", return_value="ok"),
    ):
        client.get("/readyz")
        client.get("/readyz")
    assert db_mock.call_count == 1
