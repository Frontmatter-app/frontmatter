import { useSettingsStore } from "../settings/settingsStore";
import type { LintIssue } from "./lintTypes";
import { isSpellingRule } from "./reviewTiers";
import { useWriterProfileStore } from "./writerProfile";

const adaptive = () => useSettingsStore.getState().settings.adaptiveLearning;

/** A fix the writer took. Teaches the app what they prefer. */
export function noteAccepted(issue: Pick<LintIssue, "rule" | "match">, replacement: string): void {
  if (!adaptive()) return;
  useWriterProfileStore.getState().recordAccepted(issue.rule, issue.match, replacement);
}

/**
 * An issue the writer waved away.
 *
 * Only a spelling dismissal puts the word in the dictionary: dismissing an
 * adverb says "not here", not "this word is mine", and treating it as the
 * latter filled the dictionary with ordinary English.
 */
export function noteDismissed(issue: Pick<LintIssue, "rule" | "match">): void {
  if (!adaptive()) return;
  useWriterProfileStore.getState().recordDismissed(issue.rule, isSpellingRule(issue.rule) ? issue.match : undefined);
}
