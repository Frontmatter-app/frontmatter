"""How Alembic reaches this server's database.

Two callers, one path. The **CLI** (`alembic -c server/alembic.ini upgrade
head`) arrives with nothing but the ini file and has to open its own engine.
The **server** arrives during startup with an open async connection already in
hand, passed through `config.attributes["connection"]`, because it is inside a
running event loop and `asyncio.run` would refuse.

The URL comes from `Settings` rather than from the ini file, so there is exactly
one answer to "which database" — `FM_DATABASE_URL` — and no checked-in second
copy of it to run a migration against by accident.
"""
from __future__ import annotations

import asyncio
from logging.config import fileConfig

from alembic import context
from sqlalchemy.ext.asyncio import async_engine_from_config
from sqlalchemy import pool

from server.config import get_settings
from server.db import Base
from server import models  # noqa: F401  (registers the mappers Base.metadata needs)

config = context.config

if config.config_file_name is not None and not context.config.attributes.get("connection"):
    fileConfig(config.config_file_name)

target_metadata = Base.metadata


def _url() -> str:
    return get_settings().database_url


def _configure(connection) -> None:
    context.configure(
        connection=connection,
        target_metadata=target_metadata,
        # SQLite cannot ALTER a column, so any change to one has to be done by
        # rebuilding the table. Batch mode does that automatically and is a
        # no-op on Postgres, so it costs nothing to leave on and saves writing
        # every future migration twice.
        render_as_batch=True,
        compare_type=True,
    )


def run_migrations_offline() -> None:
    """Emit SQL to stdout instead of running it — `alembic upgrade head --sql`.

    Worth keeping working: it is how an operator who is not allowed to point a
    process at the production database reviews what a release will do to it.
    """
    context.configure(
        url=_url(),
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        render_as_batch=True,
    )
    with context.begin_transaction():
        context.run_migrations()


def _run(connection) -> None:
    _configure(connection)
    with context.begin_transaction():
        context.run_migrations()


async def run_migrations_online() -> None:
    connectable = async_engine_from_config(
        {"sqlalchemy.url": _url()},
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )
    async with connectable.connect() as connection:
        await connection.run_sync(_run)
    await connectable.dispose()


connection = config.attributes.get("connection")

if context.is_offline_mode():
    run_migrations_offline()
elif connection is not None:
    # The server's path: already inside an event loop, on a connection the
    # caller owns and will commit.
    _run(connection)
else:
    asyncio.run(run_migrations_online())
