"""The schema, and the databases it has to meet.

Three of these tests are about the transition rather than the migration. Every
deployment that exists was built by `create_all` and has never heard of
`alembic_version`, so the first upgrade has to land on a database that already
has some, all, or none of what it is about to create — and get the same answer
in each case.

The fourth is the boring one that catches the expensive mistake: two migrations
authored on separate branches, each claiming the same parent, which produces a
history with two heads and an upgrade that refuses to run. It costs nothing to
assert and is miserable to discover in a deployment.
"""
from __future__ import annotations

import pytest
import sqlalchemy as sa
from sqlalchemy.ext.asyncio import create_async_engine

from server.db import Base, _MIGRATIONS, run_migrations

MODEL_TABLES = {"users", "refresh_tokens", "forge_identities"}


@pytest.fixture
def database(tmp_path):
    """A throwaway database, so nothing here touches the suite's own."""
    return create_async_engine(f"sqlite+aiosqlite:///{tmp_path}/schema.db")


async def tables(engine) -> set[str]:
    async with engine.connect() as connection:
        return set(await connection.run_sync(lambda sync: sa.inspect(sync).get_table_names()))


async def stamped_version(engine) -> str | None:
    async with engine.connect() as connection:
        result = await connection.exec_driver_sql("SELECT version_num FROM alembic_version")
        row = result.first()
    return row[0] if row else None


@pytest.mark.anyio
class TestAFreshDatabase:
    async def test_it_ends_at_head_with_every_table(self, database) -> None:
        await run_migrations("head", target=database)

        assert MODEL_TABLES <= await tables(database)
        assert await stamped_version(database) is not None

    async def test_the_schema_matches_the_models(self, database) -> None:
        """What the migration builds and what SQLAlchemy expects, column for column.

        The check that makes a hand-written migration safe to hand-write. A
        column added to `models.py` and forgotten here is otherwise invisible
        until something reads it in production.
        """
        await run_migrations("head", target=database)

        async with database.connect() as connection:
            for name in MODEL_TABLES:
                columns = await connection.run_sync(
                    lambda sync, table=name: {
                        column["name"] for column in sa.inspect(sync).get_columns(table)
                    }
                )
                assert columns == set(Base.metadata.tables[name].columns.keys()), name


@pytest.mark.anyio
class TestACreateAllDatabase:
    """The database every existing deployment is running.

    Tables present, `alembic_version` absent. The initial migration has to
    notice and step over them rather than failing on the first `CREATE TABLE`.
    """

    async def test_a_complete_one_is_adopted_untouched(self, database) -> None:
        async with database.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)

        await run_migrations("head", target=database)

        assert MODEL_TABLES <= await tables(database)
        assert await stamped_version(database) is not None

    async def test_a_partial_one_gains_what_it_is_missing(self, database) -> None:
        # A server that last booted before `forge_identities` existed. Stamping
        # such a database instead of asking would have asserted a table that is
        # not there.
        async with database.begin() as connection:
            await connection.run_sync(
                Base.metadata.create_all, tables=[Base.metadata.tables["users"]]
            )

        await run_migrations("head", target=database)

        assert MODEL_TABLES <= await tables(database)

    async def test_existing_rows_survive(self, database) -> None:
        # The point of adopting rather than recreating: nobody is signed out and
        # no account disappears.
        async with database.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
            await connection.exec_driver_sql(
                "INSERT INTO users (id, email, hashed_password, is_active, is_superuser,"
                " is_verified, created_at) VALUES ('u1', 'ada@example.com', 'x', 1, 0, 0,"
                " '2026-01-01 00:00:00')"
            )

        await run_migrations("head", target=database)

        async with database.connect() as connection:
            result = await connection.exec_driver_sql("SELECT email FROM users")
            assert result.first()[0] == "ada@example.com"


@pytest.mark.anyio
async def test_downgrade_removes_everything_it_made(database) -> None:
    await run_migrations("head", target=database)
    await run_migrations("base", target=database)

    assert not (MODEL_TABLES & await tables(database))


def test_the_history_has_exactly_one_head() -> None:
    """Two heads mean two migrations claiming the same parent.

    It is the normal outcome of two branches each adding one, it makes every
    upgrade refuse to run, and it is only ever noticed at deploy time.
    """
    from alembic.script import ScriptDirectory

    heads = ScriptDirectory(str(_MIGRATIONS)).get_heads()
    assert len(heads) == 1, f"expected one head, found {heads}"
