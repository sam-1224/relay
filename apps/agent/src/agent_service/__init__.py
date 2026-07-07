import asyncio
import sys

__version__ = "0.1.0"

if sys.platform == "win32":
    # ProactorEventLoop breaks asyncpg's direct-TLS connect against Neon
    # (SSL connect fails with ConnectionRefusedError even though the TCP
    # handshake itself succeeds). SelectorEventLoop doesn't have this bug.
    # Only affects local Windows dev — Railway prod runs Linux.
    asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())
