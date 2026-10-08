/**
 * Getting bytes to the other people in the room.
 *
 * An image pasted mid-session has two destinations and they run at different
 * speeds. The repository is the durable one, and it is where the image ends up
 * on the next commit — but committing takes four round trips, turns every paste
 * into a commit against an explicit commit policy, and cannot be done at all by
 * a peer with read access. So the fast path is this: the bytes go to the room,
 * addressed by the digest the pipeline has already computed, and the other
 * peers fetch them by that digest as soon as the reference reaches them.
 *
 * Three things this deliberately is not:
 *
 *  - **Not the durable copy.** Blobs expire. What makes an image survive is the
 *    commit; this only makes it *visible* in the meantime.
 *  - **Not carried in the document.** Bytes in the Yjs doc would ride in every
 *    snapshot and every joiner's initial sync, base64-inflated by a third.
 *    `excalidrawYjsSync.ts` documents why that was removed once already.
 *  - **Not authenticated by the session.** These requests carry the room grant,
 *    which names one room and one bit of authority — so this code path cannot
 *    be talked into reaching another room's assets.
 *
 * Everything here fails soft. No server, no room, an expired grant, a peer who
 * has not uploaded yet: each leaves the caller with whatever it had locally,
 * which for the person who pasted the image is the image itself.
 */
import { getServerUrl } from '../api/serverUrl';
import { registry } from '../yjs/DocumentRegistry';

/** Whether the bytes reached the room, and if not, why not. */
export type BlobDelivery = 'delivered' | 'no-room' | 'read-only' | 'failed';

function blobUrl(roomId: string, digest: string): string | null {
  const base = getServerUrl();
  if (!base) return null;
  return `${base}/rooms/${encodeURIComponent(roomId)}/blobs/${encodeURIComponent(digest)}`;
}

/**
 * Credentials for the room this document is in, or null when it is in none.
 *
 * A document with no room is the ordinary single-player case, not a failure.
 */
function credentialsFor(documentId: string) {
  return registry.getProvider(documentId)?.credentials() ?? null;
}

export async function putRoomBlob(
  documentId: string,
  digest: string,
  bytes: Uint8Array,
): Promise<BlobDelivery> {
  const credentials = credentialsFor(documentId);
  if (!credentials) return 'no-room';

  // The server refuses this anyway; catching it here keeps a read-only peer
  // from being told their image failed to send when it was never going to.
  if (credentials.access !== 'write') return 'read-only';

  const url = blobUrl(credentials.roomId, digest);
  if (!url) return 'no-room';

  try {
    const response = await fetch(url, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${credentials.token}`,
        'Content-Type': 'application/octet-stream',
      },
      body: bytes as unknown as BodyInit,
    });
    return response.ok ? 'delivered' : 'failed';
  } catch {
    return 'failed';
  }
}

/**
 * Fetches an asset another peer put in the room.
 *
 * Null covers every reason it is not available — no room, expired grant, not
 * uploaded, server down — because the caller does the same thing in all of
 * them: leave the reference unresolved and try again on the next pass.
 */
export async function getRoomBlob(
  documentId: string,
  digest: string,
): Promise<Uint8Array | null> {
  const credentials = credentialsFor(documentId);
  if (!credentials) return null;

  const url = blobUrl(credentials.roomId, digest);
  if (!url) return null;

  try {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${credentials.token}` },
    });
    if (!response.ok) return null;
    return new Uint8Array(await response.arrayBuffer());
  } catch {
    return null;
  }
}

/** Whether this document is in a room at all, so callers can skip the attempt. */
export function isInRoom(documentId: string): boolean {
  return credentialsFor(documentId) !== null;
}
