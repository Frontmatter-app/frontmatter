"""One document's live editing session.

A room holds a Yjs document in memory for as long as somebody is connected to
it, broadcasts updates between peers, and writes snapshots so that losing the
process does not lose the work.

Three properties are load-bearing and were bugs in the Firestore-backed
predecessor:

  * **The sync handshake happens.** State vectors are exchanged on connect, so
    a joining peer converges on the existing history instead of authoring a
    parallel one. Without it, peers built disjoint CRDT histories that either
    never merged or merged into duplicated text.
  * **Seeding is deterministic, so it cannot happen twice.** Every client
    seeding its own copy is what produced duplicate content: two peers
    inserting the same text each authored their own structs for it. The server
    cannot seed — it has no access to anybody's repository, by design — so
    clients do, from the committed revision under a fixed author id. The same
    text then yields byte-identical updates on every machine, and applying two
    of them is a no-op rather than a second copy. See `src/yjs/roomSeed.ts`.
  * **Write access is enforced here.** A read-only peer's updates are dropped
    at the socket. The client being in read-only mode is a courtesy, not a
    control.
"""
from __future__ import annotations

import asyncio
import json
import logging
import time
from typing import Any

from pycrdt import Doc, Text

from server.collab.protocol import (
    encode_awareness,
    encode_role,
    encode_sync_update,
    read_awareness_state,
)
from server.config import get_settings
from server.ports.snapshots import get_snapshot_store

logger = logging.getLogger("frontmatter.collab")


def snapshot_key(room_id: str) -> str:
    return f"rooms/{room_id}/state.ybin"


class Room:
    """Shared state for one document, for as long as peers are attached."""

    def __init__(self, room_id: str) -> None:
        settings = get_settings()
        self.room_id = room_id
        self.doc = Doc()
        self.connections: set[Any] = set()
        # Connections that may write. Tracked separately from `connections`
        # because the question "who could commit this" has a different answer
        # from "who is here", and a room full of readers has nobody to elect.
        self.writers: set[Any] = set()
        # clientId -> (encoded awareness payload, monotonic last-seen)
        self.awareness: dict[int, tuple[bytes, float]] = {}
        # clientId -> {"name", "email"}, accumulated and never pruned.
        #
        # Deliberately not read off `awareness`, which has a TTL and is emptied
        # by people leaving — the moment a flush actually happens. Attribution
        # is a fact about the session, so it is recorded as people arrive.
        self.contributors: dict[int, dict[str, str]] = {}
        # Set when the last writer leaves without saying they committed, so the
        # next writer to arrive can be told the room still owes git a commit.
        self.flush_pending = False
        self.lock = asyncio.Lock()
        self.dirty = False
        self.bootstrapped = False
        self.last_snapshot = 0.0
        self.empty_since: float | None = None
        self._awareness_ttl = settings.awareness_ttl_seconds
        self._debounce = settings.snapshot_debounce_seconds

    # ── lifecycle ────────────────────────────────────────────────────────────

    async def bootstrap(self) -> None:
        """Loads persisted state. Absence of a snapshot is not an error.

        A room with no snapshot is simply new, and stays empty until a client
        fills it. Content arrives as ordinary sync updates — clients seed
        deterministically, so several of them doing it at once converge on one
        copy rather than several.

        `bootstrapped` records only whether a snapshot was found, for the
        eviction and persistence tests. It is no longer a guard against double
        seeding: determinism replaced that, and the server-side seeding it
        guarded was removed with it.
        """
        payload = await get_snapshot_store().load(snapshot_key(self.room_id))
        if payload:
            try:
                self.doc.apply_update(payload)
                self.bootstrapped = True
                return
            except Exception as error:
                # A corrupt snapshot must not make the document permanently
                # unopenable. Log loudly and start empty so the peer can reseed.
                logger.error("room %s: snapshot unusable, starting empty: %s", self.room_id, error)
        self.bootstrapped = False

    # ── presence ─────────────────────────────────────────────────────────────

    def record_awareness(self, client_id: int, payload: bytes) -> None:
        self.awareness[client_id] = (payload, time.monotonic())
        self._record_contributor(payload)

    def _record_contributor(self, payload: bytes) -> None:
        """Notes who this peer is, for crediting the commit later.

        Best-effort by construction: the state is a client-supplied JSON blob
        and anything unreadable is skipped. A missing address is skipped too —
        git needs one for a trailer, and inventing it would attribute somebody
        else's writing to an account that does not exist.
        """
        parsed = read_awareness_state(payload)
        if parsed is None:
            return
        client_id, raw = parsed

        try:
            state = json.loads(raw)
        except (json.JSONDecodeError, TypeError):
            return
        if not isinstance(state, dict):
            # `null` is how y-protocols says a peer has gone. Nothing to record,
            # and certainly not a reason to forget they were here.
            return

        user = state.get("user")
        if not isinstance(user, dict):
            return

        email = user.get("email")
        name = user.get("name")
        if not isinstance(email, str) or not email:
            return

        self.contributors[client_id] = {
            "name": name if isinstance(name, str) and name else email,
            "email": email,
        }

    def contributor_list(self) -> list[dict[str, str]]:
        """Everyone seen in this room, de-duplicated by address.

        One person opening the document twice is one contributor; two clientIds
        with the same address are the same human.
        """
        by_email: dict[str, dict[str, str]] = {}
        for contributor in self.contributors.values():
            by_email.setdefault(contributor["email"].lower(), contributor)
        return list(by_email.values())

    def prune_awareness(self) -> list[int]:
        """Drops presence entries nobody has refreshed. Returns what went.

        The old Firestore presence relied on peers deleting each other's rows,
        so a client that crashed left a cursor on screen forever. A TTL means
        the worst case is a stale cursor for `awareness_ttl_seconds`.
        """
        cutoff = time.monotonic() - self._awareness_ttl
        stale = [cid for cid, (_, seen) in self.awareness.items() if seen < cutoff]
        for cid in stale:
            del self.awareness[cid]
        return stale

    # ── fan-out ──────────────────────────────────────────────────────────────

    async def broadcast(self, message: bytes, exclude: Any = None) -> None:
        dead = []
        for websocket in list(self.connections):
            if websocket is exclude:
                continue
            try:
                await websocket.send_bytes(message)
            except Exception:
                dead.append(websocket)
        for websocket in dead:
            self.connections.discard(websocket)

    async def apply_update(self, payload: bytes, origin: Any = None) -> None:
        async with self.lock:
            self.doc.apply_update(payload)
            self.dirty = True
        await self.broadcast(encode_sync_update(payload), exclude=origin)
        await self.persist()

    async def broadcast_awareness(self, payload: bytes, origin: Any) -> None:
        await self.broadcast(encode_awareness(payload), exclude=origin)

    # ── who commits ──────────────────────────────────────────────────────────

    async def _tell(self, websocket: Any, payload: dict[str, Any]) -> None:
        try:
            await websocket.send_bytes(encode_role(json.dumps(payload)))
        except Exception:
            # A socket that has already gone. The disconnect path will tidy up.
            self.connections.discard(websocket)
            self.writers.discard(websocket)

    async def announce_roles(self, *, leaving: Any = None) -> None:
        """Tells the room who is expected to commit it, before it matters.

        The client used to answer this for itself, by counting the peers in its
        own awareness snapshot as it left. That is wrong in four ways at once:
        two peers leaving together each see an empty room and both commit; a
        last leaver holding only `read` fails silently; a crash means nobody
        commits and nobody is told; and the peer list is empty exactly when the
        trailers need it.

        The server knows all four things, so it decides. Elected *before* the
        last writer leaves rather than after, which is the difference between
        knowing you are responsible and discovering it too late to matter.
        """
        writers = [socket for socket in self.writers if socket is not leaving]

        if len(writers) == 1:
            await self._tell(
                writers[0],
                {
                    "flusher": True,
                    "pending": self.flush_pending,
                    "contributors": self.contributor_list(),
                },
            )
            return

        if not writers:
            # Nobody left who could commit. Said plainly to whoever remains, so
            # a read-only peer watching the document knows their co-authors'
            # work is sitting uncommitted rather than assuming it was saved.
            self.flush_pending = True
            for socket in self.connections:
                if socket is leaving:
                    continue
                await self._tell(socket, {"flusher": False, "noWriter": True})
            return

        # More than one writer: nobody is the flusher yet. Anyone previously
        # elected has to be told, or a peer that was briefly alone keeps
        # believing it is responsible.
        for socket in writers:
            await self._tell(socket, {"flusher": False})

    def note_flushed(self) -> None:
        """A client reported that it committed the room. The debt is settled."""
        self.flush_pending = False

    # ── durability ───────────────────────────────────────────────────────────

    async def persist(self, force: bool = False) -> None:
        """Writes a snapshot, at most every `snapshot_debounce_seconds`.

        Updates are cheap to apply and comparatively expensive to store, so the
        steady state is debounced and the room flushes unconditionally when it
        empties.
        """
        if not self.dirty:
            return
        now = time.monotonic()
        if not force and now - self.last_snapshot < self._debounce:
            return
        self.last_snapshot = now
        async with self.lock:
            state = self.doc.get_update()
            self.dirty = False
        try:
            await get_snapshot_store().store(snapshot_key(self.room_id), state)
        except Exception as error:
            # Put the flag back: an unwritten change is still unwritten, and
            # the next attempt must try again rather than assume success.
            self.dirty = True
            logger.error("room %s: snapshot failed: %s", self.room_id, error)

    def text(self, field: str = "markdown") -> str:
        return str(self.doc.get(field, type=Text))


class RoomRegistry:
    """Owns every live room and decides when one may be forgotten."""

    def __init__(self) -> None:
        self._rooms: dict[str, Room] = {}
        self._lock: asyncio.Lock | None = None
        self._lock_loop: asyncio.AbstractEventLoop | None = None

    def _get_lock(self) -> asyncio.Lock:
        # Created lazily: an asyncio.Lock binds to the running loop, and this
        # registry is constructed at import time when there may not be one.
        #
        # It is also rebuilt whenever the loop changes. A lock remembers the
        # loop it first ran on and raises "bound to a different event loop" on
        # any other — so this module-level singleton, holding a lock from a
        # loop that has since closed, would refuse to open a single room. In
        # production that is one loop for the process's life; it bites where a
        # loop is replaced under a long-lived object, as every test that builds
        # its own app does.
        loop = asyncio.get_running_loop()
        if self._lock is None or self._lock_loop is not loop:
            self._lock = asyncio.Lock()
            self._lock_loop = loop
        return self._lock

    def peer_count(self, room_id: str) -> int:
        """How many peers are attached, without materialising the room.

        Deliberately does not `acquire`: this answers a question asked before
        joining — "is anyone already in there?" — and loading a snapshot for
        every such question would make merely opening a document expensive.
        """
        room = self._rooms.get(room_id)
        return len(room.connections) if room else 0

    async def acquire(self, room_id: str) -> Room:
        async with self._get_lock():
            room = self._rooms.get(room_id)
            if room is None:
                room = Room(room_id)
                await room.bootstrap()
                self._rooms[room_id] = room
            room.empty_since = None
            return room

    async def release(self, room: Room) -> None:
        """Called when a peer leaves. Flushes, and marks the room evictable.

        Eviction is deferred rather than immediate: the previous implementation
        dropped the room the moment the last socket closed, so a reconnect —
        a laptop lid, a wifi handover — paid a full reload and raced the
        in-flight snapshot write.
        """
        if room.connections:
            return
        await room.persist(force=True)
        room.empty_since = time.monotonic()

    async def evict_idle(self) -> list[str]:
        settings = get_settings()
        cutoff = time.monotonic() - settings.room_idle_eviction_seconds
        evicted = []
        async with self._get_lock():
            for room_id, room in list(self._rooms.items()):
                if room.connections or room.empty_since is None:
                    continue
                if room.empty_since <= cutoff:
                    del self._rooms[room_id]
                    evicted.append(room_id)
        return evicted

    def get(self, room_id: str) -> Room | None:
        return self._rooms.get(room_id)

    @property
    def count(self) -> int:
        return len(self._rooms)

    def clear(self) -> None:
        self._rooms.clear()


registry = RoomRegistry()
