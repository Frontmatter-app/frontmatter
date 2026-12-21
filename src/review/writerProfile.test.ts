import { beforeEach, describe, expect, it } from "vitest";
import {
  ruleConfidenceFromStats,
  shouldAutoSuppressRule,
  useWriterProfileStore,
} from "./writerProfile";

describe("writerProfile", () => {
  beforeEach(() => {
    useWriterProfileStore.getState().resetProfile();
  });

  it("tracks accepted fixes and learns preferred edits", () => {
    const store = useWriterProfileStore.getState();
    store.recordAccepted("wordchoice", "utilize", "use");
    store.recordAccepted("wordchoice", "utilize", "use");

    const { profile } = useWriterProfileStore.getState();
    expect(profile.ruleStats.wordchoice).toEqual({ accepted: 2, dismissed: 0 });
    expect(profile.preferredEdits[0]).toEqual({ original: "utilize", replacement: "use", count: 2 });
  });

  it("auto-suppresses noisy rules after enough dismissals", () => {
    expect(shouldAutoSuppressRule({ accepted: 0, dismissed: 4 })).toBe(false);
    expect(shouldAutoSuppressRule({ accepted: 0, dismissed: 5 })).toBe(true);
    expect(shouldAutoSuppressRule({ accepted: 2, dismissed: 5 })).toBe(false);
  });

  it("scores confidence with Laplace smoothing", () => {
    expect(ruleConfidenceFromStats(undefined)).toBe(0.5);
    expect(ruleConfidenceFromStats({ accepted: 5, dismissed: 0 })).toBeGreaterThan(0.8);
    expect(ruleConfidenceFromStats({ accepted: 0, dismissed: 5 })).toBeLessThan(0.2);
  });

  it("manages personal dictionary words", () => {
    const store = useWriterProfileStore.getState();
    store.learnWord("Frontmatter");
    expect(useWriterProfileStore.getState().profile.personalDictionary).toContain("frontmatter");
    store.forgetWord("frontmatter");
    expect(useWriterProfileStore.getState().profile.personalDictionary).not.toContain("frontmatter");
  });

  it("learns Unicode words on dismissal", () => {
    const store = useWriterProfileStore.getState();
    store.recordDismissed("local-llm", "café");
    store.recordDismissed("local-llm", "日本語");
    const dict = useWriterProfileStore.getState().profile.personalDictionary;
    expect(dict).toContain("café");
    expect(dict).toContain("日本語");
  });

  it("builds style hints from learned preferences", () => {
    const store = useWriterProfileStore.getState();
    store.learnWord("Harbor");
    store.recordAccepted("complex", "in order to", "to");

    const hints = useWriterProfileStore.getState().getStyleHints();
    expect(hints.some((h) => h.includes("harbor"))).toBe(true);
    expect(hints.some((h) => h.includes("in order to"))).toBe(true);
  });
});
