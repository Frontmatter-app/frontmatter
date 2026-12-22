import { ChangeDesc, EditorState, StateField, Transaction } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';
import { DecorationSet } from '@codemirror/view';
import { collectMarkdownReferences, parseMarkdownImageToken, type MarkdownReferences } from './markdown';
import {
  isMarkdownTableRow,
  isValidMarkdownTableHeader,
  parseFenceInfo,
  stripBlockMathFence,
  stripInlineAttrs,
} from './markdownUtils';

const KNOWN_BLOCK_TAGS = new Set([
  'tabs', 'tab', 'note', 'info', 'summary',
  'warning', 'tip', 'details', 'check', 'danger',
  'important', 'caution',
]);

export interface LineSpan {
  start: number;
  end: number;
}

export interface DocMetaCache {
  fencedLines: Set<number>;
  blockTags: Array<{ tag: string; start: number; end: number }>;
  tables: Array<{ startLine: number; endLine: number; from: number; to: number; raw: string }>;
  blockImages: Array<{ startLine: number; endLine: number; from: number; to: number; alt: string; url: string }>;
  mathBlocks: Array<{ startLine: number; endLine: number; from: number; to: number; formula: string }>;
  diagrams: Array<{ startLine: number; endLine: number; from: number; to: number; diagramType: string; source: string }>;
  references: MarkdownReferences;
  /** Fingerprint of the lines `references` was derived from. */
  referenceSignature: string;
  /** Monotonic version incremented only when block list/content changes (not pure offset shifts). */
  structureVersion: number;
}

/** Shared so a document with no reference definitions keeps one stable object. */
const EMPTY_REFERENCES: MarkdownReferences = {};

/** Non-overlapping occurrences, so `$$$$` counts as two. */
function countOccurrences(text: string, needle: string) {
  let count = 0;
  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) count++;
  return count;
}

/**
 * Lines that could define a link reference — `[label]: destination "title"`,
 * indented no more than three spaces.
 */
const REFERENCE_DEFINITION = /^ {0,3}\[[^\]]+\]:/;

/**
 * Collects active line spans across ALL selection ranges (multi-cursor aware),
 * sorted and merged.
 */
export function getActiveLineSpans(state: EditorState): LineSpan[] {
  const { doc, selection } = state;
  const raw: LineSpan[] = [];
  for (const range of selection.ranges) {
    const start = doc.lineAt(range.from).number;
    const end = range.empty ? start : doc.lineAt(range.to).number;
    raw.push({ start, end });
  }
  if (raw.length <= 1) return raw;

  raw.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: LineSpan[] = [raw[0]];
  for (let i = 1; i < raw.length; i++) {
    const last = merged[merged.length - 1];
    if (raw[i].start <= last.end + 1) {
      if (raw[i].end > last.end) last.end = raw[i].end;
    } else {
      merged.push(raw[i]);
    }
  }
  return merged;
}

export function spansOverlap(
  spans: readonly LineSpan[],
  startLine: number,
  endLine: number,
  margin = 0,
): boolean {
  const lo = startLine - margin;
  const hi = endLine + margin;
  for (let i = 0; i < spans.length; i++) {
    if (spans[i].start <= hi && spans[i].end >= lo) return true;
  }
  return false;
}

export function lineSpanSetsOverlap(a: readonly LineSpan[], b: readonly LineSpan[]): boolean {
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i].end < b[j].start) i++;
    else if (b[j].end < a[i].start) j++;
    else return true;
  }
  return false;
}

export function lineSpansKey(spans: readonly LineSpan[]): string {
  let key = '';
  for (let i = 0; i < spans.length; i++) {
    if (i > 0) key += ',';
    key += `${spans[i].start}:${spans[i].end}`;
  }
  return key;
}

export function buildDocMeta(state: EditorState, previous?: DocMetaCache): DocMetaCache {
  const doc = state.doc;
  const fencedLines = new Set<number>();
  const diagrams: DocMetaCache['diagrams'] = [];
  const candidateImages: Array<{ lineNum: number; lineFrom: number; lineTo: number; lineText: string; raw: string }> = [];

  // Single syntax-tree walk for both FencedCode (including Mermaid diagrams) and
  // standalone Image nodes, instead of walking the entire AST twice.
  syntaxTree(state).iterate({
    enter(node) {
      if (node.name === 'FencedCode') {
        const startLine = doc.lineAt(node.from);
        const endLine = doc.lineAt(node.to);
        for (let line = startLine.number; line <= endLine.number; line++) fencedLines.add(line);

        const info = parseFenceInfo(startLine.text);
        if (info.language !== 'mermaid') return false;
        if (endLine.number <= startLine.number) return false;

        const sourceFrom = startLine.number + 1 <= endLine.number - 1 ? doc.line(startLine.number + 1).from : startLine.to;
        const sourceTo = startLine.number + 1 <= endLine.number - 1 ? doc.line(endLine.number - 1).to : startLine.to;
        diagrams.push({
          startLine: startLine.number,
          endLine: endLine.number,
          from: startLine.from,
          to: endLine.to,
          diagramType: info.language,
          source: doc.sliceString(sourceFrom, sourceTo).trim(),
        });
        return false;
      }

      if (node.name === 'Image') {
        const startLine = doc.lineAt(node.from);
        const endLine = doc.lineAt(node.to);
        if (startLine.number !== endLine.number) return false;
        const raw = doc.sliceString(node.from, node.to);
        if (stripInlineAttrs(startLine.text.trim()) === raw.trim()) {
          candidateImages.push({
            lineNum: startLine.number,
            lineFrom: startLine.from,
            lineTo: endLine.to,
            lineText: startLine.text,
            raw,
          });
        }
        return false;
      }
    },
  });

  const blockTags: DocMetaCache['blockTags'] = [];
  const tables: DocMetaCache['tables'] = [];
  const mathBlocks: DocMetaCache['mathBlocks'] = [];
  const stack: Array<{ tag: string; lineNum: number }> = [];
  const refParts: string[] = [];

  let i = 1;
  while (i <= doc.lines) {
    const line = doc.line(i);
    if (!fencedLines.has(i) && REFERENCE_DEFINITION.test(line.text)) {
      refParts.push(line.text);
    }

    if (fencedLines.has(i)) {
      i++;
      continue;
    }

    const text = line.text.trim();

    // The formula may not itself contain `$$`. With a plain lazy `[\s\S]*?` the
    // pattern still had to reach the end of the line, so `$$x$$ and $$y$$`
    // matched as one block whose formula was `x$$ and $$y`.
    const singleLineMath = text.match(/^\$\$\s*((?:(?!\$\$)[\s\S])*?)\s*\$\$\s*(?:\{[^}]*\}\s*)?$/);
    if (singleLineMath) {
      mathBlocks.push({
        startLine: i,
        endLine: i,
        from: line.from,
        to: line.to,
        formula: singleLineMath[1].trim(),
      });
      i++;
      continue;
    }

    // Exactly one `$$` opens a multi-line block. A line carrying several is a
    // crowded single line, not a fence, and scanning forward from it for a
    // closing delimiter would swallow the paragraphs underneath.
    if (text.startsWith('$$') && countOccurrences(text, '$$') === 1) {
      const startLine = i;
      let endLine = i;
      let next = i + 1;
      while (next <= doc.lines) {
        const nextRaw = doc.line(next).text;
        if (!fencedLines.has(next)) {
          if (REFERENCE_DEFINITION.test(nextRaw)) refParts.push(nextRaw);
          if (nextRaw.trim().startsWith('$$')) {
            endLine = next;
            break;
          }
        }
        next++;
      }

      if (endLine !== startLine) {
        const firstLineContent = stripBlockMathFence(line.text, true);
        const lastLineContent = stripBlockMathFence(doc.line(endLine).text, false);
        const middle = startLine + 1 <= endLine - 1
          ? doc.sliceString(doc.line(startLine + 1).from, doc.line(endLine - 1).to)
          : '';
        const formula = [firstLineContent, middle, lastLineContent]
          .filter(part => part.trim().length > 0)
          .join('\n')
          .trim();

        mathBlocks.push({
          startLine,
          endLine,
          from: doc.line(startLine).from,
          to: doc.line(endLine).to,
          formula,
        });
        i = endLine + 1;
        continue;
      }
    }

    if (
      i + 1 <= doc.lines &&
      !fencedLines.has(i + 1) &&
      isValidMarkdownTableHeader(line.text, doc.line(i + 1).text)
    ) {
      const startLine = i;
      let endLine = i + 1;
      let next = i + 2;
      while (next <= doc.lines && !fencedLines.has(next)) {
        const nextRaw = doc.line(next).text;
        if (!isMarkdownTableRow(nextRaw)) break;
        if (REFERENCE_DEFINITION.test(nextRaw)) refParts.push(nextRaw);
        endLine = next;
        next++;
      }

      const from = doc.line(startLine).from;
      const to = doc.line(endLine).to;
      tables.push({ startLine, endLine, from, to, raw: doc.sliceString(from, to) });
      i = endLine + 1;
      continue;
    }

    const closeMatch = text.match(/^<\/([a-zA-Z0-9_-]+)>$/);
    if (closeMatch) {
      const tag = closeMatch[1].toLowerCase();
      for (let s = stack.length - 1; s >= 0; s--) {
        if (stack[s].tag !== tag) continue;
        blockTags.push({ tag, start: stack[s].lineNum, end: i });
        stack.splice(s, 1);
        break;
      }
      i++;
      continue;
    }

    const openMatch = text.match(/^<([a-zA-Z0-9_-]+)(?:\s[^>]*)?>$/);
    if (openMatch) {
      const tag = openMatch[1].toLowerCase();
      if (KNOWN_BLOCK_TAGS.has(tag)) stack.push({ tag, lineNum: i });
    }

    i++;
  }

  // Reusing the previous object rather than an equal copy keeps widget identity
  // stable — `TableWidget.eq` compares references.
  const signature = refParts.join('\n');
  const references = previous && previous.referenceSignature === signature
    ? previous.references
    : signature === ''
      ? EMPTY_REFERENCES
      : collectMarkdownReferences(doc.toString());

  const blockImages: DocMetaCache['blockImages'] = [];
  for (const cand of candidateImages) {
    if (fencedLines.has(cand.lineNum)) continue;
    const image = parseMarkdownImage(cand.raw, references);
    if (!image) continue;
    blockImages.push({
      startLine: cand.lineNum,
      endLine: cand.lineNum,
      from: cand.lineFrom,
      to: cand.lineTo,
      alt: image.alt,
      url: image.url,
    });
  }

  const structureVersion = (previous?.structureVersion ?? 0) + 1;
  return {
    fencedLines,
    blockTags,
    tables,
    blockImages,
    mathBlocks,
    diagrams,
    references,
    referenceSignature: signature,
    structureVersion,
  };
}

function mayAffectDocMeta(text: string): boolean {
  return (
    text.includes('|') ||
    text.includes('$$') ||
    text.includes('```') ||
    text.includes('~~~') ||
    text.includes('![') ||
    text.includes('<') ||
    REFERENCE_DEFINITION.test(text)
  );
}

function lineTouchesExistingMeta(cache: DocMetaCache, lineNum: number): boolean {
  if (cache.fencedLines.has(lineNum)) return true;
  for (const t of cache.tables) {
    if (lineNum >= t.startLine - 1 && lineNum <= t.endLine + 1) return true;
  }
  for (const img of cache.blockImages) {
    if (lineNum >= img.startLine && lineNum <= img.endLine) return true;
  }
  for (const m of cache.mathBlocks) {
    if (lineNum >= m.startLine && lineNum <= m.endLine) return true;
  }
  for (const d of cache.diagrams) {
    if (lineNum >= d.startLine && lineNum <= d.endLine) return true;
  }
  for (const tag of cache.blockTags) {
    if (lineNum === tag.start || lineNum === tag.end) return true;
  }
  return false;
}

function shiftBlocks<T extends { from: number; to: number }>(items: T[], changes: ChangeDesc): T[] {
  if (items.length === 0) return items;
  let changed = false;
  const next = items.map((item) => {
    const from = changes.mapPos(item.from);
    const to = changes.mapPos(item.to);
    if (from === item.from && to === item.to) return item;
    changed = true;
    return { ...item, from, to };
  });
  return changed ? next : items;
}

/**
 * Fast path for keystrokes on plain/inline-only prose lines: when no line was
 * added or removed and neither the old nor new edited line(s) touch any block
 * construct or contain block-meta syntax, all block structures keep the exact
 * same lines and content — only `{ from, to }` offsets below the edit shift.
 */
function tryMapDocMeta(cache: DocMetaCache, tr: Transaction): DocMetaCache | null {
  const oldDoc = tr.startState.doc;
  const newDoc = tr.state.doc;
  if (oldDoc.lines !== newDoc.lines) return null;

  let canMap = true;
  tr.changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    if (!canMap) return;
    const startLineA = oldDoc.lineAt(fromA).number;
    const endLineA = oldDoc.lineAt(toA).number;
    const startLineB = newDoc.lineAt(fromB).number;
    const endLineB = newDoc.lineAt(toB).number;
    if (startLineA !== startLineB || endLineA !== endLineB) {
      canMap = false;
      return;
    }

    for (let lineNum = startLineA; lineNum <= endLineA; lineNum++) {
      if (
        lineTouchesExistingMeta(cache, lineNum) ||
        mayAffectDocMeta(oldDoc.line(lineNum).text) ||
        mayAffectDocMeta(newDoc.line(lineNum).text)
      ) {
        canMap = false;
        return;
      }
    }
  });

  if (!canMap) return null;

  return {
    ...cache,
    tables: shiftBlocks(cache.tables, tr.changes),
    blockImages: shiftBlocks(cache.blockImages, tr.changes),
    mathBlocks: shiftBlocks(cache.mathBlocks, tr.changes),
    diagrams: shiftBlocks(cache.diagrams, tr.changes),
    // Keep `structureVersion` identical so `blockDecorationsField` knows it can
    // simply `decorations.map(tr.changes)` without rebuilding widgets.
  };
}

export const docMetaField = StateField.define<DocMetaCache>({
  create: (state) => buildDocMeta(state),
  update(cache, tr) {
    if (!tr.docChanged) {
      if (syntaxTree(tr.state) !== syntaxTree(tr.startState)) {
        return buildDocMeta(tr.state, cache);
      }
      return cache;
    }
    const mapped = tryMapDocMeta(cache, tr);
    if (mapped) return mapped;
    // The previous cache lets the link-reference parse be skipped.
    return buildDocMeta(tr.state, cache);
  },
});

export class BlockedRangeIndex {
  private ranges: Array<{ from: number; to: number }> = [];

  constructor(decoSet: DecorationSet) {
    const cursor = decoSet.iter();
    while (cursor.value !== null) {
      this.ranges.push({ from: cursor.from, to: cursor.to });
      cursor.next();
    }
  }

  overlaps(from: number, to: number): boolean {
    let lo = 0;
    let hi = this.ranges.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.ranges[mid].to <= from) lo = mid + 1;
      else hi = mid;
    }
    return lo < this.ranges.length && this.ranges[lo].from < to;
  }

  contains(pos: number): boolean {
    let lo = 0;
    let hi = this.ranges.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.ranges[mid].to <= pos) lo = mid + 1;
      else hi = mid;
    }
    return lo < this.ranges.length && this.ranges[lo].from <= pos;
  }
}

export function rangesOverlap(startA: number, endA: number, startB: number, endB: number) {
  return startA <= endB && endA >= startB;
}

export function sortRanges<T extends { from: number; to: number }>(a: T, b: T) {
  return a.from - b.from || a.to - b.to;
}

export function parseMarkdownImage(raw: string, references: MarkdownReferences = {}) {
  return parseMarkdownImageToken(raw, references);
}


