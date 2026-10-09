/**
 * Content-addressed assets.
 *
 * An image is a file in your git repository, committed alongside the markdown
 * that references it.
 *
 * The addressing scheme: an asset is identified by the leading hex
 * of its SHA-256, which is what makes deduplication and the `-<digest>.<ext>`
 * filename convention work.
 */

/** Characters of SHA-256 hex used to identify an asset. */
export const DIGEST_LENGTH = 16;

/** Whether the bytes reached the room, and if not, why not. */
export type BlobDelivery = 'delivered' | 'no-room' | 'read-only' | 'failed';

/** The asset's identity: the leading hex of its SHA-256. Purely local. */
export async function digestBytes(bytes: Uint8Array): Promise<string> {
  const buffer = await crypto.subtle.digest('SHA-256', bytes as unknown as ArrayBuffer);
  return Array.from(new Uint8Array(buffer))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, DIGEST_LENGTH);
}

/**
 * Uploads an asset. Without collaboration servers, images are stored locally and in git.
 */
export async function uploadAsset(
  _bytes: Uint8Array,
  _documentId: string,
  _digest: string,
): Promise<BlobDelivery> {
  return 'no-room';
}

/**
 * Fetches an asset. Without collaboration servers, assets are read locally from the filesystem.
 */
export async function fetchAsset(
  _documentId: string,
  _digest: string,
): Promise<Uint8Array | null> {
  return null;
}

