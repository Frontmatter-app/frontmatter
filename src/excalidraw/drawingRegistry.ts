/**
 * Open drawings, and the rooms they live in.
 *
 * Deliberately not `DocumentRegistry`. That one owns *documents*: it runs a
 * markdown autosave loop, writes to the local database, takes periodic
 * snapshots for the version history, and evaluates the commit policy on a
 * timer. A drawing wants none of it — there is no markdown to save, no version
 * history keyed on word count, and its commit moment is a person pressing Save.
 * Reusing that machinery would mean a drawing quietly being persisted as a
 * document with an empty body.
 *
 * What a drawing *does* share is the part that matters: its path makes a room
 * coordinate like any other file's, so live co-drawing, presence and pointers
 * come from exactly the same mechanism as live co-writing, with no special case
 * anywhere in the room code.
 *
 * Reference-counted per path, so the same drawing opened twice — two windows,
 * or a modal reopened — is one document and one socket rather than two peers
 * fighting over one scene.
 */
import * as Y from 'yjs';
import { Awareness } from 'y-protocols/awareness';
import { RoomProvider } from '../collab/RoomProvider';
import { buildClaim, type RoomCoordinate } from '../collab/roomClaim';
import { requestGrant } from '../collab/roomGrant';
import { getCollabSocketUrl } from '../api/serverUrl';
import { getCurrentUser } from '../auth/session';
import {
  DRAWINGS_DIR,
  DRAWING_EXTENSION,
  drawingPath,
  parseScene,
  readSceneFromDoc,
  seedSceneIfEmpty,
  serialiseScene,
  slugFromPath,
  type DrawingScene,
} from './drawingFile';
import type { ForgePort } from '../forge/ports';
import type { FileChange } from '../forge/types';

export interface DrawingTarget {
  /** Where the drawing lives, relative to the repository root. */
  path: string;
  slug: string;
  repo: string;
  branch: string;
}

export interface DrawingHandle {
  key: string;
  doc: Y.Doc;
  awareness: Awareness;
  target: DrawingTarget;
  /** Null when the drawing is open but not in a room — offline, or no server. */
  provider: RoomProvider | null;
  /** What the branch held when this was opened. The basis for a conflict check. */
  baseCommit: string | null;
  /** True when the committed file could not be read as a drawing. */
  unreadable: boolean;
}

interface Entry {
  handle: DrawingHandle;
  refs: number;
  forge: ForgePort;
}

const open = new Map<string, Entry>();
const opening = new Map<string, Promise<DrawingHandle>>();

/** Stable across windows, because it is derived from where the file is. */
export function drawingKey(target: Pick<DrawingTarget, 'repo' | 'branch' | 'path'>): string {
  return `${target.repo}@${target.branch}:${target.path}`;
}

export interface OpenDrawingOptions {
  forge: ForgePort;
  /** Provider and host, for the room coordinate. */
  forgeKind: RoomCoordinate['provider'];
  host: string;
  repo: string;
  branch: string;
  /** Repository-relative path of the document the drawing belongs to. */
  documentPath: string;
  slug: string;
}

/**
 * Opens a drawing, seeded from the revision committed on the branch.
 *
 * Seeded from the **committed** file rather than anything local, for the reason
 * `roomSeed.ts` sets out at length: the seed has to be a constant every peer
 * computes identically, or two people opening a drawing the server has never
 * held each contribute their own copy of it and the room keeps both.
 *
 * Never throws for an absent file. A drawing that is not in the repository yet
 * is a new one, which is the ordinary way they come into existence.
 */
export async function openDrawing(options: OpenDrawingOptions): Promise<DrawingHandle> {
  const target: DrawingTarget = {
    path: drawingPath(options.documentPath, options.slug),
    slug: options.slug,
    repo: options.repo,
    branch: options.branch,
  };
  const key = drawingKey(target);

  const existing = open.get(key);
  if (existing) {
    existing.refs += 1;
    return existing.handle;
  }

  const inFlight = opening.get(key);
  if (inFlight) {
    const handle = await inFlight;
    const entry = open.get(key);
    if (entry) entry.refs += 1;
    return handle;
  }

  const work = (async (): Promise<DrawingHandle> => {
    const doc = new Y.Doc();
    const awareness = new Awareness(doc);

    let baseCommit: string | null = null;
    let unreadable = false;

    const file = await options.forge
      .getFile(options.repo, target.path, options.branch)
      .catch(() => null);

    if (file) {
      baseCommit = file.commitSha;
      const scene = parseScene(file.text);
      if (scene) {
        seedSceneIfEmpty(doc, scene);
      } else {
        // Hand-edited into invalidity, or not a drawing at all. Reported rather
        // than replaced with a blank canvas — saving over it would destroy the
        // only copy of whatever it really was.
        unreadable = true;
      }
    } else {
      baseCommit = await options.forge.getRef(options.repo, options.branch).catch(() => null);
    }

    const handle: DrawingHandle = {
      key,
      doc,
      awareness,
      target,
      provider: null,
      baseCommit,
      unreadable,
    };

    handle.provider = await attachRoom(handle, options);
    return handle;
  })();

  opening.set(key, work);
  try {
    const handle = await work;
    open.set(key, { handle, refs: 1, forge: options.forge });
    return handle;
  } finally {
    opening.delete(key);
  }
}

/**
 * Joins the drawing's room, or resolves null.
 *
 * Every reason to have no room is ordinary: no server configured, not signed
 * in, a repository the forge cannot confirm access to. The drawing is still
 * fully editable in all of them — collaboration is the addition, never the
 * precondition.
 */
async function attachRoom(
  handle: DrawingHandle,
  options: OpenDrawingOptions,
): Promise<RoomProvider | null> {
  if (!getCurrentUser() || !getCollabSocketUrl()) return null;

  const coordinate: RoomCoordinate = {
    provider: options.forgeKind,
    host: options.host,
    repo: options.repo,
    branch: options.branch,
    path: handle.target.path,
  };

  const claim = await buildClaim(options.forge, coordinate).catch(() => null);
  if (!claim) return null;

  try {
    const grant = await requestGrant(coordinate, claim);
    return new RoomProvider(grant, handle.doc, handle.awareness, {
      login: claim.login,
      renew: async () => {
        const fresh = await buildClaim(options.forge, coordinate, { refresh: true });
        return fresh ? requestGrant(coordinate, fresh) : null;
      },
    });
  } catch (error) {
    console.error('[drawing] Could not join the room for this drawing:', error);
    return null;
  }
}

/** Drops a reference. The last one closes the socket and destroys the document. */
export function releaseDrawing(key: string): void {
  const entry = open.get(key);
  if (!entry) return;

  entry.refs -= 1;
  if (entry.refs > 0) return;

  open.delete(key);
  entry.handle.provider?.destroy();
  entry.handle.awareness.destroy();
  entry.handle.doc.destroy();
}

/**
 * Commits a drawing, and whatever else belongs in the same commit.
 *
 * One commit for the `.excalidraw` source and the rendered image the markdown
 * points at, because they describe the same change: a reader who fetches one
 * without the other sees a preview that does not match the drawing it claims
 * to be of.
 */
export async function commitDrawing(options: {
  forge: ForgePort;
  handle: DrawingHandle;
  message: string;
  /** The rendered preview and any scene images, already encoded. */
  extraChanges?: FileChange[];
  coAuthors?: Array<{ name: string; email: string }>;
}): Promise<void> {
  const { forge, handle, message } = options;
  if (handle.unreadable) {
    throw new Error(
      `The committed ${handle.target.slug}${DRAWING_EXTENSION} could not be read as a drawing, so it will not be overwritten.`,
    );
  }

  const content = serialiseScene(readSceneFromDoc(handle.doc));

  const result = await forge.commit(handle.target.repo, {
    branch: handle.target.branch,
    message,
    changes: [{ path: handle.target.path, content }, ...(options.extraChanges ?? [])],
    expectedHeadSha: handle.baseCommit ?? undefined,
    coAuthors: options.coAuthors,
  });

  handle.baseCommit = result.sha;
  handle.provider?.reportFlushed();
}

/** The current scene, for rendering a preview or inspecting what will be saved. */
export function sceneOf(handle: DrawingHandle): DrawingScene {
  return readSceneFromDoc(handle.doc);
}

/**
 * Writes a drawing beside its document on disk.
 *
 * The same shape as an image: saving puts the file where it belongs in the
 * working copy, and the ordinary commit path carries it to the repository. A
 * forge round trip on every Save would make each stroke of a drawing session a
 * commit, which is precisely what `commitPolicy: explicit` exists to prevent —
 * the argument is identical to the one for images in `roomBlobs.ts`.
 *
 * Returns the absolute path written, or null when there is no working copy to
 * write into.
 */
export async function writeDrawingLocally(
  documentDir: string | undefined,
  slug: string,
  scene: DrawingScene,
): Promise<string | null> {
  if (!documentDir) return null;

  const path = `${documentDir.replace(/\/$/, '')}/${DRAWINGS_DIR}/${slug}${DRAWING_EXTENSION}`;
  try {
    const { writeTextFile, mkdir } = await import('@tauri-apps/plugin-fs');
    await mkdir(path.slice(0, path.lastIndexOf('/')), { recursive: true });
    await writeTextFile(path, serialiseScene(scene));
    return path;
  } catch (error) {
    console.warn('[drawing] Could not write the drawing beside its document:', error);
    return null;
  }
}

/**
 * Every drawing beside a document, newest name first.
 *
 * Reads the branch rather than the disk: a drawing a co-author committed an
 * hour ago should be listed here whether or not this machine has pulled.
 */
export async function listDrawings(
  forge: ForgePort,
  repo: string,
  branch: string,
  documentPath: string,
): Promise<Array<{ slug: string; path: string }>> {
  const directory = documentPath.includes('/')
    ? documentPath.slice(0, documentPath.lastIndexOf('/') + 1)
    : '';
  const prefix = `${directory}${DRAWINGS_DIR}`;

  const entries = await forge
    .listTree(repo, { branch, path: prefix, recursive: true })
    .catch(() => []);

  const drawings: Array<{ slug: string; path: string }> = [];
  for (const entry of entries) {
    if (entry.type !== 'file') continue;
    const slug = slugFromPath(entry.path);
    if (slug) drawings.push({ slug, path: entry.path });
  }
  return drawings.sort((a, b) => a.slug.localeCompare(b.slug));
}

/** Test seam. */
export function __resetDrawings(): void {
  for (const key of [...open.keys()]) {
    const entry = open.get(key);
    entry?.handle.provider?.destroy();
    entry?.handle.doc.destroy();
    open.delete(key);
  }
  opening.clear();
}
