/**
 * Content-addressed assets.
 *
 * Images used to be uploaded to a Cloudflare R2 bucket through the backend and
 * read back through presigned URLs. That is gone, and its replacement is not
 * another bucket: **an image is a file in your git repository**, committed
 * alongside the markdown that references it.
 *
 * Removing the bucket removes a paid dependency from self-hosting, and it means
 * a cloned repository carries its own images rather than pointing at URLs that
 * expire or that a reader has no credentials for.
 *
 * There is still a transfer, and it is not a bucket either. A commit is the
 * *durable* home for an image and a poor *live* one — four round trips, a
 * commit per paste against an explicit commit policy, and impossible for a peer
 * with read access. So bytes reach the other people in the room through the
 * room itself (`src/collab/roomBlobs.ts`), addressed by the same digest, and
 * reach the repository on the next commit. Two paths, two lifetimes, one
 * address.
 *
 * The addressing scheme is unchanged: an asset is identified by the leading hex
 * of its SHA-256, which is what makes deduplication and the `-<digest>.<ext>`
 * filename convention work.
 */
import { getRoomBlob, putRoomBlob, type BlobDelivery } from '../../collab/roomBlobs';

/** Characters of SHA-256 hex used to identify an asset. */
export const DIGEST_LENGTH = 16;

export type { BlobDelivery };

/** The asset's identity: the leading hex of its SHA-256. Purely local. */
export async function digestBytes(bytes: Uint8Array): Promise<string> {
  const buffer = await crypto.subtle.digest('SHA-256', bytes as unknown as ArrayBuffer);
  return Array.from(new Uint8Array(buffer))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, DIGEST_LENGTH);
}

/**
 * Offers an asset to the other people in the room.
 *
 * Returns what happened rather than throwing. This used to throw
 * unconditionally, from inside the Excalidraw save handler among other places,
 * which made pasting an image into a collaborative document a silent
 * data-loss path. But the opposite — treating delivery as required — would be
 * just as wrong: the local copy has already been written, the commit will carry
 * it, and a document with nobody else in it has no room to deliver to. Failing
 * here costs co-authors a picture until the next commit, and costs the person
 * who pasted it nothing.
 */
export async function uploadAsset(
  bytes: Uint8Array,
  documentId: string,
  digest: string,
): Promise<BlobDelivery> {
  return putRoomBlob(documentId, digest, bytes);
}

/**
 * Fetches an asset a co-author added but this machine has never had.
 *
 * Null for every reason it is unavailable — no room, no upload yet, server
 * unreachable — because the caller treats them identically: leave the reference
 * unresolved and look again on the next pass.
 */
export async function fetchAsset(
  documentId: string,
  digest: string,
): Promise<Uint8Array | null> {
  return getRoomBlob(documentId, digest);
}
