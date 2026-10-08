"""Bytes that must reach peers before they reach the repository.

An image pasted into a live session has a problem of timing. The durable home
for it is the git repository — that is what a fresh clone reads, and it is where
it ends up on the next commit. But committing on paste would mean four API round
trips before anyone else sees the picture, would turn every paste into a commit
against an explicit commit policy, and is flatly impossible for a peer with read
access to the repository.

So the bytes take a short path and a long one. The long path is unchanged:
`.assets/imgs/…` on disk, committed with the document. The short path is here —
a blob the room's own peers can fetch in a couple of hundred milliseconds,
authorised by the grant they already hold.

Three properties are deliberate:

  * **The server recomputes the digest.** A content address supplied by the
    uploader and never checked is not an address, it is a filename — and one
    peer could then poison another's cache by storing hostile bytes under the
    digest of an innocent image. The digest is verified before anything is
    written, and a mismatch is refused.
  * **Blobs are keyed per room, not globally.** Content addressing across rooms
    would deduplicate nicely and leak precisely: asking for a digest and getting
    a hit tells you somebody else's private repository contains that exact file.
    A few duplicated bytes are worth more than that.
  * **They expire.** This is a delivery buffer, not storage. Once the change is
    committed the repository is the copy that matters, so a blob only has to
    outlive the session that produced it.
"""
from __future__ import annotations

import hashlib
import hmac
import logging
import re
import time

from server.ports.snapshots import get_snapshot_store

logger = logging.getLogger("frontmatter.rooms")

#: Characters of SHA-256 hex that name an asset. Matches `DIGEST_LENGTH` in
#: `src/images/cloud/assetClient.ts` — the two must agree or every upload the
#: client makes is refused by the server as a mismatched digest.
DIGEST_LENGTH = 16

#: Generous for a normalised WebP (the client downscales to 2560px first) and
#: small enough that a room cannot be used as free file hosting.
MAX_BLOB_BYTES = 5 * 1024 * 1024

#: How long a blob outlives its last write. Long enough to cover a session that
#: is never committed and picked up days later; short enough that the hosted
#: server is not accumulating everyone's images forever.
RETENTION_SECONDS = 7 * 24 * 60 * 60

_DIGEST = re.compile(r"^[0-9a-f]{%d}$" % DIGEST_LENGTH)


class InvalidDigest(Exception):
    """The digest is not well formed, or does not describe the bytes sent."""


def is_valid_digest(digest: str) -> bool:
    """Whether this could be a digest at all.

    Checked strictly because the digest becomes a path segment. The snapshot
    store already refuses to escape its root, but a value that reaches storage
    at all should have been a digest, and lowercase hex of a fixed length is
    exactly what the client produces.
    """
    return bool(_DIGEST.match(digest))


def digest_of(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest()[:DIGEST_LENGTH]


def verify(payload: bytes, digest: str) -> None:
    """Raises unless these bytes really are named by this digest."""
    if not is_valid_digest(digest):
        raise InvalidDigest("malformed digest")
    # Constant-time out of habit rather than necessity: nothing secret is being
    # compared here, but the cost is nil and the habit is what keeps the one
    # comparison that *does* matter from being written the other way.
    if not hmac.compare_digest(digest_of(payload), digest):
        raise InvalidDigest("digest does not match the content")


#: Blobs live in a namespace of their own, disjoint from `rooms/…` where
#: snapshots live. That is what makes the sweep below safe to write: it deletes
#: everything under one prefix past a cutoff, and the prefix it is given cannot
#: reach a room's state even if the cutoff were wrong. Nesting blobs under
#: `rooms/{id}/blobs/` would have put a recursive delete one bug away from every
#: snapshot on the disk.
BLOB_PREFIX = "blobs/"


def blob_key(room_id: str, digest: str) -> str:
    return f"{BLOB_PREFIX}{room_id}/{digest}"


async def store_blob(room_id: str, digest: str, payload: bytes) -> None:
    """Verifies and stores. Raises `InvalidDigest` if the address is a lie."""
    verify(payload, digest)
    await get_snapshot_store().store(blob_key(room_id, digest), payload)


async def load_blob(room_id: str, digest: str) -> bytes | None:
    if not is_valid_digest(digest):
        return None
    return await get_snapshot_store().load(blob_key(room_id, digest))


async def prune_expired(now: float | None = None) -> int:
    """Deletes blobs past their retention. Returns how many went.

    Retention runs from the last **write**, not the last read. Reading does not
    refresh it, because the only way to do so through this port would be to
    write the bytes back — a copy of up to five megabytes to record the fact
    that somebody looked. The practical difference is small: a blob is fetched
    within seconds of being stored and is durable in git long before it lapses.

    A storage backend that cannot enumerate what it holds simply does not get
    swept. That is a real consequence and it is logged, rather than silently
    leaving somebody to discover their disk full.
    """
    store = get_snapshot_store()
    prune = getattr(store, "prune_before", None)
    if prune is None:
        logger.debug("snapshot store cannot enumerate; blobs will not be swept")
        return 0

    cutoff = (time.time() if now is None else now) - RETENTION_SECONDS
    return await prune(BLOB_PREFIX, cutoff)
