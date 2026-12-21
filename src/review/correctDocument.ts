/**
 * A formatting pass over text that is already written.
 *
 * Typing autocorrect only sees the word under the caret. This walks the prose
 * once to apply capitalization, stray double-space cleanup, and optional
 * locale-aware smart punctuation. Spelling is left to the system dictionary.
 */

import { doubleQuotePair, isEnglishLanguage, startsSentence } from "../editor/extensions/autoCorrect";
import { maskMarkdown } from "./markdownMask";

export interface CorrectionPassResult {
  text: string;
  count: number;
}

export interface CorrectionEdit {
  from: number;
  to: number;
  insert: string;
  original: string;
  rule: string;
}

export interface CorrectionPassOptions {
  corrections?: boolean;
  smartPunctuation?: boolean;
  ignoredWords?: ReadonlySet<string>;
  language?: string;
}

const WORD = /[\p{L}'’]+/gu;
const LOWER_WORD = /^\p{Ll}+$/u;
const DOUBLE_SPACE = /([.!?])  +/g;
const ELLIPSIS = /(?<!\.)\.{3}(?!\.)/g;
const DOUBLE_HYPHEN = /(?<![\n\-|:])--(?![\-|])/g;
const STRAIGHT_QUOTE = /["']/g;

function isMasked(mask: ReturnType<typeof maskMarkdown>, from: number, to: number): boolean {
  for (let i = from; i < to; i += 1) {
    if (mask.ignored[i] === 1) return true;
  }
  return false;
}

export function correctionEdits(
  source: string,
  options: CorrectionPassOptions = { corrections: true },
): CorrectionEdit[] {
  const doCorrections = options.corrections ?? true;
  const doSmartPunct = options.smartPunctuation ?? false;
  if ((!doCorrections && !doSmartPunct) || !source) return [];

  const mask = maskMarkdown(source);
  const edits: CorrectionEdit[] = [];

  if (doCorrections) {
    WORD.lastIndex = 0;
    let match = WORD.exec(source);
    while (match) {
      const from = match.index;
      const to = from + match[0].length;
      if (!isMasked(mask, from, to)) {
        const word = match[0];
        const ignored = options.ignoredWords;
        if (!ignored || (!ignored.has(word) && !ignored.has(word.toLowerCase()))) {
          const result = correctWord(source, from, word, options.language);
          if (result) {
            edits.push({ from, to, insert: result.insert, original: word, rule: result.rule });
          }
        }
      }
      match = WORD.exec(source);
    }

    DOUBLE_SPACE.lastIndex = 0;
    let spaceMatch = DOUBLE_SPACE.exec(source);
    while (spaceMatch) {
      const from = spaceMatch.index + 1;
      const to = spaceMatch.index + spaceMatch[0].length;
      if (!isMasked(mask, from, to)) {
        edits.push({ from, to, insert: " ", original: source.slice(from, to), rule: "double-space" });
      }
      spaceMatch = DOUBLE_SPACE.exec(source);
    }
  }

  if (doSmartPunct) {
    ELLIPSIS.lastIndex = 0;
    let ellipsisMatch = ELLIPSIS.exec(source);
    while (ellipsisMatch) {
      const from = ellipsisMatch.index;
      const to = from + 3;
      if (!isMasked(mask, from, to)) {
        edits.push({ from, to, insert: "…", original: "...", rule: "ellipsis" });
      }
      ellipsisMatch = ELLIPSIS.exec(source);
    }

    DOUBLE_HYPHEN.lastIndex = 0;
    let dashMatch = DOUBLE_HYPHEN.exec(source);
    while (dashMatch) {
      const from = dashMatch.index;
      const to = from + 2;
      if (!isMasked(mask, from, to)) {
        const before = from > 0 ? source[from - 1] : undefined;
        const enDash = before !== undefined && /\d/.test(before);
        edits.push({ from, to, insert: enDash ? "–" : "—", original: "--", rule: enDash ? "en-dash" : "em-dash" });
      }
      dashMatch = DOUBLE_HYPHEN.exec(source);
    }

    const [openQuote, closeQuote] = doubleQuotePair(options.language);
    STRAIGHT_QUOTE.lastIndex = 0;
    let quoteMatch = STRAIGHT_QUOTE.exec(source);
    while (quoteMatch) {
      const from = quoteMatch.index;
      const to = from + 1;
      if (!isMasked(mask, from, to)) {
        const ch = quoteMatch[0];
        const before = from > 0 ? source[from - 1] : undefined;
        const next = to < source.length ? source[to] : "";
        if (ch === '"') {
          const opening = before === undefined || /[\s(\[{—–-]/.test(before);
          edits.push({ from, to, insert: opening ? openQuote : closeQuote, original: ch, rule: "double-quote" });
        } else {
          const leadingApostrophe = /\d/.test(next);
          const opening = !leadingApostrophe && (before === undefined || /[\s(\[{—–]/.test(before));
          edits.push({ from, to, insert: opening ? "‘" : "’", original: ch, rule: "single-quote" });
        }
      }
      quoteMatch = STRAIGHT_QUOTE.exec(source);
    }
  }

  // Sort by position and drop any overlapping edits so CodeMirror receives a clean ChangeSet.
  edits.sort((a, b) => a.from - b.from || a.to - b.to);
  const nonOverlapping: CorrectionEdit[] = [];
  let lastEnd = -1;
  for (const edit of edits) {
    if (edit.from < lastEnd) continue;
    nonOverlapping.push(edit);
    lastEnd = edit.to;
  }

  return nonOverlapping;
}

export function correctDocument(
  source: string,
  options: CorrectionPassOptions = { corrections: true },
): CorrectionPassResult {
  const edits = correctionEdits(source, options);
  if (edits.length === 0) return { text: source, count: 0 };

  let text = source;
  for (let i = edits.length - 1; i >= 0; i -= 1) {
    const edit = edits[i];
    text = text.slice(0, edit.from) + edit.insert + text.slice(edit.to);
  }
  return { text, count: edits.length };
}

function correctWord(
  source: string,
  start: number,
  word: string,
  language?: string,
): { insert: string; rule: string } | null {
  if (word === "i" && isEnglishLanguage(language)) return { insert: "I", rule: "pronoun-i" };

  if (LOWER_WORD.test(word) && startsSentence(source, start)) {
    const upper = word.charAt(0).toUpperCase() + word.slice(1);
    if (upper !== word) return { insert: upper, rule: "capitalize" };
  }

  return null;
}
