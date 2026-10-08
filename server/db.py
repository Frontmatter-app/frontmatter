"""Database session management.

SQLAlchemy async throughout, so the same code runs on SQLite (the default —
one file, no service to operate) and Postgres (when a deployment outgrows it).
Nothing above this module names either engine.
"""
from __future__ import annotations

from collections.abc import AsyncGenerator
from pathlib import Path
from typing import TYPE_CHECKING

from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase

from server.config import get_settings

if TYPE_CHECKING:
    from alembic.config import Config


class Base(DeclarativeBase):
    pass


def _prepare_sqlite_path(url: str) -> None:
    """Creates the directory for a SQLite file before the engine opens it.

    SQLite will not create intermediate directories, so a default of
    `./data/frontmatter.db` fails on a clean checkout unless we do this.
    """
    marker = "sqlite+aiosqlite:///"
    if not url.startswith(marker):
        return
    raw = url[len(marker) :]
    if raw.startswith(":memory:") or not raw:
        return
    Path(raw).expanduser().resolve().parent.mkdir(parents=True, exist_ok=True)


_settings = get_settings()
_prepare_sqlite_path(_settings.database_url)

engine = create_async_engine(_settings.database_url, future=True)
async_session_maker = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)


_MIGRATIONS = Path(__file__).resolve().parent / "migrations"


def _alembic_config() -> "Config":
    """The same configuration `server/alembic.ini` describes, built in code.

    Not read from the ini file, because `script_location` there is relative and
    the server's working directory is not the repository root — in the container
    it is `/app`, with the package at `/app/server`. Deriving the path from
    `__file__` is the only version that is right in both places.
    """
    from alembic.config import Config

    config = Config()
    config.set_main_option("script_location", str(_MIGRATIONS))
    return config


def _run_command(connection, config, run) -> None:
    # `env.py` looks for this and uses the connection instead of opening its
    # own, which is what lets migrations run inside the already-running event
    # loop of application startup.
    config.attributes["connection"] = connection
    run(config)


async def run_migrations(revision: str = "head", *, target: AsyncEngine | None = None) -> None:
    """Moves a database to `revision`, up or down.

    `target` exists so a test can point this at a throwaway file instead of the
    process's own database. Everything else calls it with neither argument.
    """
    from alembic import command

    from server import models  # noqa: F401  (registers mappers)

    config = _alembic_config()
    direction = command.downgrade if revision == "base" else command.upgrade

    async with (target or engine).begin() as connection:
        await connection.run_sync(
            _run_command, config, lambda cfg: direction(cfg, revision)
        )


async def migrate() -> None:
    """Brings the database up to the current schema, at startup.

    Migrations run in-process rather than as a separate deploy step, because
    the deployment story this project promises is `docker compose up` and a
    second command to remember is a second command to forget. It is safe for
    exactly one process — which is what the server is, deliberately, since a
    room's Yjs document lives in one process's memory and a second worker would
    put two editors of one file in separate processes. If that ever changes,
    this moves to an entrypoint that runs once.

    It replaces `create_all`. The difference is that `create_all` could only
    ever *add* tables: it silently ignored a column that had changed type, an
    index that had been dropped, or a constraint added since the table was
    made. Every deployment past its first boot was quietly running a schema
    nobody had described.
    """
    await run_migrations("head")


async def get_async_session() -> AsyncGenerator[AsyncSession, None]:
    async with async_session_maker() as session:
        yield session
