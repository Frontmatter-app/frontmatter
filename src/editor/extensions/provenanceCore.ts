import type { ChangeSet } from '@codemirror/state';

/**
 * A half-open character range `[from, to)` originating from an external paste.
 */
export interface ProvenanceSpan {
  from: number;
  to: number;
}

/**
 * Sorts, clamps (when `maxLen` is given), drops empty/invalid ranges, and
 * merges overlapping or adjacent spans into canonical order.
 */
export function normalizeSpans(spans: ProvenanceSpan[], maxLen?: number): ProvenanceSpan[] {
  const valid: ProvenanceSpan[] = [];
  for (const span of spans) {
    let from = Math.floor(span.from);
    let to = Math.floor(span.to);
    if (!Number.isFinite(from) || !Number.isFinite(to)) continue;
    if (from < 0) from = 0;
    if (maxLen !== undefined) {
      if (from >= maxLen) continue;
      if (to > maxLen) to = maxLen;
    }
    if (to <= from) continue;
    valid.push({ from, to });
  }

  if (valid.length <= 1) return valid;

  valid.sort((a, b) => a.from - b.from || a.to - b.to);

  const merged: ProvenanceSpan[] = [valid[0]];
  for (let i = 1; i < valid.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = valid[i];
    if (curr.from <= prev.to) {
      if (curr.to > prev.to) prev.to = curr.to;
    } else {
      merged.push(curr);
    }
  }
  return merged;
}

/**
 * Maps existing provenance spans through a CodeMirror `ChangeSet`.
 *
 * - Unchanged characters keep their provenance and shift to their new positions.
 * - Deleted or replaced characters lose their provenance.
 * - Newly inserted characters are NOT added here, so edits inside or beside
 *   pasted text naturally turn into the default text color.
 */
export function mapSpansThroughChanges(
  spans: ProvenanceSpan[],
  changes: ChangeSet,
): ProvenanceSpan[] {
  if (spans.length === 0 || changes.empty) return spans;

  const result: ProvenanceSpan[] = [];
  let idx = 0;
  let cursor = spans[0].from;
  let offset = 0;

  const advanceSpan = () => {
    idx++;
    if (idx < spans.length) cursor = spans[idx].from;
  };

  changes.iterChanges((fromA, toA, _fromB, toB) => {
    // Emit unchanged portions strictly before this change hunk.
    while (idx < spans.length && cursor < fromA) {
      const span = spans[idx];
      const keepEnd = Math.min(span.to, fromA);
      if (keepEnd > cursor) {
        result.push({ from: cursor + offset, to: keepEnd + offset });
      }
      if (span.to <= fromA) {
        advanceSpan();
      } else {
        cursor = fromA;
        break;
      }
    }

    // Drop any portion covered by [fromA, toA).
    while (idx < spans.length && cursor < toA) {
      const span = spans[idx];
      if (span.to <= toA) {
        advanceSpan();
      } else {
        cursor = toA;
        break;
      }
    }

    offset = toB - toA;
  });

  // Emit everything remaining after the last change hunk.
  while (idx < spans.length) {
    const span = spans[idx];
    if (span.to > cursor) {
      result.push({ from: cursor + offset, to: span.to + offset });
    }
    advanceSpan();
  }

  return normalizeSpans(result);
}

/**
 * Adds newly pasted spans to the existing set and re-normalizes.
 */
export function addSpans(
  existing: ProvenanceSpan[],
  added: ProvenanceSpan[],
  maxLen?: number,
): ProvenanceSpan[] {
  if (added.length === 0) return existing;
  return normalizeSpans([...existing, ...added], maxLen);
}

/**
 * Extracts provenance spans intersecting `[rangeFrom, rangeTo)` shifted so
 * `rangeFrom` becomes `0`. Used to preserve per-character provenance when
 * copying or cutting text within Frontmatter.
 */
export function extractRelativeSpans(
  spans: ProvenanceSpan[],
  rangeFrom: number,
  rangeTo: number,
): ProvenanceSpan[] {
  if (spans.length === 0 || rangeTo <= rangeFrom) return [];
  const relative: ProvenanceSpan[] = [];
  for (const span of spans) {
    if (span.to <= rangeFrom) continue;
    if (span.from >= rangeTo) break;
    const from = Math.max(span.from, rangeFrom) - rangeFrom;
    const to = Math.min(span.to, rangeTo) - rangeFrom;
    if (to > from) relative.push({ from, to });
  }
  return relative;
}

/**
 * Encodes spans as a compact flat JSON array `[from0, to0, from1, to1, ...]`.
 */
export function encodeSpans(spans: ProvenanceSpan[]): string {
  const flat: number[] = [];
  for (const s of spans) {
    flat.push(s.from, s.to);
  }
  return JSON.stringify(flat);
}

/**
 * Decodes spans written by `encodeSpans`. Returns `[]` on invalid input.
 */
export function decodeSpans(raw: unknown, maxLen?: number): ProvenanceSpan[] {
  if (typeof raw !== 'string' || raw.length === 0) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const spans: ProvenanceSpan[] = [];
    for (let i = 0; i + 1 < parsed.length; i += 2) {
      const from = parsed[i];
      const to = parsed[i + 1];
      if (typeof from === 'number' && typeof to === 'number') {
        spans.push({ from, to });
      }
    }
    return normalizeSpans(spans, maxLen);
  } catch {
    return [];
  }
}
