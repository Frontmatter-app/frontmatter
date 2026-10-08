from __future__ import annotations

import os
import tempfile

# Set before anything imports server.config, whose Settings are cached: tests
# must never touch a developer's real database or snapshot directory.
_tmp = tempfile.mkdtemp(prefix="frontmatter-tests-")
os.environ.setdefault("FM_DATABASE_URL", f"sqlite+aiosqlite:///{_tmp}/test.db")
os.environ.setdefault("FM_SNAPSHOT_PATH", f"{_tmp}/snapshots")
os.environ.setdefault("FM_SECRET_KEY", "test-secret-key-not-for-production")
os.environ.setdefault("FM_MAILER", "console")

# These tests are about rooms, grants and sockets, not about verification, and
# their repositories are invented — `acme/handbook` has no visibility for
# anybody to look up. Declaring a trusted deployment keeps them testing what
# they are for; the gate itself is exercised in `test_verification.py`, which
# flips this setting deliberately.
#
# It also keeps the suite offline: without it every grant would attempt a real
# request to api.github.com to ask whether an imaginary repository is public.
os.environ.setdefault("FM_ALLOW_UNVERIFIED_PRIVATE_ROOMS", "true")

import pytest  # noqa: E402


@pytest.fixture(scope="session")
def anyio_backend() -> str:
    return "asyncio"


async def reset_schema() -> None:
    """An empty database at the current schema, for a test that wants one.

    The `alembic_version` row has to go with the tables, and that is the whole
    reason this is a shared helper rather than four lines in each fixture.
    `drop_all` knows nothing about it, so leaving it behind tells the next
    `migrate()` that the schema it just destroyed is already present — and it
    does nothing, leaving the suite running against no tables at all.
    """
    from server.db import Base, engine, migrate

    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.drop_all)
        await connection.exec_driver_sql("DROP TABLE IF EXISTS alembic_version")
    await migrate()
