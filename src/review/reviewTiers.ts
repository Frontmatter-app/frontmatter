/**
 * Which issues a writer sees, and in what shape.
 *
 * Everything the checkers produce used to land in one pile with equal weight,
 * so a misspelling and a passive-voice hint competed for the same attention.
 * Issues are now sorted into three tiers, only the first of which is on by
 * default, and every list the writer sees is curated here: suppressed rules and
 * dictionary words are removed, and overlapping word-level issues collapse to
 * the single most important one.
 */

import type { LintIssue, LintSeverity } from "./lintTypes";
import { compareIssues } from "./lintTypes";
import { ruleConfidenceFromStats, shouldAutoSuppressRule, type RuleStats } from "./writerProfile";

export type ReviewTier = "correctness" | "clarity" | "style";

export const REVIEW_TIERS: ReviewTier[] = ["correctness", "clarity", "style"];
export const DEFAULT_REVIEW_TIERS: ReviewTier[] = ["correctness"];

export const TIER_LABEL: Record<ReviewTier, string> = {
  correctness: "Correctness",
  clarity: "Clarity",
  style: "Style",
};

const TIER_RANK: Record<ReviewTier, number> = { correctness: 0, clarity: 1, style: 2 };
const SEVERITY_RANK: Record<LintSeverity, number> = { error: 0, warning: 1, suggestion: 2 };

export function tierOf(issue: Pick<LintIssue, "category" | "severity">): ReviewTier {
  switch (issue.category) {
    case "grammar":
      return issue.severity === "suggestion" ? "clarity" : "correctness";
    case "very-hard":
    case "hard":
    case "complex":
      return "clarity";
    case "passive":
    case "adverb":
    case "inclusive":
      return "style";
  }
}

/** Whole-sentence tints, which legitimately contain the word-level issues inside them. */
export function isSentenceLevel(issue: Pick<LintIssue, "category">): boolean {
  return issue.category === "hard" || issue.category === "very-hard";
}

export function isSpellingRule(rule: string): boolean {
  return rule === "spelling" || rule === "typo";
}

/** Lower is more important. */
export function issuePriority(issue: LintIssue, stats: Record<string, RuleStats>): number {
  const confidence = ruleConfidenceFromStats(stats[issue.rule]);
  return TIER_RANK[tierOf(issue)] * 1000 + SEVERITY_RANK[issue.severity] * 100 - confidence * 10;
}

export interface CurateOptions {
  adaptive: boolean;
  ruleStats: Record<string, RuleStats>;
  /** Lower-cased words the writer has taught the app. */
  dictionary: ReadonlySet<string>;
}

/**
 * Removes what the writer has already told us they do not want, and collapses
 * overlapping word-level issues to the most important one.
 *
 * Auto-suppression never touches correctness: a misspelled name dismissed five
 * times must not silently turn spelling off for the whole document. Those go
 * through the dictionary instead, which is word-specific.
 */
export function curateIssues(issues: LintIssue[], options: CurateOptions): LintIssue[] {
  const kept = issues.filter((issue) => {
    if (isSpellingRule(issue.rule) && options.dictionary.has(issue.match.toLowerCase())) return false;
    if (
      options.adaptive &&
      tierOf(issue) !== "correctness" &&
      shouldAutoSuppressRule(options.ruleStats[issue.rule])
    ) {
      return false;
    }
    return true;
  });

  const sentenceLevel: LintIssue[] = [];
  const wordLevel: LintIssue[] = [];
  for (const issue of kept) (isSentenceLevel(issue) ? sentenceLevel : wordLevel).push(issue);

  wordLevel.sort(compareIssues);
  const out: LintIssue[] = [];
  for (const issue of wordLevel) {
    let dropped = false;
    while (out.length > 0) {
      const last = out[out.length - 1];
      if (last.to <= issue.from) break;
      if (issuePriority(issue, options.ruleStats) < issuePriority(last, options.ruleStats)) {
        out.pop();
      } else {
        dropped = true;
        break;
      }
    }
    if (!dropped) out.push(issue);
  }

  return [...out, ...sentenceLevel].sort(compareIssues);
}

/**
 * The one list every surface draws from.
 *
 * Local-model suggestions describe the text as it was when the check ran, so
 * any whose range no longer holds the words it was made for are dropped rather
 * than drawn on whatever sits there now.
 */
export function buildReviewIssues(
  base: LintIssue[],
  local: LintIssue[],
  doc: string,
  options: CurateOptions,
): LintIssue[] {
  const fresh = local.filter((issue) => issue.to <= doc.length && doc.slice(issue.from, issue.to) === issue.match);
  return curateIssues(fresh.length > 0 ? [...base, ...fresh] : base, options);
}

export function countByTier(issues: LintIssue[]): Record<ReviewTier, number> {
  const counts: Record<ReviewTier, number> = { correctness: 0, clarity: 0, style: 0 };
  for (const issue of issues) counts[tierOf(issue)] += 1;
  return counts;
}

export function toggleTier(tiers: ReviewTier[], tier: ReviewTier): ReviewTier[] {
  if (tiers.includes(tier)) {
    // Never leave the writer with nothing to look at by accident.
    return tiers.length === 1 ? tiers : tiers.filter((t) => t !== tier);
  }
  return REVIEW_TIERS.filter((t) => t === tier || tiers.includes(t));
}
