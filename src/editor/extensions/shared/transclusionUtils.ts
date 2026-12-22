import { Transaction } from '@codemirror/state';
import { EditorView } from '@codemirror/view';

/**
 * What may appear after `<!-- ref:` as a block's identity.
 *
 * Wider than hex on purpose: identity is the author-supplied `ref="…"`, which
 * survives the edits a line-derived UUID does not. Documents written before
 * that change hold 32-character hex UUIDs, and those still match here, so the
 * two forms coexist and are told apart at resolve time.
 */
const MARKER_ID = '[A-Za-z0-9_.\\-]+';

/** Matches an opening `<!-- ref: id -->` or a closing `<!-- /ref -->`. */
const MARKER_RE = new RegExp(`<!--\\s*(/)?(ref|exec)\\s*(?::\\s*(${MARKER_ID})\\s*)?-->`, 'g');

export type TransclusionType = 'ref' | 'exec';

export interface MarkerRange {
  type: TransclusionType;
  /** The author's `ref=` id, or a legacy UUID. */
  id: string;
  /** Offset of the `<` opening the start marker. */
  startPos: number;
  /** Offset just past the `>` closing the end marker. */
  endPos: number;
}

export interface MarkerScan {
  ranges: MarkerRange[];
  /** Start markers with no matching close, reported rather than dropped. */
  unclosed: Array<{ type: TransclusionType; id: string; startPos: number }>;
}

/**
 * Pairs transclusion markers with a stack, so nesting and interleaving resolve
 * the way the document actually reads.
 *
 * The previous scan took the *next* end marker of any type after each start,
 * which mis-paired interleaved blocks and silently dropped the range whenever
 * the types disagreed. A stray close with no open is ignored; an open with no
 * close is reported through `unclosed` so the renderer can say so.
 */
export function scanMarkers(text: string): MarkerScan {
  const ranges: MarkerRange[] = [];
  const open: Array<{ type: TransclusionType; id: string; startPos: number }> = [];

  MARKER_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = MARKER_RE.exec(text)) !== null) {
    const isClose = match[1] === '/';
    const type = match[2] as TransclusionType;
    const id = match[3];

    if (!isClose) {
      // `<!-- ref -->` with no id cannot be resolved to anything; ignore it.
      if (!id) continue;
      open.push({ type, id, startPos: match.index });
      continue;
    }

    // Close the nearest open marker of the same type. Anything opened after it
    // never closed, so it is reported and discarded.
    const depth = findLastIndex(open, (entry) => entry.type === type);
    if (depth < 0) continue;

    const start = open[depth];
    ranges.push({
      type,
      id: start.id,
      startPos: start.startPos,
      endPos: match.index + match[0].length,
    });
    open.length = depth;
  }

  ranges.sort((a, b) => a.startPos - b.startPos);
  return { ranges, unclosed: open };
}

function findLastIndex<T>(items: T[], predicate: (item: T) => boolean): number {
  for (let i = items.length - 1; i >= 0; i--) {
    if (predicate(items[i])) return i;
  }
  return -1;
}

export function isCodeBlockObject(objectType: any) {
  return objectType === 'CodeBlock' || objectType?.type === 'CodeBlock';
}

/**
 * Builds code block fence attributes for a transcluded copy.
 *
 * `ref=` is intentionally omitted by default: the copy is wrapped in
 * `<!-- ref: ... -->` markers and must not declare itself as a reference target
 * on its fence, which would cause the workspace indexer to register a duplicate
 * block with the same reference ID.
 */
export function buildCodeBlockAttrs(typeObj: any, options: { includeRef?: boolean } = {}): string {
  let attrs = '';
  if (typeObj.session) attrs += ` session="${typeObj.session}"`;
  if (typeObj.profile) attrs += ` profile="${typeObj.profile}"`;
  if (typeObj.id) attrs += ` id="${typeObj.id}"`;
  if (options.includeRef && typeObj.ref_id) attrs += ` ref="${typeObj.ref_id}"`;
  if (typeObj.continue_of) attrs += ` chain=${typeObj.continue_of}`;
  if (typeObj.before_line != null) attrs += ` before=${typeObj.before_line}`;
  if (typeObj.after_line != null) attrs += ` after=${typeObj.after_line}`;
  return attrs;
}

/**
 * The identity written into a marker.
 *
 * The author's `ref=` is what survives editing: a UUID is derived from the
 * source block's file and line, so inserting a line above it orphans every
 * reference. Only blocks carrying `ref=` are searchable in the first place —
 * `search_objects` requires it — so this is always present for anything the
 * picker can offer, and the UUID fallback exists only for older callers.
 */
export function markerIdFor(wsObj: any): string {
  return wsObj?.object_type?.ref_id || wsObj?.ref_id || wsObj?.uuid || '';
}

/**
 * Strips `ref` / `rid` declarations from transcluded content so the inserted
 * copy never registers a duplicate reference target in the workspace index.
 */
export function stripRefAttributesFromContent(content: string): string {
  return content
    // Remove standalone `{ref="..."}` / `{rid='...'}` / `{ref=foo}` / `{ref: "foo"}` lines
    .replace(/^\s*\{\s*(?:ref|rid)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^}\s]+)\s*\}\s*$/gm, '')
    // Remove trailing `{ref=...}` attribute suffixes at the end of a line
    .replace(/\s*\{\s*(?:ref|rid)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^}\s]+)\s*\}\s*$/gm, '')
    // Remove `ref=...` / `rid=...` from opening ```mermaid fences
    .replace(/^(```mermaid\b[^\n]*?)\s+(?:ref|rid)\s*[:=]\s*(?:"[^"]*"|'[^']*'|\S+)/im, '$1')
    .trim();
}

/**
 * Builds a `<!-- ref: id --> ... <!-- /ref -->` block without outer blank-line
 * padding, suitable for in-place `Sync` replacement without accumulating extra
 * newlines on repeated syncs.
 */
export function buildRefBlock(wsObj: any): string {
  const content = wsObj.content || '';
  const id = markerIdFor(wsObj);
  if (isCodeBlockObject(wsObj.object_type)) {
    const typeObj = wsObj.object_type;
    const lang = typeObj.language || 'text';
    const attrs = buildCodeBlockAttrs(typeObj);
    return `<!-- ref: ${id} -->\n\`\`\`${lang}${attrs}\n${content}\n\`\`\`\n<!-- /ref -->`;
  }
  const sanitizedContent = stripRefAttributesFromContent(content);
  return `<!-- ref: ${id} -->\n${sanitizedContent}\n<!-- /ref -->`;
}

export function buildRefContent(wsObj: any): string {
  return `\n${buildRefBlock(wsObj)}\n`;
}

/**
 * Wraps already-rendered output in execution markers.
 *
 * The body used to be forced into a `text` fence here, which was fine while the
 * only possible output was bytes on stdout. A kernel also returns images,
 * HTML and JSON, so the caller decides how each part is written and this only
 * delimits the region.
 */
export function buildExecContent(id: string, body: string): string {
  return `\n<!-- exec: ${id} -->\n${body.trim()}\n<!-- /exec -->\n`;
}

/**
 * Replaces transclusion block(s) in place.
 *
 * When `targetStartPos` is provided, updates that specific block; otherwise
 * updates all blocks matching `(type, id)` so duplicate transclusions of the
 * same reference stay consistent when marked synced.
 */
export function replaceTransclusionBlock(
  view: EditorView,
  type: TransclusionType,
  id: string,
  newContent: string,
  targetStartPos?: number,
): boolean {
  const { ranges } = scanMarkers(view.state.doc.toString());
  const matches = ranges.filter((range) => {
    if (range.id !== id || range.type !== type) return false;
    if (targetStartPos !== undefined) {
      return range.startPos === targetStartPos || (targetStartPos >= range.startPos && targetStartPos <= range.endPos);
    }
    return true;
  });

  if (matches.length === 0) return false;

  view.dispatch({
    changes: matches.map((m) => ({ from: m.startPos, to: m.endPos, insert: newContent })),
    annotations: Transaction.userEvent.of('input'),
  });
  return true;
}

/**
 * Removes the `<!-- ref: id -->` and `<!-- /ref -->` wrapper markers around a
 * transclusion while keeping its inner markdown content as ordinary prose.
 */
export function unlinkTransclusionBlock(view: EditorView, pos: number): boolean {
  if (view.state.readOnly) return false;
  const text = view.state.doc.toString();
  const { ranges } = scanMarkers(text);
  const target = ranges.find((r) => pos >= r.startPos && pos <= r.endPos);
  if (!target) return false;

  const rawSlice = text.slice(target.startPos, target.endPos);
  const inner = rawSlice
    .replace(/^<!--\s*(?:ref|exec)\s*:\s*[A-Za-z0-9_.\-]+\s*-->\r?\n?/, '')
    .replace(/\r?\n?<!--\s*\/(?:ref|exec)\s*-->$/, '');

  view.dispatch({
    changes: { from: target.startPos, to: target.endPos, insert: inner },
    annotations: Transaction.userEvent.of('input'),
  });
  return true;
}
