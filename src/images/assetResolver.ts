/**
 * Turning a stored reference into a URL that works right now.
 *
 * Markdown holds a path, never a transport URL:
 *
 *     ![Diagram](./.assets/imgs/diagram-4f3a9c21b70e5d88.webp)
 *                               └─ slug ─┘└─── digest ────┘
 *
 * That path is the same whether the document is local, synced, personal, or on
 * a team — which is what lets a document move between them without rewriting.
 * It also has to be a path rather than a URL for a second reason: cloud reads
 * are presigned and expire, so a URL baked into the document would go stale.
 *
 * Resolution order is local file, then the on-disk cache, then the room. The
 * first two need no network; the third is how an image a co-author pasted two
 * seconds ago becomes visible here before anybody commits anything. What comes
 * back from the room is written into the cache, so it resolves locally from
 * then on and the working copy is complete whether or not the room is still up.
 */
import { convertFileSrc } from '@tauri-apps/api/core';
import { DIGEST_LENGTH, fetchAsset } from './assetClient';
import { cacheAsset, cachedAssetPath } from './assetCache';

/** Matches the path portion of a markdown image reference. */
const IMAGE_REFERENCE = /!\[[^\]]*\]\(([^)\s]+)/g;

const DIGEST_IN_NAME = new RegExp(`-([0-9a-f]{${DIGEST_LENGTH}})\\.[a-z0-9]+$`);

/** Absolute paths of references known to exist on disk, keyed by reference. */
const localPaths = new Map<string, string>();

/**
 * Digests the room has already been asked for and did not have.
 *
 * Without this, a document referencing an image nobody has uploaded yet asks
 * for it on every debounce and every fifteen-minute sweep, for as long as the
 * document stays open. Cleared whenever a fetch succeeds, since one arriving is
 * good evidence that others are on their way.
 */
const missingFromRoom = new Set<string>();

/**
 * The directory relative references resolve against.
 *
 * Module-level because the CodeMirror image widgets are constructed deep inside
 * the extension and have no route to workspace context.
 */
let baseDir = '';

export function setImageBaseDir(dir: string | undefined | null): void {
  if ((dir || '') === baseDir) return;
  baseDir = dir || '';
  // References are relative to the document, so they mean different files now.
  localPaths.clear();
}

export function getImageBaseDir(): string {
  return baseDir;
}

/** The digest embedded in a content-addressed filename, if there is one. */
export function digestFromRef(ref: string): string | null {
  const name = ref.split(/[?#]/)[0].split('/').pop() || '';
  return DIGEST_IN_NAME.exec(name)?.[1] ?? null;
}

export function extractImageRefs(markdown: string): string[] {
  const refs = new Set<string>();
  for (const match of markdown.matchAll(IMAGE_REFERENCE)) {
    if (match[1]) refs.add(match[1]);
  }
  return Array.from(refs);
}

function isAbsolute(ref: string): boolean {
  return (
    ref.startsWith('http://') ||
    ref.startsWith('https://') ||
    ref.startsWith('data:') ||
    ref.startsWith('asset:')
  );
}

/** Absolute filesystem path a relative reference points at, if resolvable. */
export function absolutePathFor(ref: string, docDir?: string): string | null {
  if (isAbsolute(ref)) return null;
  const cleaned = ref.replace(/^file:\/\//, '').replace(/\\/g, '/');
  if (cleaned.startsWith('/') || /^[a-zA-Z]:\//.test(cleaned)) return cleaned;
  const rawBase = docDir || baseDir;
  if (!rawBase) return null;
  const base = rawBase.replace(/\\/g, '/');
  const normalizedBase = base === '.' ? '' : base.replace(/\/$/, '');
  const relative = cleaned.replace(/^\.\//, '');
  return normalizedBase ? `${normalizedBase}/${relative}` : relative;
}

/**
 * Synchronous best-known URL for a reference.
 *
 * Called from the editor's image widgets, which cannot await. Returns an empty
 * string when nothing is known yet; `prepareAssets` fills the gap and the
 * editor re-renders.
 */
export function resolveImageUrl(ref: string, docDir?: string): string {
  if (!ref) return '';
  if (isAbsolute(ref)) return ref;

  const known = localPaths.get(ref);
  if (known) return safeConvert(known);

  // Not yet checked. Optimistically point at the local path — for local
  // documents that is the answer, and for cloud ones the widget's error
  // handler shows a placeholder until `prepareAssets` resolves it.
  const absolute = absolutePathFor(ref, docDir);
  return absolute ? safeConvert(absolute) : ref;
}

function safeConvert(absolutePath: string): string {
  try {
    return convertFileSrc(absolutePath);
  } catch {
    // No Tauri bridge (tests, browser build): same shape, correctly encoded.
    return `https://asset.localhost${encodeURI(absolutePath)}`;
  }
}

export interface PrepareOptions {
  documentId: string;
  docDir?: string;
  /**
   * Whether to ask the room for anything still missing.
   *
   * Defaults to true. There is nothing to configure for a document that is not
   * in a room — the fetch answers null immediately — so this exists for callers
   * that want resolution to stay strictly offline.
   */
  useRoom?: boolean;
}

/** The file extension a reference asks for, used to name the cached copy. */
function extensionOf(ref: string): string {
  const name = ref.split(/[?#]/)[0].split('/').pop() || '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : 'bin';
}

/**
 * Works out where each of a document's images actually lives.
 *
 * Local files win: they need no network and work offline. Anything missing
 * locally is looked up in the on-disk cache, and whatever is still missing is
 * asked of the room — which is how an image a co-author pasted a moment ago
 * appears here without waiting for a commit.
 *
 * What the room returns is written into the cache before it is used, so the
 * next resolution is local and the image survives the room going away.
 *
 * @returns true when something changed and the editor should re-render.
 */
export async function prepareAssets(
  refs: string[],
  { documentId, docDir, useRoom = true }: PrepareOptions,
): Promise<boolean> {
  let changed = false;
  const unresolved: string[] = [];

  for (const ref of refs) {
    if (isAbsolute(ref) || localPaths.has(ref)) continue;

    const absolute = absolutePathFor(ref, docDir);
    if (absolute && (await fileExists(absolute))) {
      localPaths.set(ref, absolute);
      changed = true;
      continue;
    }

    const digest = digestFromRef(ref);
    if (!digest) continue;

    const cached = await cachedAssetPath(digest);
    if (cached) {
      localPaths.set(ref, cached);
      changed = true;
      continue;
    }

    unresolved.push(ref);
  }

  if (!useRoom || unresolved.length === 0) return changed;

  // One at a time rather than in parallel: a document opened with twenty
  // unresolved images would otherwise fire twenty simultaneous requests at the
  // room the instant it loads, and they are only worth having as they render.
  for (const ref of unresolved) {
    const digest = digestFromRef(ref);
    if (!digest || missingFromRoom.has(digest)) continue;

    const bytes = await fetchAsset(documentId, digest);
    if (!bytes) {
      missingFromRoom.add(digest);
      continue;
    }

    // Something arrived, so peers are uploading — anything previously written
    // off as missing is worth asking for again.
    missingFromRoom.clear();

    const path = await cacheAsset(digest, extensionOf(ref), bytes);
    if (path) {
      localPaths.set(ref, path);
      changed = true;
    }
  }

  return changed;
}

/** Records a freshly written asset so it resolves without a round trip. */
export function noteLocalAsset(ref: string, absolutePath: string): void {
  localPaths.set(ref, absolutePath);
}

async function fileExists(path: string): Promise<boolean> {
  try {
    const { invoke } = await import('../filesystem/tauriCommands');
    return await invoke('asset_exists', { path });
  } catch {
    return false;
  }
}

/** Test seam. */
export function __resetAssetResolver(): void {
  localPaths.clear();
  missingFromRoom.clear();
  baseDir = '';
}
