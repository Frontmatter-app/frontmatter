import { describe, expect, it } from "vitest";
import { correctDocument } from "./correctDocument";

describe("correctDocument", () => {
  it("leaves spelling to the system dictionary", () => {
    expect(correctDocument("teh cat sat.").text).toBe("Teh cat sat.");
  });

  it("capitalizes sentence starts", () => {
    expect(correctDocument("one thing. two things.").text).toBe("One thing. Two things.");
  });

  it("leaves code alone", () => {
    expect(correctDocument("Use `i` here.").text).toBe("Use `i` here.");
  });

  it("counts the corrections it made", () => {
    expect(correctDocument("one thing. two things.").count).toBe(2);
  });

  it("does nothing when corrections are off", () => {
    expect(correctDocument("one thing.", { corrections: false })).toEqual({
      text: "one thing.",
      count: 0,
    });
  });

  it("collapses typewriter double spaces after terminal punctuation", () => {
    expect(correctDocument("Done.  Next sentence.").text).toBe("Done. Next sentence.");
  });

  it("applies smart punctuation when enabled", () => {
    const res = correctDocument('He said "wait..." for 10--20 days in \'90s.', {
      corrections: false,
      smartPunctuation: true,
    });
    expect(res.text).toBe("He said “wait…” for 10–20 days in ’90s.");
  });

  it("respects ignoredWords", () => {
    expect(correctDocument("hello world.", { corrections: true, ignoredWords: new Set(["hello"]) }).text).toBe("hello world.");
  });
});
