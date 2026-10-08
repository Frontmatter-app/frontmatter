"""Room assets.

The property worth testing hardest is the one that makes a content address mean
anything: the server recomputes the digest. Without that check a peer can store
whatever bytes it likes under the digest of an innocent image, and every other
peer in the room caches them as that image — a cache-poisoning primitive handed
to anyone with write access to any repository.

The rest is refusals: the wrong room, no grant, a read-only grant, too large,
and a digest that is not a digest.
"""
from __future__ import annotations

import hashlib
import tempfile
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from server.app import create_app
from server.ports.snapshots import FilesystemSnapshotStore, set_snapshot_store
from server.rooms import blobs, grants

ROOM = "r1_blobtestroom"
PAYLOAD = b"\x89PNG\r\n\x1a\n" + b"pretend this is an image" * 4
DIGEST = hashlib.sha256(PAYLOAD).hexdigest()[: blobs.DIGEST_LENGTH]


@pytest.fixture
def store(tmp_path: Path) -> FilesystemSnapshotStore:
    snapshots = FilesystemSnapshotStore(tmp_path / "snapshots")
    set_snapshot_store(snapshots)
    yield snapshots
    set_snapshot_store(None)


@pytest.fixture
def client(store: FilesystemSnapshotStore) -> TestClient:
    with TestClient(create_app()) as test_client:
        yield test_client


def auth(room_id: str = ROOM, access: str = "write") -> dict[str, str]:
    token = grants.encode(grants.mint(room_id=room_id, user_id="user-1", access=access))
    return {"Authorization": f"Bearer {token}"}


def test_a_blob_round_trips(client: TestClient) -> None:
    put = client.put(f"/rooms/{ROOM}/blobs/{DIGEST}", content=PAYLOAD, headers=auth())
    assert put.status_code == 204

    got = client.get(f"/rooms/{ROOM}/blobs/{DIGEST}", headers=auth())
    assert got.status_code == 200
    assert got.content == PAYLOAD


def test_the_server_recomputes_the_digest(client: TestClient) -> None:
    """The check the whole scheme rests on.

    Storing hostile bytes under an innocent image's digest would have every
    peer in the room cache them as that image.
    """
    response = client.put(
        f"/rooms/{ROOM}/blobs/{DIGEST}",
        content=b"these are not those bytes",
        headers=auth(),
    )
    assert response.status_code == 400
    assert "digest" in response.json()["detail"].lower()


def test_a_mismatched_upload_stores_nothing(client: TestClient) -> None:
    client.put(f"/rooms/{ROOM}/blobs/{DIGEST}", content=b"wrong", headers=auth())
    assert client.get(f"/rooms/{ROOM}/blobs/{DIGEST}", headers=auth()).status_code == 404


def test_a_malformed_digest_is_refused(client: TestClient) -> None:
    # It becomes a path segment, so anything that is not lowercase hex of the
    # expected length is refused before it reaches storage.
    for bad in ("../../etc/passwd", "ZZZZ", "abc"):
        response = client.put(f"/rooms/{ROOM}/blobs/{bad}", content=PAYLOAD, headers=auth())
        assert response.status_code in (400, 404), bad


def test_a_grant_for_another_room_is_refused(client: TestClient) -> None:
    response = client.put(
        f"/rooms/{ROOM}/blobs/{DIGEST}",
        content=PAYLOAD,
        headers=auth(room_id="r1_somewhere-else"),
    )
    assert response.status_code == 401


def test_no_grant_is_refused(client: TestClient) -> None:
    assert client.get(f"/rooms/{ROOM}/blobs/{DIGEST}").status_code == 401
    assert client.put(f"/rooms/{ROOM}/blobs/{DIGEST}", content=PAYLOAD).status_code == 401


def test_a_read_only_peer_cannot_store(client: TestClient) -> None:
    """Somebody who cannot edit the document cannot add an image to it.

    Otherwise read access to any repository is a place to put files.
    """
    response = client.put(
        f"/rooms/{ROOM}/blobs/{DIGEST}", content=PAYLOAD, headers=auth(access="read")
    )
    assert response.status_code == 403


def test_a_read_only_peer_can_still_fetch(client: TestClient) -> None:
    client.put(f"/rooms/{ROOM}/blobs/{DIGEST}", content=PAYLOAD, headers=auth())
    got = client.get(f"/rooms/{ROOM}/blobs/{DIGEST}", headers=auth(access="read"))
    assert got.status_code == 200


def test_an_oversized_asset_is_refused(client: TestClient) -> None:
    payload = b"x" * (blobs.MAX_BLOB_BYTES + 1)
    digest = hashlib.sha256(payload).hexdigest()[: blobs.DIGEST_LENGTH]
    response = client.put(f"/rooms/{ROOM}/blobs/{digest}", content=payload, headers=auth())
    assert response.status_code == 413


def test_an_empty_asset_is_refused(client: TestClient) -> None:
    digest = hashlib.sha256(b"").hexdigest()[: blobs.DIGEST_LENGTH]
    response = client.put(f"/rooms/{ROOM}/blobs/{digest}", content=b"", headers=auth())
    assert response.status_code == 400


def test_a_blob_is_not_visible_from_another_room(client: TestClient) -> None:
    """Keyed per room, so a hit cannot report what another repository holds."""
    client.put(f"/rooms/{ROOM}/blobs/{DIGEST}", content=PAYLOAD, headers=auth())

    other = "r1_anotherroomentirely"
    response = client.get(f"/rooms/{other}/blobs/{DIGEST}", headers=auth(room_id=other))
    assert response.status_code == 404


def test_a_missing_asset_is_a_404(client: TestClient) -> None:
    absent = "0" * blobs.DIGEST_LENGTH
    assert client.get(f"/rooms/{ROOM}/blobs/{absent}", headers=auth()).status_code == 404


@pytest.mark.anyio
async def test_the_sweep_removes_only_expired_blobs(store: FilesystemSnapshotStore) -> None:
    await blobs.store_blob(ROOM, DIGEST, PAYLOAD)

    fresh = b"a newer asset entirely"
    fresh_digest = hashlib.sha256(fresh).hexdigest()[: blobs.DIGEST_LENGTH]
    await blobs.store_blob(ROOM, fresh_digest, fresh)

    # Age the first one past the retention window by moving its mtime back.
    stale = Path(store._path(blobs.blob_key(ROOM, DIGEST)))  # noqa: SLF001 — test
    old = time.time() - blobs.RETENTION_SECONDS - 60
    import os

    os.utime(stale, (old, old))

    assert await blobs.prune_expired() == 1
    assert await blobs.load_blob(ROOM, DIGEST) is None
    assert await blobs.load_blob(ROOM, fresh_digest) == fresh


@pytest.mark.anyio
async def test_the_sweep_never_touches_a_snapshot(store: FilesystemSnapshotStore) -> None:
    """Blobs and room state live in disjoint namespaces.

    The sweep deletes everything under one prefix past a cutoff, so the prefix
    is the only thing keeping it away from every snapshot on the disk.
    """
    from server.collab.room import snapshot_key

    await store.store(snapshot_key(ROOM), b"room state")
    old = time.time() - blobs.RETENTION_SECONDS - 60
    import os

    os.utime(store._path(snapshot_key(ROOM)), (old, old))  # noqa: SLF001 — test

    assert await blobs.prune_expired() == 0
    assert await store.load(snapshot_key(ROOM)) == b"room state"


def test_digest_verification_is_exact() -> None:
    blobs.verify(PAYLOAD, DIGEST)

    with pytest.raises(blobs.InvalidDigest):
        blobs.verify(PAYLOAD, DIGEST[:-1] + ("0" if DIGEST[-1] != "0" else "1"))
    with pytest.raises(blobs.InvalidDigest):
        blobs.verify(PAYLOAD, DIGEST.upper())
    with pytest.raises(blobs.InvalidDigest):
        blobs.verify(PAYLOAD, "not-a-digest")
