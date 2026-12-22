/**
 * The images a commit has to carry.
 *
 * Committing the markdown alone produces a document that renders for the person
 * who wrote it and for nobody else: their machine has the file in `.assets`,
 * and a fresh clone has a broken image. So a commit of the text is also a
 * commit of whatever the text now references and the branch does not yet hold.
 *
 * Two decisions are worth stating:
 *
 * **Only what is referenced, and only what is missing.** The set is computed
 * from the markdown being committed, not from the contents of `.assets` — a
 * directory which legitimately holds images from other documents in the same
 * repository, and older versions of this one. Committing the directory would
 * quietly resurrect assets a previous commit deleted.
 *
 * **Absence on the branch is checked, not assumed.** Asset names are content
 * addresses, so a file already on the branch under the same name is already the
 * right bytes and re-committing it is pure noise in the diff. The check costs
 * one request per candidate and is skipped entirely when there are none, which
 * is the common case.
 */
import { absolutePathFor, extractImageRefs, digestFromRef } from './assetResolver';
import { cachedAssetPath } from './assetCache';
import { fetchAsset } from './assetClient';
import type { ForgePort } from '../forge/ports';
import type { FileChange } from '../forge/types';

/** Where an asset lives relative to the document that references it. */
const ASSET_SEGMENT = '.assets/imgs/';

export interface AssetSource {
  /** Bytes for a reference, or null when this machine does not have them. */
  read(ref: string): Promise<Uint8Array | null>;
}

/**
 * The repository path an asset reference resolves to.
 *
 * References are relative to the document, so a document at `docs/guide.md`
 * referencing `./.assets/imgs/x.webp` means `docs/.assets/imgs/x.webp`. Getting
 * this wrong does not fail — it commits a second copy at the wrong path and
 * leaves the reference broken.
 */
export function assetPathFor(documentPath: string, ref: string): string | null {
  const cleaned = ref.split(/[?#]/)[0].replace(/^\.\//, '');
  if (!cleaned.includes(ASSET_SEGMENT)) return null;
  // Absolute or parent-relative references are refused rather than guessed at:
  // a path that climbs out of the document's directory cannot be expressed
  // safely, and committing it somewhere plausible would be worse than not.
  if (cleaned.startsWith('/') || cleaned.includes('../')) return null;

  const normalized = documentPath.replace(/\\/g, '/');
  const directory = normalized.includes('/')
    ? normalized.slice(0, normalized.lastIndexOf('/') + 1)
    : '';
  return `${directory}${cleaned}`;
}

/**
 * Works out the extra file changes a commit of this markdown needs.
 *
 * Resolves empty whenever it can — no references, nothing missing, no bytes
 * available — because an image that cannot be found is not a reason to refuse
 * the commit. The text is still worth committing, and the reference will
 * resolve once whoever has the bytes commits them.
 */
export async function assetsForCommit(options: {
  forge: ForgePort;
  repo: string;
  branch: string;
  /** Repository-relative path of the document being committed. */
  documentPath: string;
  markdown: string;
  source: AssetSource;
}): Promise<FileChange[]> {
  const { forge, repo, branch, documentPath, markdown, source } = options;

  const candidates = new Map<string, string>(); // repository path -> reference
  for (const ref of extractImageRefs(markdown)) {
    // Only content-addressed assets. A reference to an external URL is not
    // ours to commit, and a pre-existing image with no digest is already in
    // the repository or was never in this scheme.
    if (!digestFromRef(ref)) continue;
    const path = assetPathFor(documentPath, ref);
    if (path && !candidates.has(path)) candidates.set(path, ref);
  }
  if (candidates.size === 0) return [];

  const changes: FileChange[] = [];
  for (const [path, ref] of candidates) {
    // Already there, under a name that is a hash of its contents: same bytes.
    const existing = await forge.getFile(repo, path, branch).catch(() => null);
    if (existing) continue;

    const bytes = await source.read(ref).catch(() => null);
    if (!bytes) continue;

    changes.push({ path, content: toBase64(bytes), encoding: 'base64' });
  }

  return changes;
}

/**
 * Where this machine can find an asset's bytes, in order of cost.
 *
 * The three sources are three different people. The local file is what the
 * person who pasted the image has. The cache is what a peer who has already
 * looked at it has. The room is for the peer who has neither — which includes
 * the case that matters most here: the last person in the room, committing on
 * everybody's behalf, who never opened the paragraph containing the picture.
 */
export function documentAssetSource(options: {
  documentId: string;
  docDir?: string;
}): AssetSource {
  const { documentId, docDir } = options;

  return {
    async read(ref: string): Promise<Uint8Array | null> {
      const absolute = absolutePathFor(ref, docDir);
      if (absolute) {
        const local = await readFileIfPresent(absolute);
        if (local) return local;
      }

      const digest = digestFromRef(ref);
      if (!digest) return null;

      const cached = await cachedAssetPath(digest);
      if (cached) {
        const bytes = await readFileIfPresent(cached);
        if (bytes) return bytes;
      }

      return fetchAsset(documentId, digest);
    },
  };
}

async function readFileIfPresent(path: string): Promise<Uint8Array | null> {
  try {
    const { invoke } = await import('../filesystem/tauriCommands');
    if (!(await invoke('asset_exists', { path }))) return null;
    const bytes = await invoke('asset_read_bytes', { path });
    return new Uint8Array(bytes);
  } catch {
    // No Tauri bridge, or an unreadable file. Either way, try the next source.
    return null;
  }
}

/**
 * Base64 without blowing the stack.
 *
 * `String.fromCharCode(...bytes)` is the obvious spelling and throws
 * `RangeError` somewhere around a hundred thousand arguments — which for an
 * image means it works in every test and fails on real photographs.
 */
export function toBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + CHUNK));
  }
  return btoa(binary);
}
