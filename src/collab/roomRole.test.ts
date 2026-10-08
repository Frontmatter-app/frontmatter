/**
 * The frame that decides who commits.
 *
 * The client's job here is narrow — read what the server said, hold it, and
 * never compute it locally — so the tests are about the reading being safe and
 * the default being the cautious one. A frame this cannot parse arrives on the
 * socket's message path, where throwing would drop somebody out of the document
 * they are writing in.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { MSG_ROLE, decodeRole, encodeFlushed, readVarUint } from './roomProtocol';
import { useRoomStore } from './roomStore';

/** Frames a role payload the way the server does: varBytes of JSON. */
function roleFrame(payload: unknown): Uint8Array {
  const body = new TextEncoder().encode(JSON.stringify(payload));
  const length = new Uint8Array([body.length]);
  const out = new Uint8Array(length.length + body.length);
  out.set(length, 0);
  out.set(body, length.length);
  return out;
}

describe('decodeRole', () => {
  it('reads an election', () => {
    const role = decodeRole(
      roleFrame({ flusher: true, pending: false, contributors: [] }),
    );
    expect(role).toEqual({ flusher: true, pending: false, contributors: [] });
  });

  it('reads an inherited flush and who to credit', () => {
    const role = decodeRole(
      roleFrame({
        flusher: true,
        pending: true,
        contributors: [{ name: 'Ada', email: 'ada@example.com' }],
      }),
    );
    expect(role?.pending).toBe(true);
    expect(role?.contributors).toEqual([{ name: 'Ada', email: 'ada@example.com' }]);
  });

  it('reads "nobody here can write"', () => {
    expect(decodeRole(roleFrame({ flusher: false, noWriter: true }))?.noWriter).toBe(true);
  });

  it('treats a missing flag as not being the flusher', () => {
    // The cautious direction. An uncommitted document is recoverable; two peers
    // racing into two commits of the same text is what this replaced.
    expect(decodeRole(roleFrame({}))?.flusher).toBe(false);
    expect(decodeRole(roleFrame({ flusher: 'yes' }))?.flusher).toBe(false);
  });

  it('returns null for anything unreadable rather than throwing', () => {
    // This runs on the socket's message path.
    expect(decodeRole(new Uint8Array([]))).toBeNull();
    expect(decodeRole(new Uint8Array([200, 1, 2]))).toBeNull();
    expect(decodeRole(roleFrame('not an object'))).toBeNull();
    expect(() => decodeRole(new Uint8Array([4, 0x7b, 0x7b, 0x7b, 0x7b]))).not.toThrow();
  });

  it('refuses a frame that claims more bytes than it carries', () => {
    expect(decodeRole(new Uint8Array([40, 0x7b, 0x7d]))).toBeNull();
  });
});

describe('encodeFlushed', () => {
  it('frames a flush report the server will recognise', () => {
    const frame = encodeFlushed();
    const { value: messageType, offset } = readVarUint(frame, 0);
    expect(messageType).toBe(MSG_ROLE);

    const { value: length, offset: bodyAt } = readVarUint(frame, offset);
    const body = JSON.parse(new TextDecoder().decode(frame.subarray(bodyAt, bodyAt + length)));
    expect(body).toEqual({ flushed: true });
  });
});

describe('flush state in the room store', () => {
  beforeEach(() => useRoomStore.setState({ rooms: {} }));

  const membership = {
    roomId: 'r1_abc',
    access: 'write' as const,
    verification: 'unverified' as const,
  };

  it('records the election against an existing membership', () => {
    useRoomStore.getState().join('doc-1', membership);
    useRoomStore.getState().setFlushState('doc-1', { isFlusher: true, noWriter: false });

    expect(useRoomStore.getState().rooms['doc-1'].isFlusher).toBe(true);
    expect(useRoomStore.getState().rooms['doc-1'].roomId).toBe('r1_abc');
  });

  it('ignores a role for a document with no room yet', () => {
    // The frame can outpace the join being recorded; the server re-announces.
    useRoomStore.getState().setFlushState('doc-1', { isFlusher: true, noWriter: false });
    expect(useRoomStore.getState().rooms['doc-1']).toBeUndefined();
  });

  it('does not churn state when nothing changed', () => {
    useRoomStore.getState().join('doc-1', membership);
    useRoomStore.getState().setFlushState('doc-1', { isFlusher: true, noWriter: false });
    const first = useRoomStore.getState().rooms['doc-1'];

    useRoomStore.getState().setFlushState('doc-1', { isFlusher: true, noWriter: false });
    expect(useRoomStore.getState().rooms['doc-1']).toBe(first);
  });

  it('records that nobody in the room can commit', () => {
    useRoomStore.getState().join('doc-1', { ...membership, access: 'read' });
    useRoomStore.getState().setFlushState('doc-1', { isFlusher: false, noWriter: true });

    expect(useRoomStore.getState().rooms['doc-1'].noWriter).toBe(true);
  });
});
