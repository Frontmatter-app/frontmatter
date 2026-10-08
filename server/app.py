"""The Frontmatter collaboration server.

One process. It authenticates users, holds live editing sessions, and writes
snapshots. That is the whole job.

What it holds, and for how long, stated plainly — because two of these were
described here as "never" until the features that needed them shipped:

  * **Live document state, in memory and in snapshots.** A room is a Yjs
    document, and a snapshot is what the next reader loads after a restart. For
    a private repository that means this server holds the plaintext of files it
    has no other business knowing. It is deleted when the room is.
  * **Room assets, temporarily.** An image pasted mid-session reaches the other
    peers through this server, because committing it first would take seconds
    and is impossible for a read-only peer. The repository is still the durable
    copy; these expire (`server/rooms/blobs.py`).

It deliberately does NOT:
  * act as the system of record — the git repository is, and a clone of it is
    complete on its own
  * hold git credentials — the desktop app commits, using keys in the operating
    system keychain, so a compromised server cannot write to your repositories
  * require any cloud account to run
"""
from __future__ import annotations

import asyncio
import contextlib
import logging
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from server.auth.users import auth_backend, fastapi_users
from server.auth.forge import router as forge_auth_router
from server.auth.identity import configured_providers
from server.auth.refresh_routes import router as refresh_router
from server.collab.routes import router as collab_router
from server.rooms import blobs
from server.rooms.github_verifier import GitHubAppVerifier, load_private_key
from server.rooms.gitlab_verifier import GitLabTokenVerifier
from server.rooms.routes import router as rooms_router
from server.rooms.verify import ChainVerifier, set_repo_verifier
from server.collab.room import registry
from server.config import get_settings
from server.db import migrate
from server.schemas import UserCreate, UserRead, UserUpdate

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
logger = logging.getLogger("frontmatter")


async def _evict_idle_rooms() -> None:
    """Forgets rooms nobody has been in for a while.

    Without this, a long-lived server accumulates one Yjs document in memory
    for every file anyone has ever opened.
    """
    while True:
        try:
            await asyncio.sleep(30)
            evicted = await registry.evict_idle()
            if evicted:
                logger.info("evicted %d idle room(s)", len(evicted))
        except asyncio.CancelledError:
            raise
        except Exception as error:
            logger.warning("room eviction failed: %s", error)


async def _sweep_expired_blobs() -> None:
    """Deletes room assets past their retention.

    Hourly rather than alongside room eviction: retention is measured in days,
    so sweeping every thirty seconds would walk the whole blob store 2,880
    times to delete what one pass would have.
    """
    while True:
        try:
            await asyncio.sleep(60 * 60)
            removed = await blobs.prune_expired()
            if removed:
                logger.info("swept %d expired room asset(s)", removed)
        except asyncio.CancelledError:
            raise
        except Exception as error:
            logger.warning("blob sweep failed: %s", error)


def _install_repo_verifier(settings) -> None:
    """Chooses the authorities that check claims, and says which they are.

    Logged at startup rather than left to be discovered, because the difference
    between the states is the difference between "this server knows who may
    open a document" and "this server is taking everybody's word for it", and
    nobody should have to read the source to find out which one they deployed.

    A deployment can configure both forges, one, or neither. They compose rather
    than compete: each verifier declines every coordinate outside its own forge
    and host, so the chain has at most one opinion per room.
    """
    verifiers: list[object] = []
    configured: list[str] = []

    private_key = load_private_key(
        settings.github_app_private_key, settings.github_app_private_key_path
    )

    if settings.github_app_id and private_key:
        verifiers.append(
            GitHubAppVerifier(app_id=settings.github_app_id, private_key=private_key)
        )
        configured.append(f"GitHub App {settings.github_app_id}")
    elif settings.github_app_id:
        # Half-configured is worth shouting about: it looks configured from the
        # outside and verifies nothing.
        logger.error(
            "FM_GITHUB_APP_ID is set but its private key could not be read. "
            "GitHub verification is OFF."
        )

    if settings.gitlab_token:
        verifiers.append(
            GitLabTokenVerifier(token=settings.gitlab_token, host=settings.gitlab_host)
        )
        configured.append(f"GitLab token on {settings.gitlab_host}")

    if verifiers:
        set_repo_verifier(ChainVerifier(verifiers))  # type: ignore[arg-type]
        logger.info("repository verification: %s", ", ".join(configured))
        return

    if settings.allow_unverified_private_rooms:
        logger.warning(
            "repository verification: none, and FM_ALLOW_UNVERIFIED_PRIVATE_ROOMS is on. "
            "Any account on this server can open a shared session for any private "
            "repository it can name, by claiming access to it. Only appropriate where "
            "everybody with an account is already trusted with every repository."
        )
    else:
        logger.info(
            "repository verification: none. Public repositories can be collaborated on; "
            "private ones cannot, until a GitHub App or a GitLab token is configured."
        )


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    settings = get_settings()
    await migrate()

    if settings.secret_key_is_ephemeral:
        logger.warning(
            "FM_SECRET_KEY is not set, so a random one was generated for this process. "
            "Sessions will not survive a restart, and multiple replicas will reject "
            "each other's tokens. Set it before running this for real."
        )
    logger.info(
        "identity=%s  snapshots=%s  mailer=%s",
        settings.identity,
        settings.snapshot_store,
        settings.mailer,
    )
    _install_repo_verifier(settings)

    janitors = [
        asyncio.create_task(_evict_idle_rooms()),
        asyncio.create_task(_sweep_expired_blobs()),
    ]
    try:
        yield
    finally:
        for janitor in janitors:
            janitor.cancel()
        for janitor in janitors:
            with contextlib.suppress(asyncio.CancelledError):
                await janitor
        # Flush anything still dirty so a graceful shutdown loses nothing.
        for room_id in list(registry._rooms):  # noqa: SLF001 — shutdown path
            room = registry.get(room_id)
            if room is not None:
                await room.persist(force=True)


def create_app() -> FastAPI:
    settings = get_settings()

    app = FastAPI(
        title="Frontmatter Sync",
        description="Collaboration server for Frontmatter. AGPL-3.0.",
        version="1.0.0",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(
        fastapi_users.get_auth_router(auth_backend), prefix="/auth/jwt", tags=["auth"]
    )
    if settings.allow_registration:
        app.include_router(
            fastapi_users.get_register_router(UserRead, UserCreate),
            prefix="/auth",
            tags=["auth"],
        )
    app.include_router(
        fastapi_users.get_reset_password_router(), prefix="/auth", tags=["auth"]
    )
    app.include_router(fastapi_users.get_verify_router(UserRead), prefix="/auth", tags=["auth"])
    app.include_router(
        fastapi_users.get_users_router(UserRead, UserUpdate), prefix="/users", tags=["users"]
    )

    app.include_router(forge_auth_router)
    app.include_router(refresh_router)
    app.include_router(rooms_router)
    app.include_router(collab_router, tags=["collab"])

    @app.get("/health", tags=["meta"])
    async def health() -> dict[str, object]:
        return {"status": "ok", "rooms": registry.count}

    @app.get("/config", tags=["meta"])
    async def public_config() -> dict[str, object]:
        """What a client needs to know before signing in.

        Lets the desktop app render the right sign-in options for whatever
        server it has been pointed at, instead of assuming.
        """
        return {
            "identity": settings.identity,
            "allowRegistration": settings.allow_registration,
            "requireEmailVerification": settings.require_email_verification,
            # Which git providers this deployment can sign somebody in with.
            # Empty means password only, which is the correct answer for a
            # self-hosted server whose operator has configured no OAuth app.
            "forgeProviders": configured_providers(),
        }

    return app


app = create_app()
