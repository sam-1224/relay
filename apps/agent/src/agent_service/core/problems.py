"""RFC-7807 problem+json error responses (spec §6)."""

from typing import Any

from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

PROBLEM_CONTENT_TYPE = "application/problem+json"


class ProblemException(Exception):
    def __init__(
        self,
        status_code: int,
        title: str,
        detail: str | None = None,
        type_: str = "about:blank",
        extra: dict[str, Any] | None = None,
    ) -> None:
        self.status_code = status_code
        self.title = title
        self.detail = detail
        self.type = type_
        self.extra = extra or {}


class QuotaExceededError(ProblemException):
    def __init__(self, tasks_used: int, quota: int) -> None:
        super().__init__(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            title="Monthly task quota exceeded",
            detail=f"You have used {tasks_used} of {quota} tasks this month.",
            type_="https://relay.dev/problems/quota-exceeded",
            extra={"tasks_used": tasks_used, "quota": quota},
        )


def _problem_response(
    request: Request,
    status_code: int,
    title: str,
    detail: str | None = None,
    type_: str = "about:blank",
    extra: dict[str, Any] | None = None,
) -> JSONResponse:
    body: dict[str, Any] = {
        "type": type_,
        "title": title,
        "status": status_code,
        "instance": str(request.url.path),
    }
    if detail:
        body["detail"] = detail
    if extra:
        body.update(extra)
    request_id = getattr(request.state, "request_id", None)
    headers = {"x-request-id": request_id} if request_id else {}
    return JSONResponse(
        status_code=status_code, content=body, media_type=PROBLEM_CONTENT_TYPE, headers=headers
    )


def register_problem_handlers(app: FastAPI) -> None:
    @app.exception_handler(ProblemException)
    async def problem_handler(request: Request, exc: ProblemException) -> JSONResponse:
        return _problem_response(
            request, exc.status_code, exc.title, exc.detail, exc.type, exc.extra
        )

    @app.exception_handler(StarletteHTTPException)
    async def http_handler(request: Request, exc: StarletteHTTPException) -> JSONResponse:
        return _problem_response(request, exc.status_code, str(exc.detail))

    @app.exception_handler(RequestValidationError)
    async def validation_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
        return _problem_response(
            request,
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "Validation error",
            extra={"errors": exc.errors()},
        )

    @app.exception_handler(Exception)
    async def unhandled_handler(request: Request, exc: Exception) -> JSONResponse:
        # Never leak internals; Sentry captures the traceback.
        return _problem_response(
            request, status.HTTP_500_INTERNAL_SERVER_ERROR, "Internal server error"
        )
