"""Trading a claim for a room.

This is the only place a coordinate is turned into a room name, which is what
keeps the naming scheme single-sourced: clients never compute a room id, they
are told one. It is also where the optimistic join is decided, so it is the
natural home for the honesty the design depends on — the response says what was
verified and what was merely claimed, and the client is expected to show the
difference rather than quietly implying a guarantee.
"""
from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response, status
from pydantic import BaseModel, Field

from server.auth.users import current_active_user
from server.collab.room import registry
from server.config import get_settings
from server.models import User
from server.rooms import blobs, grants
from server.rooms.visibility import is_publicly_readable
from server.rooms.coordinates import InvalidCoordinate, canonicalize
from server.rooms.verify import Claim, apply_verdict, get_repo_verifier

logger = logging.getLogger("frontmatter.rooms")

router = APIRouter(prefix="/rooms", tags=["rooms"])


class CoordinateBody(BaseModel):
    provider: str = Field(max_length=32)
    host: str = Field(max_length=255)
    repo: str = Field(max_length=512)
    branch: str = Field(max_length=255)
    path: str = Field(max_length=1024)


class ClaimBody(BaseModel):
    permission: str = Field(pattern="^(read|write|admin)$")
    login: str = Field(max_length=255)
    externalId: str | None = Field(default=None, max_length=128)
    repoId: str | None = Field(default=None, max_length=128)


class GrantRequest(BaseModel):
    coordinate: CoordinateBody
    claim: ClaimBody


class GrantResponse(BaseModel):
    roomId: str
    token: str
    expiresIn: int
    renewAfter: int
    access: str
    verification: str
    peers: int


@router.post("/grant", response_model=GrantResponse)
async def grant_room_access(
    body: GrantRequest,
    user: User = Depends(current_active_user),
) -> GrantResponse:
    try:
        coordinate = canonicalize(
            provider=body.coordinate.provider,
            host=body.coordinate.host,
            repo=body.coordinate.repo,
            branch=body.coordinate.branch,
            path=body.coordinate.path,
        )
    except InvalidCoordinate as error:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(error)) from error

    claim = Claim(
        permission=body.claim.permission,  # type: ignore[arg-type]
        login=body.claim.login,
        external_id=body.claim.externalId,
        repo_id=body.claim.repoId,
    )

    # Verification is on the request path only because it is expected to be
    # fast or absent. A verifier that needs to be slow should return `None`
    # here and downgrade the live connection when it has an answer, rather than
    # holding up the join.
    try:
        verdict = await get_repo_verifier().verify(coordinate=coordinate, claim=claim)
    except Exception as error:
        # A verifier that is down must not take collaboration down with it. An
        # unavailable authority means "cannot determine", which is what an
        # absent one means too.
        logger.warning("verifier failed for %s: %s", coordinate.repo, error)
        verdict = None

    access = apply_verdict(claim.level, verdict)
    if access == "none":
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "You do not have access to this repository.",
        )

    # An unverified claim on a *private* repository is the one case the whole
    # optimistic-join design cannot absorb. With nothing able to confirm access,
    # a claim is only a client's word, so anybody with an account here could
    # assert write access to a private repository they have never seen and be
    # handed the live session — contents included. A public repository has
    # nothing to expose this way, so the gate is only ever about private ones.
    #
    # Visibility is asked of the forge unauthenticated rather than of the
    # client, because "is this repository private" is precisely the question a
    # client has an incentive to answer wrongly. Anything short of a definite
    # "public" is treated as private, so an outage narrows what this server will
    # open rather than widening it.
    if verdict is None and not get_settings().allow_unverified_private_rooms:
        public = await is_publicly_readable(coordinate)
        if public is not True:
            logger.info("refused an unverified room for %s", coordinate.repo)
            raise HTTPException(
                status.HTTP_403_FORBIDDEN,
                "This server cannot confirm who has access to this repository, so it will "
                "not open a shared session for it. Install the Frontmatter GitHub App on "
                "the repository, or give the server a GitLab group access token with "
                "read_api, or set FM_ALLOW_UNVERIFIED_PRIVATE_ROOMS=true if every account "
                "on this server is already trusted with every repository.",
            )

    room_id = coordinate.room_id
    grant = grants.mint(room_id=room_id, user_id=str(user.id), access=access)

    return GrantResponse(
        roomId=room_id,
        token=grants.encode(grant),
        expiresIn=grants.GRANT_TTL_SECONDS,
        renewAfter=int(grants.GRANT_TTL_SECONDS * grants.GRANT_RENEW_AT),
        access=access,
        verification="verified" if verdict is not None else "unverified",
        peers=registry.peer_count(room_id),
    )


def _grant_for(room_id: str, authorization: str | None) -> grants.Grant:
    """The room grant carried on an ordinary HTTP request.

    The same token the socket uses, in the header this time. It is the right
    credential precisely because it is *narrow*: it names one room and carries
    one bit of authority, so a blob endpoint holding it cannot be talked into
    reaching another room's bytes. A session token here would have been able to.
    """
    scheme, _, token = (authorization or "").partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Missing room grant.")

    try:
        return grants.decode_for_room(token, room_id)
    except grants.InvalidGrant:
        # One answer for every reason — expired, wrong room, forged. Saying
        # which would let somebody probe for the rooms that exist.
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid room grant.") from None


@router.put("/{room_id}/blobs/{digest}", status_code=status.HTTP_204_NO_CONTENT)
async def put_blob(
    room_id: str,
    digest: str,
    request: Request,
    authorization: str | None = Header(default=None),
) -> Response:
    """Stores an asset for the peers in this room.

    Write access, not read: a peer who cannot change the document cannot add an
    image to it either, and letting them store bytes would be handing anybody
    with read access to any repository a place to put files.
    """
    grant = _grant_for(room_id, authorization)
    if not grant.can_write:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Read-only in this room.")

    # The declared length first, so an oversized upload is refused before it is
    # read into memory rather than after.
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > blobs.MAX_BLOB_BYTES:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "That asset is too large.")

    payload = await request.body()
    # And again on what actually arrived: `Content-Length` is a claim by the
    # sender, and a chunked upload need not send one at all.
    if len(payload) > blobs.MAX_BLOB_BYTES:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "That asset is too large.")
    if not payload:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Empty asset.")

    try:
        await blobs.store_blob(room_id, digest, payload)
    except blobs.InvalidDigest as error:
        # The check that makes the content address mean something. Without it a
        # peer could store hostile bytes under an innocent image's digest and
        # every other peer would cache them as that image.
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(error)) from error

    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{room_id}/blobs/{digest}")
async def get_blob(
    room_id: str,
    digest: str,
    authorization: str | None = Header(default=None),
) -> Response:
    _grant_for(room_id, authorization)

    payload = await blobs.load_blob(room_id, digest)
    if payload is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No such asset in this room.")

    return Response(
        content=payload,
        # Untyped on purpose. The store holds bytes and nothing else; the
        # reference in the document carries the extension, so the client knows
        # what it asked for. Echoing a content type the uploader chose would be
        # letting one peer decide how another's browser interprets bytes.
        media_type="application/octet-stream",
        headers={
            # Immutable by construction: the name *is* the hash of the content.
            "Cache-Control": "private, max-age=31536000, immutable",
            "X-Content-Type-Options": "nosniff",
        },
    )
