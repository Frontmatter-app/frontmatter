import { describe, expect, it } from "vitest";
import { wordAt } from "./osSpell";

describe("wordAt", () => {
  it("returns the word under the caret", () => {
    expect(wordAt("fix teh typo", 5)).toEqual({ word: "teh", from: 4, to: 7 });
  });

  it("returns nothing on whitespace", () => {
    expect(wordAt("fix  teh", 4)).toBeNull();
  });
});
