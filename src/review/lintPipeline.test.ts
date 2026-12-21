import { beforeEach, describe, expect, it } from "vitest";
import { analyzeDocument, filterIgnored, issueAt, resetLintMemo } from "./lintPipeline";
import { EMPTY_IGNORE_STATE, type LintIssue } from "./lintTypes";
import { EMPTY_GRAMMAR_SCAN, type GrammarScan } from "./grammarIssues";

const issue = (from: number, to: number, over: Partial<LintIssue> = {}): LintIssue => ({
  id: `${from}-${to}`,
  from,
  to,
  line: 1,
  column: from + 1,
  severity: "suggestion",
  category: "grammar",
  rule: "Test.Rule",
  message: "m",
  match: "x",
  replacements: [],
  ...over,
});

beforeEach(() => resetLintMemo());

describe("analyzeDocument", () => {
  const text = "The cat sat on teh mat while everyone waited quite patiently for supper.";
  const grammarFor = (source: string): GrammarScan => {
    const at = source.indexOf("teh");
    return {
      text: source,
      lints:
        at >= 0
          ? [{ start: at, end: at + 3, message: "Did you mean `the`?", kind: "spelling", severity: "error", suggestions: ["the"] }]
          : [],
    };
  };

  it("returns grammar issues with ranges that match the source", () => {
    const { issues } = analyzeDocument(text, grammarFor(text), EMPTY_IGNORE_STATE);
    expect(issues.length).toBe(1);
    for (const found of issues) {
      expect(text.slice(found.from, found.to)).toBe(found.match);
    }
  });

  it("returns issues in document order", () => {
    const multi: GrammarScan = {
      text,
      lints: [
        { start: 15, end: 18, message: "Spelling", kind: "spelling", severity: "error", suggestions: ["the"] },
        { start: 0, end: 3, message: "Test", kind: "grammar", severity: "warning", suggestions: [] },
      ],
    };
    const { issues } = analyzeDocument(text, multi, EMPTY_IGNORE_STATE);
    const positions = issues.map((found) => found.from);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it("reuses the last result so the sidebar and the editor analyse once", () => {
    const grammar: GrammarScan = { text, lints: [] };
    const first = analyzeDocument(text, grammar, EMPTY_IGNORE_STATE);
    const second = analyzeDocument(text, grammar, { ...EMPTY_IGNORE_STATE });
    expect(second).toBe(first);
  });

  it("recomputes when grammar results arrive", () => {
    const first = analyzeDocument(text, EMPTY_GRAMMAR_SCAN, EMPTY_IGNORE_STATE);
    const second = analyzeDocument(text, grammarFor(text), EMPTY_IGNORE_STATE);
    expect(second).not.toBe(first);
    expect(second.issues.some((found) => found.category === "grammar")).toBe(true);
  });

  it("never points a grammar warning at text it was not about", () => {
    const grammar = grammarFor(text);
    for (const edited of [
      text,
      `A whole new opening sentence goes here. ${text}`,
      text.replace("The cat sat on ", ""),
      `${text} And then it rained.`,
      text.replace("teh", "th"),
      "",
    ]) {
      const { issues } = analyzeDocument(edited, grammar, EMPTY_IGNORE_STATE);
      for (const found of issues) {
        expect(edited.slice(found.from, found.to)).toBe(found.match);
      }
    }
  });

  it("recomputes when the text changes", () => {
    const first = analyzeDocument(text, EMPTY_GRAMMAR_SCAN, EMPTY_IGNORE_STATE);
    const second = analyzeDocument(`${text} More.`, EMPTY_GRAMMAR_SCAN, EMPTY_IGNORE_STATE);
    expect(second).not.toBe(first);
  });

  it("recomputes when an ignore choice changes", () => {
    const grammar = grammarFor(text);
    const first = analyzeDocument(text, grammar, EMPTY_IGNORE_STATE);
    const second = analyzeDocument(text, grammar, { ...EMPTY_IGNORE_STATE, ignoredRules: ["spelling"] });
    expect(second).not.toBe(first);
  });

  it("keeps everything in `all` while filtering `issues`", () => {
    const grammar = grammarFor(text);
    const { all } = analyzeDocument(text, grammar, EMPTY_IGNORE_STATE);
    const hidden = { ...EMPTY_IGNORE_STATE, ignoredRules: [all[0].rule] };
    const result = analyzeDocument(text, grammar, hidden);
    expect(result.all.length).toBe(all.length);
    expect(result.issues.every((found) => found.rule !== all[0].rule)).toBe(true);
  });

  it("is empty for an empty document", () => {
    expect(analyzeDocument("", EMPTY_GRAMMAR_SCAN, EMPTY_IGNORE_STATE).issues).toEqual([]);
  });

  it("hides Harper spelling when the laptop dictionary owns it", () => {
    const grammar = grammarFor(text);
    const shown = analyzeDocument(text, grammar, EMPTY_IGNORE_STATE);
    const hidden = analyzeDocument(text, grammar, EMPTY_IGNORE_STATE, { hideSpelling: true });
    expect(shown.issues.some((found) => found.rule === "spelling")).toBe(true);
    expect(hidden.issues.some((found) => found.rule === "spelling")).toBe(false);
  });
});

describe("filterIgnored", () => {
  const issues = [issue(0, 3, { id: "a", rule: "R.One" }), issue(5, 8, { id: "b", rule: "R.Two" })];

  it("drops an ignored id", () => {
    expect(filterIgnored(issues, { ...EMPTY_IGNORE_STATE, ignoredItemIds: ["a"] })).toHaveLength(1);
  });

  it("drops a resolved id", () => {
    expect(filterIgnored(issues, { ...EMPTY_IGNORE_STATE, resolvedItemIds: ["b"] })).toHaveLength(1);
  });

  it("drops a whole rule", () => {
    expect(filterIgnored(issues, { ...EMPTY_IGNORE_STATE, ignoredRules: ["R.One"] })).toHaveLength(1);
  });

  it("returns the same array when nothing is ignored", () => {
    expect(filterIgnored(issues, EMPTY_IGNORE_STATE)).toBe(issues);
  });
});

describe("issueAt", () => {
  const outer = issue(0, 100, { id: "outer" });
  const inner = issue(40, 47, { id: "inner" });
  const issues = [outer, inner];

  it("finds the issue covering an offset", () => {
    expect(issueAt(issues, 5)?.id).toBe("outer");
  });

  it("prefers the innermost issue", () => {
    expect(issueAt(issues, 42)?.id).toBe("inner");
  });

  it("returns nothing outside every range", () => {
    expect(issueAt(issues, 500)).toBeNull();
    expect(issueAt([], 0)).toBeNull();
  });
});
