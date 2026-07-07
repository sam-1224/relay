"""Local dev entrypoint.

Windows only: uvicorn hard-codes ProactorEventLoop on Windows (see
uvicorn.loops.asyncio.asyncio_loop_factory) whenever it isn't managing a
reload/worker subprocess — it ignores any event loop policy we set
ourselves. ProactorEventLoop breaks asyncpg's direct-TLS connect to Neon
(TCP connects fine, SSL negotiation fails with ConnectionRefusedError).
Patching uvicorn's factory to always hand back SelectorEventLoop fixes it.
Not used in production — the Dockerfile runs uvicorn directly on Linux,
where this doesn't apply.

Reload is off here: uvicorn's --reload spins up a supervisor + child
process pair with its own (different) event-loop rules per process, which
would fight this patch. Restart manually after code changes on Windows.
"""

import asyncio
import sys

if sys.platform == "win32":
    import uvicorn.loops.asyncio as uvicorn_asyncio_loop

    uvicorn_asyncio_loop.asyncio_loop_factory = (
        lambda use_subprocess=False: asyncio.SelectorEventLoop
    )

import uvicorn  # noqa: E402

if __name__ == "__main__":
    uvicorn.run("agent_service.main:app", host="0.0.0.0", port=8000, reload=False)
