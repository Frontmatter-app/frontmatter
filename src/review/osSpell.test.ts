import { describe, expect, it } from "vitest";
import { wordAt } from "./osSpell";

describe("wordAt", () => {
  it("returns the word under the caret", () => {
    expect(wordAt("fix teh typo", 5)).toEqual({ word: "teh", from: 4, to: 7 });
  });

  it("returns nothing on whitespace", () => {
    expect(wordAt("fix  teh", 4)).toBeNull();
  });

  it("handles Unicode accented letters and trims outer quotes while keeping contractions", () => {
    expect(wordAt("visit café today", 8)).toEqual({ word: "café", from: 6, to: 10 });
    expect(wordAt("please don’t stop", 10)).toEqual({ word: "don’t", from: 7, to: 12 });
    expect(wordAt("said 'hello' there", 8)).toEqual({ word: "hello", from: 6, to: 11 });
  });
});
