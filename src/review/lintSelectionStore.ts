import { create } from "zustand";
import type { LintIssue } from "./lintTypes";
import type { CorrectionEdit } from "./correctDocument";

export type ReviewTab = "issues" | "changes" | "notes";

export interface ReviseCommandHandlers {
  revealIssue: (issue: LintIssue) => void;
  applyFix: (issue: LintIssue, replacement: string) => void;
  stepIssue: (direction: number) => void;
  applyCorrectionEdits: (edits: CorrectionEdit[], options: { trackChanges: boolean }) => number;
  getDocText: () => string;
}

/**
 * Which prose issue is currently under the caret, which sidebar tab is open,
 * and a typed command bridge to the mounted Revise editor.
 *
 * Kept in its own store so a caret move or a tab switch does not re-render the
 * explorer, the tab bar and unrelated panes.
 */
interface LintSelectionState {
  activeIssueId: string | null;
  setActiveIssueId: (id: string | null) => void;
  reviewTab: ReviewTab;
  setReviewTab: (tab: ReviewTab) => void;
  activeDocumentId: string | null;
  handlers: ReviseCommandHandlers | null;
  registerHandlers: (documentId: string, handlers: ReviseCommandHandlers | null) => void;
}

export const useLintSelection = create<LintSelectionState>((set) => ({
  activeIssueId: null,
  setActiveIssueId: (activeIssueId) =>
    set((state) => (state.activeIssueId === activeIssueId ? state : { activeIssueId })),
  reviewTab: "issues",
  setReviewTab: (reviewTab) => set((state) => (state.reviewTab === reviewTab ? state : { reviewTab })),
  activeDocumentId: null,
  handlers: null,
  registerHandlers: (documentId, handlers) =>
    set((state) => {
      if (handlers === null && state.activeDocumentId !== documentId) return state;
      return {
        activeDocumentId: handlers ? documentId : null,
        handlers,
      };
    }),
}));

export function dispatchRevealIssue(issue: LintIssue): void {
  useLintSelection.getState().handlers?.revealIssue(issue);
}

export function dispatchApplyFix(issue: LintIssue, replacement: string): void {
  useLintSelection.getState().handlers?.applyFix(issue, replacement);
}

export function dispatchStepIssue(direction: number): void {
  useLintSelection.getState().handlers?.stepIssue(direction);
}

export function dispatchApplyCorrectionEdits(
  edits: CorrectionEdit[],
  options: { trackChanges: boolean },
): number {
  return useLintSelection.getState().handlers?.applyCorrectionEdits(edits, options) ?? 0;
}

export function getReviseDocText(): string | null {
  const handlers = useLintSelection.getState().handlers;
  return handlers ? handlers.getDocText() : null;
}
