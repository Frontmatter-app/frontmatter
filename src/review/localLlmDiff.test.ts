import { describe, expect, it } from "vitest";
import { chunkProseForLlm, diffToLintIssues } from "./localLlmDiff";

describe("diffToLintIssues", () => {
  it("maps a model rewrite to exact UTF-16 ranges", () => {
    const source = "The cat are sleeping soundly.";
    const rewritten = "The cat is sleeping soundly.";
    const issues = diffToLintIssues(source, rewritten);

    expect(issues.length).toBeGreaterThan(0);
    for (const issue of issues) {
      expect(source.slice(issue.from, issue.to)).toBe(issue.match);
      expect(issue.rule).toBe("local-llm");
    }
    expect(issues.some((i) => i.match === "are" && i.replacements[0] === "is")).toBe(true);
  });

  it("skips identical text", () => {
    expect(diffToLintIssues("Perfect sentence.", "Perfect sentence.")).toEqual([]);
  });

  it("does not emit edits inside markdown code spans", () => {
    const source = "Use `teh` here and are sleeping.";
    const rewritten = "Use `the` here and is sleeping.";
    const issues = diffToLintIssues(source, rewritten);

    expect(issues.every((i) => !i.match.includes("teh"))).toBe(true);
    expect(issues.some((i) => i.match === "are" && i.replacements[0] === "is")).toBe(true);
  });

  it("applies offsetBase against fullSource", () => {
    const prefix = "Intro line.\n\n";
    const paragraph = "The cat are sleeping.";
    const full = prefix + paragraph;
    const issues = diffToLintIssues(paragraph, "The cat is sleeping.", prefix.length, full);

    expect(issues.length).toBeGreaterThan(0);
    for (const issue of issues) {
      expect(full.slice(issue.from, issue.to)).toBe(issue.match);
      expect(issue.line).toBe(3);
    }
  });
});

describe("chunkProseForLlm", () => {
  it("splits paragraphs with accurate offsets and skips fenced code blocks", () => {
    const doc = "First paragraph.\n\n```ts\nconst x = 1;\n```\n\nSecond paragraph.";
    const chunks = chunkProseForLlm(doc);
    expect(chunks).toHaveLength(2);
    for (const chunk of chunks) {
      expect(doc.slice(chunk.start, chunk.start + chunk.text.length)).toBe(chunk.text);
    }
    expect(chunks[0].text).toBe("First paragraph.");
    expect(chunks[1].text).toBe("Second paragraph.");
  });

  it("breaks long groups when exceeding maxChars", () => {
    const a = "a".repeat(50);
    const b = "b".repeat(50);
    const doc = `${a}\n${b}`;
    const chunks = chunkProseForLlm(doc, 60);
    expect(chunks).toHaveLength(2);
    expect(chunks[0].text).toBe(a);
    expect(chunks[1].text).toBe(b);
  });

  it("handles accented Latin, CJK, and RTL text accurately", () => {
    const frSource = "Le café est trés bon.";
    const frFixed = "Le café est très bon.";
    const frIssues = diffToLintIssues(frSource, frFixed);
    expect(frIssues.length).toBeGreaterThan(0);
    for (const issue of frIssues) {
      expect(frSource.slice(issue.from, issue.to)).toBe(issue.match);
    }

    const cjkSource = "今日は良い天気です。";
    const cjkFixed = "今日はいい天気です。";
    const cjkIssues = diffToLintIssues(cjkSource, cjkFixed);
    expect(cjkIssues.length).toBeGreaterThan(0);
    for (const issue of cjkIssues) {
      expect(cjkSource.slice(issue.from, issue.to)).toBe(issue.match);
    }

    const arSource = "مرحبا بالعالم الجميل.";
    const arFixed = "مرحباً بالعالم الجميل.";
    const arIssues = diffToLintIssues(arSource, arFixed);
    expect(arIssues.length).toBeGreaterThan(0);
    for (const issue of arIssues) {
      expect(arSource.slice(issue.from, issue.to)).toBe(issue.match);
    }
  });
});
