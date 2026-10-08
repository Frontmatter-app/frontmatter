"""Electing whoever commits the room.

The client used to answer this for itself, by counting the peers in its own
awareness snapshot as it left. Every test here is one of the four ways that was
wrong: two peers leaving together and both committing, a last leaver who cannot
write failing silently, a crash leaving the work uncommitted and nobody told,
and the contributor list being empty exactly when the trailers need it.
"""
from __future__ import annotations

import json

import pytest

from server.collab.protocol import (
    MSG_ROLE,
    encode_role,
    read_awareness_state,
    read_var_bytes,
    read_var_uint,
    write_var_bytes,
    write_var_uint,
)
from server.collab.room import Room
from server.ports.snapshots import set_snapshot_store


class InMemorySnapshotStore:
    def __init__(self) -> None:
        self.data: dict[str, bytes] = {}

    async def load(self, key: str) -> bytes | None:
        return self.data.get(key)

    async def store(self, key: str, payload: bytes) -> None:
        self.data[key] = payload

    async def delete(self, key: str) -> None:
        self.data.pop(key, None)


@pytest.fixture(autouse=True)
def store():
    set_snapshot_store(InMemorySnapshotStore())
    yield
    set_snapshot_store(None)


class FakeSocket:
    """Records the role frames a peer was sent."""

    def __init__(self, name: str = "peer") -> None:
        self.name = name
        self.sent: list[bytes] = []
        self.broken = False

    async def send_bytes(self, payload: bytes) -> None:
        if self.broken:
            raise ConnectionError("gone")
        self.sent.append(payload)

    @property
    def roles(self) -> list[dict]:
        out = []
        for frame in self.sent:
            message_type, offset = read_var_uint(frame, 0)
            if message_type != MSG_ROLE:
                continue
            payload, _ = read_var_bytes(frame, offset)
            out.append(json.loads(payload.decode("utf-8")))
        return out

    @property
    def last_role(self) -> dict | None:
        return self.roles[-1] if self.roles else None


def awareness_frame(client_id: int, state: dict | None) -> bytes:
    """One awareness entry, as y-protocols encodes it."""
    body = json.dumps(state) if state is not None else "null"
    return (
        write_var_uint(1)
        + write_var_uint(client_id)
        + write_var_uint(1)
        + write_var_bytes(body.encode("utf-8"))
    )


def join(room: Room, socket: FakeSocket, *, can_write: bool = True) -> None:
    room.connections.add(socket)
    if can_write:
        room.writers.add(socket)


def leave(room: Room, socket: FakeSocket) -> None:
    room.connections.discard(socket)
    room.writers.discard(socket)


async def test_a_lone_writer_is_told_it_is_the_flusher() -> None:
    room = Room("r1_solo")
    alice = FakeSocket("alice")
    join(room, alice)

    await room.announce_roles()

    assert alice.last_role == {"flusher": True, "pending": False, "contributors": []}


async def test_two_writers_means_nobody_is_solely_responsible() -> None:
    """The race the old client-side count produced.

    Two peers leaving together each saw an empty room and each committed.
    """
    room = Room("r1_pair")
    alice, bob = FakeSocket("alice"), FakeSocket("bob")
    join(room, alice)
    join(room, bob)

    await room.announce_roles()

    assert alice.last_role == {"flusher": False}
    assert bob.last_role == {"flusher": False}


async def test_the_remaining_writer_is_elected_before_the_other_leaves() -> None:
    """Elected *before* it matters, which is the whole point.

    Discovering you were responsible after the room is already empty is too
    late to do anything about it.
    """
    room = Room("r1_handover")
    alice, bob = FakeSocket("alice"), FakeSocket("bob")
    join(room, alice)
    join(room, bob)
    await room.announce_roles()

    leave(room, bob)
    await room.announce_roles(leaving=bob)

    assert alice.last_role is not None
    assert alice.last_role["flusher"] is True
    # And the peer on its way out is not told it inherited anything.
    assert bob.last_role == {"flusher": False}


async def test_a_room_of_readers_is_told_nobody_can_commit() -> None:
    """The silent failure: a last leaver holding only `read`.

    Their commit would be refused by the forge, and under the old scheme
    nothing said so — the work simply stayed uncommitted.
    """
    room = Room("r1_readers")
    writer = FakeSocket("writer")
    reader = FakeSocket("reader")
    join(room, writer)
    join(room, reader, can_write=False)

    leave(room, writer)
    await room.announce_roles(leaving=writer)

    assert reader.last_role == {"flusher": False, "noWriter": True}
    assert room.flush_pending is True


async def test_the_debt_survives_everybody_leaving() -> None:
    """A crash, or simply closing the laptop, must not lose the flush."""
    room = Room("r1_abandoned")
    alice = FakeSocket("alice")
    join(room, alice)
    await room.announce_roles()

    leave(room, alice)
    await room.announce_roles(leaving=alice)

    assert room.flush_pending is True


async def test_the_next_writer_inherits_a_pending_flush() -> None:
    room = Room("r1_inherited")
    alice = FakeSocket("alice")
    join(room, alice)
    leave(room, alice)
    await room.announce_roles(leaving=alice)

    bob = FakeSocket("bob")
    join(room, bob)
    await room.announce_roles()

    assert bob.last_role is not None
    assert bob.last_role["flusher"] is True
    assert bob.last_role["pending"] is True


async def test_reporting_a_flush_settles_the_debt() -> None:
    room = Room("r1_settled")
    room.flush_pending = True

    room.note_flushed()

    assert room.flush_pending is False


async def test_a_broken_socket_does_not_break_the_announcement() -> None:
    room = Room("r1_broken")
    alice, bob = FakeSocket("alice"), FakeSocket("bob")
    alice.broken = True
    join(room, alice)
    join(room, bob)

    await room.announce_roles()

    # The dead socket is dropped rather than retried forever, and the live peer
    # still hears about it.
    assert alice not in room.connections
    assert bob.last_role is not None


class TestContributors:
    """Who to credit, recorded as people arrive rather than as they leave."""

    def test_a_peer_is_recorded_from_its_awareness(self) -> None:
        room = Room("r1_credit")
        room.record_awareness(
            7, awareness_frame(7, {"user": {"name": "Ada", "email": "ada@example.com"}})
        )

        assert room.contributor_list() == [{"name": "Ada", "email": "ada@example.com"}]

    def test_a_contributor_outlives_their_presence(self) -> None:
        """The bug this exists to prevent.

        Awareness is emptied by people leaving — the moment a flush happens —
        so reading credit off it produced an empty trailer list every time.
        """
        room = Room("r1_outlives")
        room.record_awareness(
            7, awareness_frame(7, {"user": {"name": "Ada", "email": "ada@example.com"}})
        )
        room.awareness.clear()

        assert room.contributor_list() == [{"name": "Ada", "email": "ada@example.com"}]

    def test_one_person_on_two_clients_is_one_contributor(self) -> None:
        room = Room("r1_dedupe")
        for client_id in (1, 2):
            room.record_awareness(
                client_id,
                awareness_frame(client_id, {"user": {"name": "Ada", "email": "ada@example.com"}}),
            )

        assert len(room.contributor_list()) == 1

    def test_a_peer_with_no_address_is_not_invented(self) -> None:
        # Git needs an address for a trailer, and fabricating one would credit
        # somebody's writing to an account that does not exist.
        room = Room("r1_anon")
        room.record_awareness(7, awareness_frame(7, {"user": {"name": "Anon", "email": None}}))

        assert room.contributor_list() == []

    def test_a_departure_does_not_erase_a_contributor(self) -> None:
        # y-protocols sends `null` for a peer that has gone.
        room = Room("r1_departure")
        room.record_awareness(
            7, awareness_frame(7, {"user": {"name": "Ada", "email": "ada@example.com"}})
        )
        room.record_awareness(7, awareness_frame(7, None))

        assert len(room.contributor_list()) == 1

    def test_unparseable_awareness_is_ignored(self) -> None:
        room = Room("r1_garbage")
        room.record_awareness(7, b"\xff\xfe not a frame")
        room.record_awareness(8, awareness_frame(8, {"user": "not an object"}))

        assert room.contributor_list() == []


async def test_the_elected_flusher_receives_the_contributor_list() -> None:
    room = Room("r1_credited")
    room.record_awareness(
        7, awareness_frame(7, {"user": {"name": "Ada", "email": "ada@example.com"}})
    )
    alice = FakeSocket("alice")
    join(room, alice)

    await room.announce_roles()

    assert alice.last_role is not None
    assert alice.last_role["contributors"] == [{"name": "Ada", "email": "ada@example.com"}]


def test_role_frames_round_trip() -> None:
    frame = encode_role(json.dumps({"flusher": True}))
    message_type, offset = read_var_uint(frame, 0)
    payload, _ = read_var_bytes(frame, offset)

    assert message_type == MSG_ROLE
    assert json.loads(payload.decode("utf-8")) == {"flusher": True}


def test_awareness_state_is_readable() -> None:
    frame = awareness_frame(42, {"user": {"name": "Ada"}})
    assert read_awareness_state(frame) == (42, '{"user": {"name": "Ada"}}')


def test_unreadable_awareness_state_is_none() -> None:
    assert read_awareness_state(b"") is None
    assert read_awareness_state(b"\x01") is None
