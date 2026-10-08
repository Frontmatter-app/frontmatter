"""The schema as it stood when migrations arrived.

Accounts, refresh tokens and linked forge identities — three tables, which is
the whole database. Documents are not here and never will be: they are files in
a git repository.

**This migration is conditional, and it is the only one allowed to be.** Every
deployment before this one built its schema with `Base.metadata.create_all` on
each boot, so an existing database already has these tables and has never heard
of `alembic_version`. Running `CREATE TABLE` at it unguarded would fail on the
first upgrade of every server in existence.

The alternative — stamping such a database at this revision and skipping the
migration — is worse, because the stamp would be a claim rather than a check. A
server that last booted several releases ago has whatever tables *that* release
defined, and `forge_identities` is younger than the two above it. Stamping
would assert a table that is not there. Asking is cheap and cannot be wrong.

Later migrations get no such licence. Once a database is under Alembic its
history is known exactly, so a conditional `create_table` in migration 0002
would only ever be hiding a bug in 0001.
"""
from __future__ import annotations

from typing import Sequence, Union

import fastapi_users_db_sqlalchemy
import sqlalchemy as sa
from alembic import context, op

revision: str = "0001_initial"
down_revision: Union[str, None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _existing_tables() -> set[str]:
    """What is already there — or nothing, when there is nothing to ask.

    `alembic upgrade head --sql` renders a script without connecting to
    anything, so there is no database to inspect and the inspector reports an
    empty one. Left to guess, it produced a script containing *no* `CREATE
    TABLE` at all, which is the failure mode a static script must not have:
    silently correct-looking and completely empty.

    Offline therefore means "assume a new database", which is the only case
    where a script generated from `base` is the right thing to run. Against an
    existing `create_all` database, generate from a connection instead — that
    is what the server does at startup, and what `upgrade head` without `--sql`
    does from the command line.
    """
    if context.is_offline_mode():
        return set()
    return set(sa.inspect(op.get_bind()).get_table_names())


def upgrade() -> None:
    existing = _existing_tables()

    if "users" not in existing:
        op.create_table(
            "users",
            # The six columns fastapi-users owns. Password hashing, verification
            # and reset tokens are its job, so the shape of them is too.
            sa.Column("id", fastapi_users_db_sqlalchemy.generics.GUID(), nullable=False),
            sa.Column("email", sa.String(length=320), nullable=False),
            sa.Column("hashed_password", sa.String(length=1024), nullable=False),
            sa.Column("is_active", sa.Boolean(), nullable=False),
            sa.Column("is_superuser", sa.Boolean(), nullable=False),
            sa.Column("is_verified", sa.Boolean(), nullable=False),
            # And the four that are ours.
            sa.Column("display_name", sa.String(length=255), nullable=True),
            sa.Column("avatar_url", sa.String(length=1024), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=True),
            sa.PrimaryKeyConstraint("id"),
        )
        op.create_index("ix_users_email", "users", ["email"], unique=True)

    if "refresh_tokens" not in existing:
        op.create_table(
            "refresh_tokens",
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("user_id", fastapi_users_db_sqlalchemy.generics.GUID(), nullable=False),
            # Only a hash. A database dump must not be a pile of live sessions.
            sa.Column("token_hash", sa.String(length=64), nullable=False),
            # Shared by every token descended from one sign-in, so a replayed
            # token can revoke the whole family rather than one credential.
            sa.Column("family_id", sa.Uuid(), nullable=False),
            sa.Column("issued_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
            sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
        )
        op.create_index("ix_refresh_tokens_user_id", "refresh_tokens", ["user_id"])
        op.create_index("ix_refresh_tokens_family_id", "refresh_tokens", ["family_id"])
        # Unique and indexed: every refresh is a lookup by this value.
        op.create_index(
            "ix_refresh_tokens_token_hash", "refresh_tokens", ["token_hash"], unique=True
        )

    if "forge_identities" not in existing:
        op.create_table(
            "forge_identities",
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("user_id", fastapi_users_db_sqlalchemy.generics.GUID(), nullable=False),
            sa.Column("provider", sa.String(length=32), nullable=False),
            sa.Column("external_id", sa.String(length=128), nullable=False),
            sa.Column("login", sa.String(length=255), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
            # One forge account links to one user. Without this, two accounts
            # could both claim the same GitHub login and the server would have
            # no way to say which one a collaborator row refers to.
            sa.UniqueConstraint("provider", "external_id", name="uq_forge_identity"),
        )
        op.create_index("ix_forge_identities_user_id", "forge_identities", ["user_id"])


def downgrade() -> None:
    # Dropped in dependency order: both children reference `users`.
    op.drop_index("ix_forge_identities_user_id", table_name="forge_identities")
    op.drop_table("forge_identities")

    op.drop_index("ix_refresh_tokens_token_hash", table_name="refresh_tokens")
    op.drop_index("ix_refresh_tokens_family_id", table_name="refresh_tokens")
    op.drop_index("ix_refresh_tokens_user_id", table_name="refresh_tokens")
    op.drop_table("refresh_tokens")

    op.drop_index("ix_users_email", table_name="users")
    op.drop_table("users")
