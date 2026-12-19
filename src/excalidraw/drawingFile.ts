/**
 * A drawing is a file.
 *
 * Scenes used to live in three `Y.Map`s hanging off whichever document happened
 * to be open, which made a drawing a property of a document rather than a thing
 * in its own right. One document could hold exactly one scene, it had no name,
 * it could not be listed or reopened deliberately, and it existed nowhere a
 * `git clone` could find it.
 *
 * Giving it a path — `.assets/drawings/<slug>.excalidraw` — fixes all of that at
 * once, and almost entirely by subtraction:
 *
 *  - Its **room** becomes `(repo, branch, .assets/drawings/<slug>.excalidraw)`.
 *    The same coordinate scheme as every other file, with no special case
 *    anywhere in the room machinery.
 *  - It is **seeded** from the committed JSON, deterministically, exactly as a
 *    markdown file is seeded from its committed text.
 *  - Several named drawings per document fall out for free, because nothing
 *    ties a scene to a document any more.
 *  - A pull request on a drawing becomes a **JSON diff** instead of an opaque
 *    changed binary.
 *
 * The on-disk shape is Excalidraw's own `.excalidraw` format rather than
 * something of ours, so these files open in excalidraw.com and in the editor
 * plugins people already use. The rendered `.webp` the markdown points at is
 * still committed beside it: the markdown must render for readers who have no
 * Excalidraw at all.
 */
import * as Y from 'yjs';

export const DRAWINGS_DIR = '.assets/drawings';
export const DRAWING_EXTENSION = '.excalidraw';

/** The Yjs fields a live scene occupies. Shared with `excalidrawYjsSync`. */
export const ELEMENTS_KEY = 'excalidraw-elements';
export const FILES_KEY = 'excalidraw-files';
export const APPSTATE_KEY = 'excalidraw';

/** Marks a transaction that applied a committed scene, so listeners can ignore it. */
export const DRAWING_SEED_ORIGIN = 'drawing-seed';

/** Excalidraw's format markers, written so its own tools accept the file. */
const FILE_TYPE = 'excalidraw';
const FILE_VERSION = 2;
const SOURCE = 'https://frontmatter.app';

export interface DrawingScene {
  elements: any[];
  appState: Record<string, unknown>;
  /** Asset *references*, not bytes — same content-addressed scheme as images. */
  files: Record<string, unknown>;
}

export const EMPTY_SCENE: DrawingScene = { elements: [], appState: {}, files: {} };

/**
 * A filename-safe name for a drawing.
 *
 * Collapses to `drawing` rather than to an empty string: a path ending in
 * `/.excalidraw` is a hidden file on every Unix filesystem, which is a
 * confusing thing to hand somebody who typed a name made entirely of emoji.
 */
export function drawingSlug(name: string): string {
  const slug = name
    .normalize('NFKD')
    // Combining marks left behind by the decomposition above, so "Café" gives
    // "cafe" rather than "caf".
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug || 'drawing';
}

/**
 * Where a drawing lives, relative to the repository root.
 *
 * Beside the document that references it, like its images — so moving a folder
 * of notes moves their drawings with them, and two documents in different
 * folders can each have a `sketch` without collliding.
 */
export function drawingPath(documentPath: string, slug: string): string {
  const normalized = documentPath.replace(/\\/g, '/');
  const directory = normalized.includes('/')
    ? normalized.slice(0, normalized.lastIndexOf('/') + 1)
    : '';
  return `${directory}${DRAWINGS_DIR}/${slug}${DRAWING_EXTENSION}`;
}

/** The slug back out of a path, or null if it is not a drawing. */
export function slugFromPath(path: string): string | null {
  const name = path.split('/').pop() ?? '';
  if (!name.endsWith(DRAWING_EXTENSION)) return null;
  return name.slice(0, -DRAWING_EXTENSION.length) || null;
}

export function isDrawingPath(path: string): boolean {
  return path.includes(`${DRAWINGS_DIR}/`) && path.endsWith(DRAWING_EXTENSION);
}

/**
 * Serialises a scene to the text that gets committed.
 *
 * **Stable**, which is what makes the file worth having in git. Keys are
 * emitted in sorted order at every level, so a scene that has not changed
 * produces a byte-identical file and does not appear in a diff. Left to
 * `JSON.stringify`'s natural key order, an element rewritten by Excalidraw with
 * its properties in a different sequence would show as a change to every line
 * of it.
 *
 * Element *array* order is preserved, not sorted: it is the z-order.
 */
export function serialiseScene(scene: DrawingScene): string {
  return `${stableStringify({
    type: FILE_TYPE,
    version: FILE_VERSION,
    source: SOURCE,
    elements: scene.elements,
    appState: scene.appState,
    files: scene.files,
  })}\n`;
}

/**
 * Reads a committed drawing.
 *
 * Returns null for anything that is not one. A drawing whose file has been
 * hand-edited into invalidity must not take the editor down with it, and must
 * not be silently replaced by an empty canvas either — null lets the caller say
 * so.
 */
export function parseScene(json: string): DrawingScene | null {
  if (!json.trim()) return EMPTY_SCENE;

  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;

  const raw = parsed as Record<string, unknown>;
  if (!Array.isArray(raw.elements)) return null;

  return {
    elements: raw.elements.filter((element) => element && typeof element === 'object'),
    appState: isRecord(raw.appState) ? raw.appState : {},
    files: isRecord(raw.files) ? raw.files : {},
  };
}

/** The live scene, as it currently stands in a document. */
export function readSceneFromDoc(doc: Y.Doc): DrawingScene {
  const elements: any[] = [];
  doc.getMap<any>(ELEMENTS_KEY).forEach((value) => {
    if (value) elements.push(value);
  });

  // Sorted by Excalidraw's fractional index, because a `Y.Map` has no order of
  // its own and the committed file has to describe one. Without this the
  // z-order of a saved drawing depends on the order peers happened to insert.
  elements.sort(compareByIndex);

  const files: Record<string, unknown> = {};
  doc.getMap<any>(FILES_KEY).forEach((value, id) => {
    if (value) files[id] = value;
  });

  const appState: Record<string, unknown> = {};
  doc.getMap<any>(APPSTATE_KEY).forEach((value, key) => {
    appState[key] = value;
  });

  return { elements, appState, files };
}

/**
 * Fills an empty drawing document from its committed file.
 *
 * The same problem, and the same fix, as `roomSeed.ts`: two people opening a
 * drawing whose room the server has never held would each push their own copy,
 * and a CRDT keyed by `(clientID, clock)` keeps both. A fixed client id and a
 * fixed insertion order make the update a constant instead of a race, so
 * applying it twice is a no-op.
 *
 * Returns whether it seeded. A document that already has elements is left
 * alone — somebody is already editing it.
 */
export function seedSceneIfEmpty(doc: Y.Doc, scene: DrawingScene): boolean {
  if (scene.elements.length === 0 && Object.keys(scene.files).length === 0) return false;
  if (doc.getMap(ELEMENTS_KEY).size > 0) return false;

  Y.applyUpdate(doc, deterministicSceneSeed(scene), DRAWING_SEED_ORIGIN);
  return true;
}

/**
 * The update that seeds a scene, byte-identical on every machine.
 *
 * Entries go in sorted-key order under client id 0. Insertion order is part of
 * what a `Y.Map` update encodes, so seeding in whatever order a JSON object
 * happened to enumerate would produce different bytes per machine and put the
 * determinism back where it started.
 */
export function deterministicSceneSeed(scene: DrawingScene): Uint8Array {
  const seed = new Y.Doc();
  seed.clientID = 0;

  const elements = seed.getMap<any>(ELEMENTS_KEY);
  const files = seed.getMap<any>(FILES_KEY);
  const appState = seed.getMap<any>(APPSTATE_KEY);

  seed.transact(() => {
    for (const element of [...scene.elements].sort(compareById)) {
      if (element?.id) elements.set(String(element.id), element);
    }
    for (const id of Object.keys(scene.files).sort()) {
      files.set(id, scene.files[id]);
    }
    for (const key of Object.keys(scene.appState).sort()) {
      appState.set(key, scene.appState[key]);
    }
  });

  const update = Y.encodeStateAsUpdate(seed);
  seed.destroy();
  return update;
}

function compareById(a: any, b: any): number {
  return String(a?.id ?? '').localeCompare(String(b?.id ?? ''));
}

/**
 * Excalidraw orders elements by a fractional `index` string, falling back to id
 * so the result is total even for elements that have not been assigned one.
 */
function compareByIndex(a: any, b: any): number {
  const left = typeof a?.index === 'string' ? a.index : '';
  const right = typeof b?.index === 'string' ? b.index : '';
  if (left !== right) return left < right ? -1 : 1;
  return compareById(a, b);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** `JSON.stringify` with every object's keys in sorted order, at every depth. */
function stableStringify(value: unknown, indent = 2): string {
  return JSON.stringify(value, sortedReplacer, indent);
}

function sortedReplacer(_key: string, value: unknown): unknown {
  if (!isRecord(value)) return value;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) sorted[key] = value[key];
  return sorted;
}
