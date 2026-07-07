from fastapi.testclient import TestClient


def test_404_is_problem_json(client: TestClient) -> None:
    resp = client.get("/nope")
    assert resp.status_code == 404
    assert resp.headers["content-type"].startswith("application/problem+json")
    body = resp.json()
    assert body["status"] == 404
    assert body["instance"] == "/nope"


def test_quota_error_shape() -> None:
    from agent_service.core.problems import QuotaExceededError

    err = QuotaExceededError(tasks_used=20, quota=20)
    assert err.status_code == 402
    assert err.extra == {"tasks_used": 20, "quota": 20}
