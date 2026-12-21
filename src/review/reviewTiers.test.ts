import { describe, expect, it } from "vitest";
import type { LintIssue } from "./lintTypes";
import { buildReviewIssues, countByTier, curateIssues, tierOf, toggleTier } from "./reviewTiers";

let n = 0;
function issue(partial: Partial<LintIssue>): LintIssue {
  n += 1;
  const from = partial.from ?? 0;
  const to = partial.to ?? from + 4;
  return {
    id: `i${n}`,
    from,
    to,
    line: 1,
    column: from + 1,
    severity: "warning",
    category: "grammar",
    rule: "grammar",
    message: "m",
    match: "x".repeat(to - from),
    replacements: [],
    ...partial,
  };
}

const NONE = { adaptive: true, ruleStats: {}, dictionary: new Set<string>() };

describe("tierOf", () => {
  it("files errors as correctness and readability under clarity and style", () => {
    expect(tierOf({ category: "grammar", severity: "error" })).toBe("correctness");
    expect(tierOf({ category: "grammar", severity: "suggestion" })).toBe("clarity");
    expect(tierOf({ category: "hard", severity: "suggestion" })).toBe("clarity");
    expect(tierOf({ category: "adverb", severity: "suggestion" })).toBe("style");
  });
});

describe("curateIssues", () => {
  it("collapses overlapping word-level issues to the more important one", () => {
    const style = issue({ from: 0, to: 10, category: "adverb", severity: "suggestion", rule: "adverb" });
    const error = issue({ from: 2, to: 6, category: "grammar", severity: "error" });
    expect(curateIssues([style, error], NONE)).toEqual([error]);
  });

  it("keeps word-level issues inside a hard sentence", () => {
    const sentence = issue({ from: 0, to: 50, category: "hard", severity: "suggestion", rule: "hard" });
    const adverb = issue({ from: 5, to: 11, category: "adverb", severity: "suggestion", rule: "adverb" });
    expect(curateIssues([sentence, adverb], NONE)).toHaveLength(2);
  });

  it("drops style rules the writer keeps dismissing but never correctness ones", () => {
    const ruleStats = {
      adverb: { accepted: 0, dismissed: 6 },
      grammar: { accepted: 0, dismissed: 6 },
    };
    const adverb = issue({ from: 0, to: 4, category: "adverb", severity: "suggestion", rule: "adverb" });
    const grammar = issue({ from: 10, to: 14, severity: "error", rule: "grammar" });
    expect(curateIssues([adverb, grammar], { ...NONE, ruleStats })).toEqual([grammar]);
  });

  it("keeps suppressed rules when learning is off", () => {
    const adverb = issue({ from: 0, to: 4, category: "adverb", severity: "suggestion", rule: "adverb" });
    const ruleStats = { adverb: { accepted: 0, dismissed: 6 } };
    expect(curateIssues([adverb], { ...NONE, adaptive: false, ruleStats })).toEqual([adverb]);
  });

  it("hides spelling flags for words in the dictionary", () => {
    const spelling = issue({ from: 0, to: 6, severity: "error", rule: "spelling", match: "Harbor" });
    expect(curateIssues([spelling], { ...NONE, dictionary: new Set(["harbor"]) })).toEqual([]);
  });
});

describe("buildReviewIssues", () => {
  it("drops local-model issues whose text has since changed", () => {
    const doc = "The cat is sleeping.";
    const stale = issue({ from: 4, to: 7, match: "dog", rule: "local-llm", severity: "suggestion" });
    const fresh = issue({ from: 4, to: 7, match: "cat", rule: "local-llm", severity: "suggestion" });
    expect(buildReviewIssues([], [stale, fresh], doc, NONE)).toEqual([fresh]);
  });
});

describe("toggleTier", () => {
  it("adds in canonical order and refuses to empty the list", () => {
    expect(toggleTier(["correctness"], "style")).toEqual(["correctness", "style"]);
    expect(toggleTier(["correctness"], "correctness")).toEqual(["correctness"]);
    expect(toggleTier(["correctness", "clarity"], "correctness")).toEqual(["clarity"]);
  });
});

describe("countByTier", () => {
  it("counts each tier", () => {
    const counts = countByTier([
      issue({ severity: "error" }),
      issue({ category: "adverb", severity: "suggestion" }),
    ]);
    expect(counts).toEqual({ correctness: 1, clarity: 0, style: 1 });
  });
});
