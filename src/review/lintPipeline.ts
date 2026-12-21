/**
 * The single place a document turns into review items.
 */

import { compareIssues, type LintIgnoreState, type LintIssue } from "./lintTypes";
import { maskMarkdown, LineIndex } from "./markdownMask";
import { grammarLintsToIssues, type GrammarScan } from "./grammarIssues";

export interface LintAnalysis {
  /** Everything found, before the writer's ignore choices are applied. */
  all: LintIssue[];
  /** What the UI shows. */
  issues: LintIssue[];
}

export const EMPTY_ANALYSIS: LintAnalysis = { all: [], issues: [] };

/**
 * Removes duplicate highlights on the same range.
 */
function dedupe(issues: LintIssue[]): LintIssue[] {
  const sorted = [...issues].sort(compareIssues);
  const kept: LintIssue[] = [];
  const seenRanges = new Set<string>();

  for (const issue of sorted) {
    const rangeKey = `${issue.from}:${issue.to}:${issue.category}`;
    if (seenRanges.has(rangeKey)) continue;

    if (issue.category === "grammar") {
      const swallowed = kept.some(
        (other) =>
          other.category === "grammar" &&
          other.from <= issue.from &&
          other.to >= issue.to &&
          other.message === issue.message,
      );
      if (swallowed) continue;
    }

    seenRanges.add(rangeKey);
    kept.push(issue);
  }

  return kept;
}

export function filterIgnored(issues: LintIssue[], ignore: LintIgnoreState): LintIssue[] {
  const ignoredRules = new Set(ignore.ignoredRules);
  const ignoredIds = new Set(ignore.ignoredItemIds);
  const resolvedIds = new Set(ignore.resolvedItemIds);
  if (!ignoredRules.size && !ignoredIds.size && !resolvedIds.size) return issues;

  return issues.filter(
    (issue) =>
      !ignoredRules.has(issue.rule) &&
      !ignoredIds.has(issue.id) &&
      !resolvedIds.has(issue.id),
  );
}

export interface AnalyzeOptions {
  /** Native spell check owns spelling, so Harper's spelling lints stay hidden. */
  hideSpelling?: boolean;
  includeGrammar?: boolean;
}

interface MemoEntry {
  source: string;
  grammar: unknown;
  ignore: LintIgnoreState;
  options: AnalyzeOptions;
  result: LintAnalysis;
}

function sameOptions(a: AnalyzeOptions, b: AnalyzeOptions): boolean {
  return (
    Boolean(a.hideSpelling) === Boolean(b.hideSpelling) &&
    (a.includeGrammar !== false) === (b.includeGrammar !== false)
  );
}

let memo: MemoEntry | null = null;

function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function sameIgnore(a: LintIgnoreState, b: LintIgnoreState): boolean {
  return (
    a === b ||
    (sameList(a.ignoredRules, b.ignoredRules) &&
      sameList(a.ignoredItemIds, b.ignoredItemIds) &&
      sameList(a.resolvedItemIds, b.resolvedItemIds))
  );
}

export function analyzeDocument(
  source: string,
  grammar: GrammarScan | null | undefined,
  ignore: LintIgnoreState,
  options: AnalyzeOptions = {},
): LintAnalysis {
  if (
    memo &&
    memo.source === source &&
    memo.grammar === grammar &&
    sameIgnore(memo.ignore, ignore) &&
    sameOptions(memo.options, options)
  ) {
    return memo.result;
  }

  if (!source) {
    const result = EMPTY_ANALYSIS;
    memo = { source, grammar, ignore, options, result };
    return result;
  }

  const mask = maskMarkdown(source);
  const lines = new LineIndex(source);
  const includeGrammar = options.includeGrammar !== false;
  const harperIssues = includeGrammar
    ? grammarLintsToIssues(source, grammar, { mask, lines }).filter(
        (issue) => !(options.hideSpelling && (issue.rule === "spelling" || issue.rule === "typo")),
      )
    : [];

  const all = dedupe(harperIssues);
  const issues = filterIgnored(all, ignore);

  const result: LintAnalysis = { all, issues };
  memo = { source, grammar, ignore, options, result };
  return result;
}

/** Test seam. Nothing in the app needs to clear the memo. */
export function resetLintMemo(): void {
  memo = null;
}

/**
 * Locates the issue under a document offset.
 */
export function issueAt(issues: LintIssue[], pos: number): LintIssue | null {
  if (issues.length === 0) return null;

  let low = 0;
  let high = issues.length - 1;
  let candidate = issues.length;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (issues[mid].from >= pos) {
      candidate = mid;
      high = mid - 1;
    } else {
      low = mid + 1;
    }
  }

  let best: LintIssue | null = null;
  const consider = (issue: LintIssue) => {
    if (issue.from > pos || pos > issue.to) return;
    if (!best || issue.to - issue.from < best.to - best.from) best = issue;
  };

  for (let i = candidate - 1; i >= 0 && pos - issues[i].from <= LONGEST_RANGE; i -= 1) {
    consider(issues[i]);
  }
  for (let i = candidate; i < issues.length && issues[i].from <= pos; i += 1) {
    consider(issues[i]);
  }

  return best;
}

const LONGEST_RANGE = 4000;
