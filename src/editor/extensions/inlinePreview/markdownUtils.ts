export function stripInlineAttrs(text: string) {
  return text.replace(/\s*\{[^}]*\}\s*$/, '').trim();
}

export function stripBlockMathFence(text: string, opening: boolean) {
  const trimmed = text.trim();
  if (opening) return stripInlineAttrs(trimmed.replace(/^\$\$\s*/, ''));
  return trimmed.replace(/\s*\$\$\s*(?:\{[^}]*\}\s*)?$/, '').trim();
}

export function parseFenceInfo(text: string) {
  const match = text.trim().match(/^```\s*([^\s`]*)/);
  return { language: (match?.[1] ?? '').trim().toLowerCase() };
}

/** Cells of dashes, optionally colon-aligned, with at least one pipe. */
const SEPARATOR = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

export function isMarkdownTableSeparator(text: string) {
  const trimmed = text.trim();
  // The pipe requirement is what keeps a `---` thematic break from reading as a
  // one-column separator.
  return trimmed.includes('|') && SEPARATOR.test(trimmed);
}

/** Block structures end a table, per GFM, even when they contain a pipe. */
const BLOCK_START = /^(?:#{1,6}\s|>|```|~~~|(?:[-*_]\s*){3,}$)/;

/**
 * Whether a line reads as a row of table cells.
 *
 * Two rules beyond "has a pipe", both of which decide where a table *ends* —
 * this is called in a loop that extends a table downward until it returns
 * false, so anything too permissive swallows the prose underneath:
 *
 *  - A pipe inside inline code is not a cell delimiter. GFM would split on it,
 *    but `Run \`git log | head\` to see.` following a table is prose every time,
 *    and it was being absorbed into the rendered widget.
 *  - A line that opens another block structure is not a row.
 */
export function isMarkdownTableRow(text: string) {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (/^(?: {4}|\t)/.test(text)) return false;
  if (BLOCK_START.test(trimmed)) return false;
  return stripInlineCode(trimmed).includes('|');
}

function stripInlineCode(text: string) {
  return text.replace(/`[^`]*`/g, '');
}

export interface TableCellSpan {
  /** Start offset of the raw cell slice (between pipes). */
  rawFrom: number;
  /** End offset of the raw cell slice (between pipes). */
  rawTo: number;
  /** Start offset of trimmed cell text (or comfortable caret spot if empty). */
  trimFrom: number;
  /** End offset of trimmed cell text (equals `trimFrom` if empty). */
  trimTo: number;
}

/**
 * Splits a markdown table row into cell offset spans matching `markdown-it`'s
 * GFM table cell rules (`escapedSplit` + outer empty pipe trimming).
 */
export function parseMarkdownTableRowCells(lineText: string, lineFrom = 0): TableCellSpan[] {
  let start = 0;
  let end = lineText.length;
  while (start < end && /\s/.test(lineText[start])) start++;
  while (end > start && /\s/.test(lineText[end - 1])) end--;
  if (start >= end) return [];

  const rawSegments: Array<{ from: number; to: number }> = [];
  let segStart = start;
  let escaped = false;

  for (let i = start; i < end; i++) {
    const ch = lineText[i];
    if (ch === '|' && !escaped) {
      rawSegments.push({ from: segStart, to: i });
      segStart = i + 1;
    }
    escaped = ch === '\\';
  }
  rawSegments.push({ from: segStart, to: end });

  if (rawSegments.length > 0 && rawSegments[0].from === rawSegments[0].to) {
    rawSegments.shift();
  }
  if (
    rawSegments.length > 0 &&
    rawSegments[rawSegments.length - 1].from === rawSegments[rawSegments.length - 1].to
  ) {
    rawSegments.pop();
  }

  return rawSegments.map(({ from, to }) => {
    let tFrom = from;
    let tTo = to;
    while (tFrom < tTo && /\s/.test(lineText[tFrom])) tFrom++;
    while (tTo > tFrom && /\s/.test(lineText[tTo - 1])) tTo--;

    if (tFrom === tTo) {
      // For an empty cell like `|   |`, sit one space after the pipe rather
      // than glued against it.
      const padSpot = from < to && lineText[from] === ' ' ? from + 1 : from;
      return {
        rawFrom: lineFrom + from,
        rawTo: lineFrom + to,
        trimFrom: lineFrom + padSpot,
        trimTo: lineFrom + padSpot,
      };
    }

    return {
      rawFrom: lineFrom + from,
      rawTo: lineFrom + to,
      trimFrom: lineFrom + tFrom,
      trimTo: lineFrom + tTo,
    };
  });
}

/**
 * Checks whether a header + separator line pair forms a GFM table that
 * `markdown-it` will render into a `<table>`. In particular, header column
 * count must match separator column count so incomplete tables never collapse
 * into an empty widget.
 */
export function isValidMarkdownTableHeader(headerText: string, separatorText: string): boolean {
  if (/^(?: {4}|\t)/.test(headerText) || /^(?: {4}|\t)/.test(separatorText)) return false;
  if (!isMarkdownTableRow(headerText) || !isMarkdownTableSeparator(separatorText)) return false;

  const headerCells = parseMarkdownTableRowCells(headerText);
  const sepCells = parseMarkdownTableRowCells(separatorText);
  if (headerCells.length === 0 || headerCells.length !== sepCells.length) return false;

  return sepCells.every((cell) => {
    const slice = separatorText.slice(cell.trimFrom, cell.trimTo);
    return slice.length > 0 && /^:?-+:?$/.test(slice);
  });
}

function skipBalancedParens(text: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    if (text[i] === '\\') {
      i++;
      continue;
    }
    if (text[i] === '(') depth++;
    else if (text[i] === ')') {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return text.length;
}

function skipBalancedBrackets(text: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    if (text[i] === '\\') {
      i++;
      continue;
    }
    if (text[i] === '[') depth++;
    else if (text[i] === ']') {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return text.length;
}

const INLINE_FORMATTING_CHARS = new Set(['*', '_', '~', '`', '[']);

/**
 * Maps a character offset in rendered cell `textContent` back to the
 * corresponding offset in the trimmed markdown source of that cell.
 */
export function mapRenderedOffsetToMarkdown(
  raw: string,
  rendered: string,
  renderedOffset: number,
): number {
  if (renderedOffset <= 0) return 0;
  if (renderedOffset >= rendered.length) return raw.length;
  if (raw === rendered) return renderedOffset;

  let i = 0;
  let j = 0;

  while (i < raw.length && j < renderedOffset) {
    // Inline image `![alt](url)` renders as `<img>` with empty `textContent`.
    if (raw[i] === '!' && raw[i + 1] === '[') {
      const afterAlt = skipBalancedBrackets(raw, i + 1);
      if (raw[afterAlt] === '(') {
        i = skipBalancedParens(raw, afterAlt);
        continue;
      }
      if (raw[afterAlt] === '[') {
        i = skipBalancedBrackets(raw, afterAlt);
        continue;
      }
    }

    // Closing link bracket followed by `(url)` or `[ref]`.
    if (raw[i] === ']') {
      if (raw[i + 1] === '(') {
        i = skipBalancedParens(raw, i + 1);
        continue;
      }
      if (raw[i + 1] === '[') {
        i = skipBalancedBrackets(raw, i + 1);
        continue;
      }
      i++;
      continue;
    }

    // Escaped markdown punctuation (`\|`, `\*`, etc.) renders as the second char.
    if (raw[i] === '\\' && i + 1 < raw.length) {
      i++;
      if (raw[i] === rendered[j]) {
        i++;
        j++;
        continue;
      }
    }

    if (raw[i] === rendered[j]) {
      i++;
      j++;
      continue;
    }

    if (INLINE_FORMATTING_CHARS.has(raw[i])) {
      i++;
      continue;
    }

    if (raw[i] === '&') {
      const semi = raw.indexOf(';', i + 1);
      if (semi !== -1 && semi - i <= 10) {
        i = semi + 1;
        j++;
        continue;
      }
    }

    i++;
    j++;
  }

  // Step past any trailing closing/opening inline formatting markers before the
  // next visible character so landing before `Docs` in `[Docs](url)` lands on `D`.
  while (i < raw.length) {
    if (raw[i] === ']') {
      if (raw[i + 1] === '(') {
        i = skipBalancedParens(raw, i + 1);
        continue;
      }
      if (raw[i + 1] === '[') {
        i = skipBalancedBrackets(raw, i + 1);
        continue;
      }
    }
    if (INLINE_FORMATTING_CHARS.has(raw[i])) {
      i++;
      continue;
    }
    break;
  }

  return Math.min(i, raw.length);
}
