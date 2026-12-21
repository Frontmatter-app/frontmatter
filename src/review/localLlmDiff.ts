import DiffMatchPatch from "diff-match-patch";
import type { LintIssue } from "./lintTypes";
import { LineIndex, maskMarkdown } from "./markdownMask";

export interface ProseChunk {
  /** UTF-16 offset in the full document where `text` starts. */
  start: number;
  text: string;
}

const DEFAULT_MAX_CHUNK_CHARS = 900;

/**
 * Splits a Markdown document into paragraph-sized chunks that fit comfortably
 * inside a small local model's context window while skipping fenced code blocks.
 */
export function chunkProseForLlm(
  source: string,
  maxChars = DEFAULT_MAX_CHUNK_CHARS,
): ProseChunk[] {
  if (!source.trim()) return [];
  const chunks: ProseChunk[] = [];
  const lines = source.split("\n");
  let offset = 0;
  let inFence = false;
  let currentStart = -1;
  let currentText = "";

  const flush = () => {
    if (currentStart >= 0 && currentText.trim()) {
      chunks.push({ start: currentStart, text: currentText });
    }
    currentStart = -1;
    currentText = "";
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const lineStart = offset;
    const isLast = i === lines.length - 1;
    offset += line.length + (isLast ? 0 : 1);

    if (/^\s*(```|~~~)/.test(line)) {
      flush();
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    if (!line.trim()) {
      flush();
      continue;
    }

    const candidate = currentStart >= 0 ? `${currentText}\n${line}` : line;
    if (currentStart >= 0 && candidate.length > maxChars) {
      flush();
      currentStart = lineStart;
      currentText = line;
    } else {
      if (currentStart < 0) currentStart = lineStart;
      currentText = candidate;
    }
  }

  flush();
  return chunks;
}

const dmp = new DiffMatchPatch();

/**
 * Turns a local model's rewritten text into exact UTF-16 `LintIssue` items.
 *
 * Every emitted issue satisfies `source.slice(issue.from, issue.to) === issue.match`
 * so highlights can never drift off the words the model actually changed.
 */
export function diffToLintIssues(
  source: string,
  rewritten: string,
  offsetBase = 0,
  fullSource?: string,
): LintIssue[] {
  if (!source || !rewritten || source === rewritten) return [];

  const doc = fullSource ?? source;
  const mask = maskMarkdown(doc);
  const lines = new LineIndex(doc);
  const diffs = dmp.diff_main(source, rewritten);
  dmp.diff_cleanupSemantic(diffs);

  const issues: LintIssue[] = [];
  let cursor = 0;

  for (let i = 0; i < diffs.length; i += 1) {
    const [op, text] = diffs[i];
    if (op === 0) {
      cursor += text.length;
      continue;
    }

    // Pair a delete immediately followed by an insert into a single replacement.
    if (op === -1 && i + 1 < diffs.length && diffs[i + 1][0] === 1) {
      const removed = text;
      const inserted = diffs[i + 1][1];
      const from = offsetBase + cursor;
      const to = from + removed.length;
      cursor += removed.length;
      i += 1;

      if (!shouldEmit(doc, mask, from, to, removed, inserted)) continue;
      issues.push(buildIssue(doc, lines, from, to, removed, inserted));
      continue;
    }

    if (op === -1) {
      const from = offsetBase + cursor;
      const to = from + text.length;
      cursor += text.length;

      if (!shouldEmit(doc, mask, from, to, text, "")) continue;
      issues.push(buildIssue(doc, lines, from, to, text, ""));
      continue;
    }

    // Pure insertion: anchor to the preceding non-whitespace word if possible so
    // the underline is visible and clickable.
    if (op === 1) {
      const insertAt = offsetBase + cursor;
      if (text.trim().length === 0) continue;
      let wordStart = insertAt;
      while (wordStart > offsetBase && /\S/.test(doc[wordStart - 1])) wordStart -= 1;
      const anchorFrom = wordStart < insertAt ? wordStart : insertAt;
      const anchorTo = insertAt < doc.length && wordStart === insertAt ? insertAt + 1 : insertAt;
      if (anchorTo <= anchorFrom) continue;
      const original = doc.slice(anchorFrom, anchorTo);
      const replacement = wordStart < insertAt ? `${original}${text}` : `${text}${original}`;
      if (!shouldEmit(doc, mask, anchorFrom, anchorTo, original, replacement)) continue;
      issues.push(buildIssue(doc, lines, anchorFrom, anchorTo, original, replacement));
    }
  }

  return issues;
}

function shouldEmit(
  doc: string,
  mask: ReturnType<typeof maskMarkdown>,
  from: number,
  to: number,
  removed: string,
  inserted: string,
): boolean {
  if (to <= from || to > doc.length) return false;
  if (doc.slice(from, to) !== removed) return false;
  if (removed.trim() === inserted.trim()) return false;
  for (let i = from; i < to; i += 1) {
    if (mask.ignored[i] === 1) return false;
  }
  return true;
}

function buildIssue(
  doc: string,
  lines: LineIndex,
  from: number,
  to: number,
  match: string,
  replacement: string,
): LintIssue {
  const message = replacement
    ? `Suggested change: "${match}" → "${replacement}"`
    : `Consider removing "${match}"`;
  return {
    id: `local-llm|${from}:${to}|${match.toLowerCase()}`,
    from,
    to,
    line: lines.lineAt(from),
    column: lines.columnAt(from),
    severity: "suggestion",
    category: "grammar",
    rule: "local-llm",
    message,
    description: "Suggested by your local grammar model.",
    match,
    replacements: [replacement],
  };
}
