/**
 * Frontmatter's own frames on the y-websocket wire.
 *
 * The sync and awareness frames belong to y-websocket and are left entirely
 * alone. These two are ours, numbered well clear of its range so that neither
 * side can mistake one for the other, and mirroring `server/collab/protocol.py`
 * exactly.
 *
 * The encoder is written out here rather than imported from `lib0` — which does
 * own this format, and which every Yjs package uses — because `lib0` is only in
 * the tree as somebody else's transitive dependency. Importing it directly
 * would mean depending on a package this project never declared, at whatever
 * version hoisting happened to produce. Two functions is a cheaper price than
 * that.
 */

/** Client → server: "here is a fresh grant, keep me connected." */
export const MSG_GRANT = 16;

/** Server → client: "your access in this room is now this." */
export const MSG_ACCESS = 17;

/**
 * Server → client: "you are the one who should commit this room."
 * Client → server: "I committed it."
 */
export const MSG_ROLE = 18;

/** What the server says about this peer's responsibility for the room. */
export interface RoomRole {
  /** Whether this peer is the one expected to commit when the room empties. */
  flusher: boolean;
  /** Whether the job was inherited from somebody who left without doing it. */
  pending?: boolean;
  /** Nobody connected can write, so the work is going uncommitted. */
  noWriter?: boolean;
  /** Who to credit, accumulated by the server over the whole session. */
  contributors?: Array<{ name: string; email: string }>;
}

/** LEB128, as lib0 writes it. */
export function writeVarUint(value: number): Uint8Array {
  if (value < 0) throw new Error('varint cannot encode a negative value');
  const out: number[] = [];
  let remaining = value;
  do {
    let byte = remaining & 0x7f;
    remaining >>>= 7;
    if (remaining) byte |= 0x80;
    out.push(byte);
  } while (remaining);
  return new Uint8Array(out);
}

export function writeVarBytes(payload: Uint8Array): Uint8Array {
  const length = writeVarUint(payload.length);
  const frame = new Uint8Array(length.length + payload.length);
  frame.set(length, 0);
  frame.set(payload, length.length);
  return frame;
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

/** Frames a replacement grant for an already-open socket. */
export function encodeGrant(token: string): Uint8Array {
  return concat(writeVarUint(MSG_GRANT), writeVarBytes(new TextEncoder().encode(token)));
}

/** Frames this peer's report that it has committed the room. */
export function encodeFlushed(): Uint8Array {
  const body = new TextEncoder().encode(JSON.stringify({ flushed: true }));
  return concat(writeVarUint(MSG_ROLE), writeVarBytes(body));
}

/** LEB128 read, returning the value and where it ended. */
export function readVarUint(data: Uint8Array, offset = 0): { value: number; offset: number } {
  let value = 0;
  let shift = 0;
  let cursor = offset;
  for (;;) {
    if (cursor >= data.length) throw new Error('truncated varint');
    const byte = data[cursor];
    cursor += 1;
    value |= (byte & 0x7f) << shift;
    if (!(byte & 0x80)) return { value, offset: cursor };
    shift += 7;
    if (shift > 35) throw new Error('varint too long');
  }
}

/**
 * Reads a role frame's payload.
 *
 * Returns null for anything unreadable rather than throwing. This arrives on
 * the socket's message path, where an exception would take down the connection
 * — and a frame we cannot parse is a reason to ignore one message, never a
 * reason to drop somebody out of the document they are writing in.
 */
export function decodeRole(payload: Uint8Array): RoomRole | null {
  try {
    const { value: length, offset } = readVarUint(payload, 0);
    const body = payload.subarray(offset, offset + length);
    if (body.length !== length) return null;

    const parsed = JSON.parse(new TextDecoder().decode(body));
    if (!parsed || typeof parsed !== 'object') return null;
    return { ...parsed, flusher: parsed.flusher === true };
  } catch {
    return null;
  }
}
