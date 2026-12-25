import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Ban,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  EyeOff,
  Loader2,
  MoreHorizontal,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";
import { cn } from "../../lib/utils";
import type { LintIgnoreState, LintIssue } from "../../review/lintTypes";
import { addUnique, compareIssues, getIssueLocationText } from "../../review/lintTypes";
import type { Annotation } from "../../yjs/annotations";
import type { Suggestion } from "../../yjs/suggestions";
import * as Y from "yjs";
import { ReplyInput, reviewActionClass, reviewPillClass, reviewCardClass, SuggestionCard } from "./reviewCards";
import { CorrectionPreviewModal } from "./CorrectionPreviewModal";
import {
  dispatchApplyCorrectionEdits,
  dispatchStepIssue,
  getReviseDocText,
  type ReviewTab,
} from "../../review/lintSelectionStore";
import { useSettingsStore } from "../../settings/settingsStore";
import { showToast } from "../../lib/toast";
import { useWriterProfileStore } from "../../review/writerProfile";
import { useProseScanStore } from "../../review/proseScanStore";
import { getLocalModelPort } from "../../review/localModelPort";
import { chunkProseForLlm, diffToLintIssues } from "../../review/localLlmDiff";
import { noteAccepted, noteDismissed } from "../../review/learning";
import {
  countByTier,
  REVIEW_TIERS,
  TIER_LABEL,
  tierOf,
  toggleTier,
  type ReviewTier,
} from "../../review/reviewTiers";

interface ReviseViewProps {
  docText: string;
  lintIssues: LintIssue[];
  grammarError: string | null;
  suggestions: Suggestion[];
  annotations: Annotation[];
  reviewTab: ReviewTab;
  onSetReviewTab: (tab: ReviewTab) => void;
  lintIgnoreState: LintIgnoreState;
  onUpdateLintIgnore: (updater: (current: LintIgnoreState) => LintIgnoreState) => void;
  onJumpToIssue: (issue: LintIssue) => void;
  onApplyFix: (issue: LintIssue, replacement: string) => void;
  onCardClick: (item: { start_pos: Y.RelativePosition; end_pos: Y.RelativePosition }) => void;
  onAcceptSuggestion: (sug: Suggestion) => void;
  onRejectSuggestion: (sug: Suggestion) => void;
  onSettleAllSuggestions?: (outcome: "accepted" | "rejected") => void;
  onResolveAnnotation: (id: string) => void;
  onAddSuggestionReply: (sugId: string, text: string) => void;
  onAddAnnotationReply: (annId: string, text: string) => void;
  activeSuggestionId: string | null;
  activeAnnotationId: string | null;
  activeLintIssueId: string | null;
  cardRefs: React.MutableRefObject<{ [key: string]: HTMLDivElement | null }>;
  ignoredAutocorrectWords?: string[];
}

const TIER_DOT: Record<ReviewTier, string> = {
  correctness: "theme-bg-danger",
  clarity: "theme-bg-warning",
  style: "theme-bg-primary",
};

const TIER_ACCENT: Record<ReviewTier, string> = {
  correctness: "theme-border-danger",
  clarity: "theme-border-warning",
  style: "theme-border-primary",
};

const INITIAL_ROWS = 100;
const ROW_PAGE_SIZE = 100;

function excerpt(text: string, limit = 90): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= limit ? flat : `${flat.slice(0, limit - 1)}…`;
}

function FocusIssueCard({
  issue,
  cardRef,
  onJump,
  onApply,
  onDismiss,
  onHideRule,
}: {
  issue: LintIssue;
  cardRef: (el: HTMLDivElement | null) => void;
  onJump: () => void;
  onApply: (replacement: string) => void;
  onDismiss: () => void;
  onHideRule: () => void;
}) {
  const { t } = useTranslation();
  const [menuOpen, setMenuOpen] = useState(false);
  const tier = tierOf(issue);
  const fixes = issue.replacements.filter(Boolean);
  const [primary, ...secondary] = fixes;

  useEffect(() => {
    setMenuOpen(false);
  }, [issue.id]);

  return (
    <div
      ref={cardRef}
      onClick={onJump}
      className={reviewCardClass(true, TIER_ACCENT[tier])}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className={cn("w-2 h-2 rounded-full flex-shrink-0", TIER_DOT[tier])} />
          <span className={reviewPillClass}>{t(`revise.tiers.${tier}`)}</span>
        </div>
        <span className="text-[9px] theme-text-meta flex-shrink-0">{getIssueLocationText(issue)}</span>
      </div>

      <div dir="auto" className="text-xs font-medium text-[var(--editor-text-color)] leading-relaxed">
        {issue.message}
      </div>

      {issue.match && (
        <div dir="auto" className="text-[11px] font-mono text-[var(--editor-text-color)] opacity-75 truncate border-l-2 theme-border pl-2">
          {excerpt(issue.match, 80)}
        </div>
      )}

      <div className="flex items-center gap-1.5 pt-0.5 flex-wrap">
        {primary !== undefined && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onApply(primary);
            }}
            className="flex items-center gap-1 px-2.5 py-1 rounded-md theme-bg-primary theme-hover-bg-primary theme-text-contrast text-[11px] font-semibold cursor-pointer transition-colors"
          >
            {primary}
          </button>
        )}
        {secondary.slice(0, 2).map((rep) => (
          <button
            key={rep}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onApply(rep);
            }}
            className={reviewActionClass}
          >
            {rep}
          </button>
        ))}

        <div className="relative ml-auto">
          <button
            type="button"
            title={t("revise.dismissOptions")}
            onClick={(e) => {
              e.stopPropagation();
              setMenuOpen((open) => !open);
            }}
            className={reviewActionClass}
          >
            {t("revise.ignore")}
          </button>
          {menuOpen && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute right-0 top-full mt-1 z-20 min-w-[140px] rounded-md border theme-border bg-[var(--editor-bg-color)] shadow-lg py-1 flex flex-col"
            >
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onDismiss();
                }}
                className="flex items-center gap-2 px-2.5 py-1.5 text-[11px] text-left theme-hover-bg-subtle cursor-pointer"
              >
                <EyeOff className="w-3 h-3 opacity-70" /> {t("revise.dismiss")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onHideRule();
                }}
                className="flex items-center gap-2 px-2.5 py-1.5 text-[11px] text-left theme-hover-bg-subtle cursor-pointer"
              >
                <Ban className="w-3 h-3 opacity-70" /> {t("revise.hideRule")}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function ReviseView(props: ReviseViewProps) {
  const { t } = useTranslation();
  const {
    docText,
    lintIssues,
    grammarError,
    suggestions,
    annotations,
    reviewTab,
    onSetReviewTab,
    lintIgnoreState,
    onUpdateLintIgnore,
    onJumpToIssue,
    onApplyFix,
    onCardClick,
    onAcceptSuggestion,
    onRejectSuggestion,
    onSettleAllSuggestions,
    onResolveAnnotation,
    onAddSuggestionReply,
    onAddAnnotationReply,
    activeSuggestionId,
    activeAnnotationId,
    activeLintIssueId,
    cardRefs,
    ignoredAutocorrectWords = [],
  } = props;

  const trackChanges = useSettingsStore((s) => s.settings.trackChanges);
  const smartPunctuation = useSettingsStore((s) => s.settings.smartPunctuation ?? true);
  const localLlmEnabled = useSettingsStore((s) => s.settings.localLlmEnabled);
  const localLlmModelId = useSettingsStore((s) => s.settings.localLlmModelId);
  const localLlmLanguage = useSettingsStore((s) => s.settings.localLlmLanguage);
  const adaptiveLearning = useSettingsStore((s) => s.settings.adaptiveLearning);
  const reviewTiers = useSettingsStore((s) => s.settings.reviewTiers);
  const updateSettings = useSettingsStore((s) => s.updateSettings);

  const localLlmIssues = useProseScanStore((s) => s.localLlmIssues);
  const setLocalLlmIssues = useProseScanStore((s) => s.setLocalLlmIssues);

  const [menuOpen, setMenuOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewSource, setPreviewSource] = useState("");
  const [rowLimit, setRowLimit] = useState(INITIAL_ROWS);
  const [deepChecking, setDeepChecking] = useState(false);
  const [deepCheckProgress, setDeepCheckProgress] = useState<{ done: number; total: number } | null>(null);
  const [hasMoreBelow, setHasMoreBelow] = useState(false);
  const deepCheckCancelledRef = useRef(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const updateScrollIndicator = () => {
    const el = scrollRef.current;
    if (!el) {
      setHasMoreBelow(false);
      return;
    }
    setHasMoreBelow(el.scrollHeight - el.scrollTop - el.clientHeight > 8);
  };

  useEffect(() => {
    updateScrollIndicator();
    const onResize = () => updateScrollIndicator();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [reviewTab, reviewTiers, rowLimit, lintIssues.length, suggestions.length, annotations.length]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [menuOpen]);

  useEffect(() => {
    setRowLimit(INITIAL_ROWS);
  }, [reviewTiers, reviewTab]);

  const tierCounts = countByTier(lintIssues);
  const visibleIssues = lintIssues
    .filter((issue) => reviewTiers.includes(tierOf(issue)))
    .sort(compareIssues);

  const focusedIssue =
    visibleIssues.find((issue) => issue.id === activeLintIssueId) ?? visibleIssues[0] ?? null;
  const remainingIssues = focusedIssue
    ? visibleIssues.filter((issue) => issue.id !== focusedIssue.id)
    : [];
  const shownRows = remainingIssues.slice(0, rowLimit);
  const hiddenRowCount = remainingIssues.length - shownRows.length;

  const dismissIssue = (issue: LintIssue) => {
    if (issue.rule === "local-llm") {
      setLocalLlmIssues(localLlmIssues.filter((i) => i.id !== issue.id));
    } else {
      onUpdateLintIgnore((c) => ({ ...c, ignoredItemIds: addUnique(c.ignoredItemIds, issue.id) }));
    }
    noteDismissed(issue);
  };

  const hideRule = (issue: LintIssue) => {
    if (issue.rule === "local-llm") {
      setLocalLlmIssues([]);
    } else {
      onUpdateLintIgnore((c) => ({ ...c, ignoredRules: addUnique(c.ignoredRules, issue.rule) }));
    }
    noteDismissed(issue);
  };

  const applyIssueFix = (issue: LintIssue, replacement: string) => {
    onApplyFix(issue, replacement);
    noteAccepted(issue, replacement);
    if (issue.rule === "local-llm") {
      setLocalLlmIssues(localLlmIssues.filter((i) => i.id !== issue.id));
    }
  };

  const openCorrectionPreview = () => {
    setMenuOpen(false);
    setPreviewSource(getReviseDocText() ?? docText);
    setPreviewOpen(true);
  };

  const runDeepCheck = async () => {
    setMenuOpen(false);
    if (!localLlmEnabled || !localLlmModelId) return;
    const text = getReviseDocText() ?? docText;
    if (!text.trim()) return;
    const chunks = chunkProseForLlm(text);
    if (chunks.length === 0) return;
    deepCheckCancelledRef.current = false;
    setDeepChecking(true);
    setDeepCheckProgress({ done: 0, total: chunks.length });
    try {
      const styleHints = adaptiveLearning ? useWriterProfileStore.getState().getStyleHints() : [];
      const language = localLlmLanguage === "auto" ? null : localLlmLanguage;
      const port = getLocalModelPort();
      const found: LintIssue[] = [];
      for (let i = 0; i < chunks.length; i += 1) {
        if (deepCheckCancelledRef.current) break;
        const chunk = chunks[i];
        const rewritten = await port.checkGrammar(localLlmModelId, chunk.text, styleHints, language);
        if (deepCheckCancelledRef.current) break;
        found.push(...diffToLintIssues(chunk.text, rewritten, chunk.start, text));
        setDeepCheckProgress({ done: i + 1, total: chunks.length });
      }
      if (deepCheckCancelledRef.current) {
        showToast(t("revise.deepCheckCancelled"));
      } else {
        setLocalLlmIssues(found);
        showToast(
          found.length === 0
            ? t("revise.deepCheckNoSuggestions")
            : found.length === 1
              ? t("revise.deepCheckFoundOne")
              : t("revise.deepCheckFoundMany", { count: found.length }),
        );
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    } finally {
      setDeepChecking(false);
      setDeepCheckProgress(null);
    }
  };

  const cancelDeepCheck = () => {
    deepCheckCancelledRef.current = true;
  };

  const tabs: { key: ReviewTab; label: string; count: number }[] = [
    { key: "issues", label: t("revise.tabs.issues"), count: visibleIssues.length },
    { key: "changes", label: t("revise.tabs.changes"), count: suggestions.length },
    { key: "notes", label: t("revise.tabs.notes"), count: annotations.length },
  ];

  return (
    <div className="relative flex-1 min-h-0 flex flex-col">
      <div
        ref={scrollRef}
        onScroll={updateScrollIndicator}
        className="flex-1 overflow-y-auto pt-2 flex flex-col gap-3 pb-14"
        style={
          hasMoreBelow
            ? {
                maskImage: "linear-gradient(to bottom, #000 calc(100% - 56px), transparent 100%)",
                WebkitMaskImage: "linear-gradient(to bottom, #000 calc(100% - 56px), transparent 100%)",
              }
            : undefined
        }
      >
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[11px] font-semibold text-[var(--editor-text-color)]">
              {t("revise.title")}
            </div>
          <div className="flex items-center gap-1">
            {localLlmEnabled && localLlmModelId && (
              deepChecking ? (
                <button
                  type="button"
                  title={t("revise.cancelDeepCheck")}
                  onClick={cancelDeepCheck}
                  className="px-2 py-1 rounded-md border theme-border bg-[var(--editor-secondary-bg)] hover:bg-[var(--editor-bg-color)] text-[10px] font-medium text-[var(--editor-text-color)] flex items-center gap-1 cursor-pointer"
                >
                  <Loader2 className="w-3 h-3 animate-spin" />
                  <span>
                    {deepCheckProgress ? `${deepCheckProgress.done}/${deepCheckProgress.total}` : "…"}
                  </span>
                  <X className="w-3 h-3 opacity-70" />
                </button>
              ) : (
                <button
                  type="button"
                  title={t("revise.runDeepCheckTooltip")}
                  onClick={() => void runDeepCheck()}
                  className="px-2 py-1 rounded-md border theme-border bg-[var(--editor-secondary-bg)] hover:bg-[var(--editor-bg-color)] text-[10px] font-medium text-[var(--editor-text-color)] flex items-center gap-1 cursor-pointer"
                >
                  <Sparkles className="w-3 h-3 opacity-75" />
                  <span>{t("revise.check")}</span>
                </button>
              )
            )}
            <button
              type="button"
              title={t("revise.previous")}
              onClick={() => dispatchStepIssue(-1)}
              className="p-1 rounded-md border theme-border-soft bg-[var(--editor-secondary-bg)] hover:bg-[var(--editor-bg-color)] text-[var(--editor-text-color)] opacity-75 hover:opacity-100 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              title={t("revise.next")}
              onClick={() => dispatchStepIssue(1)}
              className="p-1 rounded-md border theme-border-soft bg-[var(--editor-secondary-bg)] hover:bg-[var(--editor-bg-color)] text-[var(--editor-text-color)] opacity-75 hover:opacity-100 cursor-pointer"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
            <div ref={menuRef} className="relative">
              <button
                type="button"
                title={t("revise.tools")}
                onClick={() => setMenuOpen((o) => !o)}
                className="p-1 rounded-md border theme-border-soft bg-[var(--editor-secondary-bg)] hover:bg-[var(--editor-bg-color)] text-[var(--editor-text-color)] opacity-75 hover:opacity-100 cursor-pointer"
              >
                {deepChecking ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <MoreHorizontal className="w-3.5 h-3.5" />
                )}
              </button>
              {menuOpen && (
                <div className="absolute right-0 top-full mt-1 z-30 min-w-[180px] rounded-lg border theme-border bg-[var(--editor-bg-color)] shadow-xl py-1 flex flex-col text-[11px] text-[var(--editor-text-color)]">
                  <button
                    type="button"
                    onClick={openCorrectionPreview}
                    className="flex items-center gap-2 px-3 py-1.5 text-left theme-hover-bg-subtle cursor-pointer"
                  >
                    <Wand2 className="w-3.5 h-3.5 opacity-70" /> {t("revise.correctDraft")}
                  </button>
                  {localLlmEnabled && localLlmModelId && (
                    <button
                      type="button"
                      disabled={deepChecking}
                      onClick={() => void runDeepCheck()}
                      className="flex items-center gap-2 px-3 py-1.5 text-left theme-hover-bg-subtle disabled:opacity-40 cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5 opacity-70" /> {t("revise.deepCheck")}
                    </button>
                  )}
                  <div className="my-1 border-t theme-border-soft" />
                  <button
                    type="button"
                    title={t("revise.trackChangesTooltip")}
                    onClick={() => updateSettings({ trackChanges: !trackChanges })}
                    className="flex items-center justify-between gap-2 px-3 py-1.5 text-left theme-hover-bg-subtle cursor-pointer"
                  >
                    <span>{t("revise.trackChanges")}</span>
                    <span className="text-[10px] opacity-60">{trackChanges ? t("common.on") : t("common.off")}</span>
                  </button>
                  {lintIgnoreState.ignoredRules.length > 0 && (
                    <>
                      <div className="my-1 border-t theme-border-soft" />
                      <div className="px-3 py-1 text-[9px] font-bold uppercase tracking-wider opacity-50">
                        {t("revise.hiddenRules")}
                      </div>
                      {lintIgnoreState.ignoredRules.map((rule) => (
                        <button
                          key={rule}
                          type="button"
                          onClick={() =>
                            onUpdateLintIgnore((current) => ({
                              ...current,
                              ignoredRules: current.ignoredRules.filter((held) => held !== rule),
                            }))
                          }
                          className="flex items-center justify-between gap-2 px-3 py-1 text-left font-mono text-[10px] theme-hover-bg-subtle cursor-pointer"
                        >
                          <span className="truncate">{rule}</span>
                          <span className="opacity-60">{t("revise.show")}</span>
                        </button>
                      ))}
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-1 rounded-md theme-bg-subtle p-0.5">
          {tabs.map((tab) => {
            const active = reviewTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => onSetReviewTab(tab.key)}
                className={cn(
                  "px-2 py-1 rounded text-[10px] font-semibold cursor-pointer transition",
                  active
                    ? "bg-[var(--editor-bg-color)] text-[var(--editor-text-color)] shadow-sm"
                    : "text-[var(--editor-text-color)] opacity-60 hover:opacity-90",
                )}
              >
                {tab.label} {tab.count}
              </button>
            );
          })}
        </div>

        {grammarError && (
          <div className="rounded-md border theme-border-warning theme-bg-warning-soft px-2.5 py-2 text-[10px] leading-relaxed theme-text-warning">
            {t("revise.grammarUnavailable")}
            <span className="mt-0.5 block font-mono opacity-70 break-all">{grammarError}</span>
          </div>
        )}
      </div>

      {reviewTab === "issues" && (
        <div className="flex flex-col gap-2.5">
          <div className="flex flex-wrap gap-1">
            {REVIEW_TIERS.map((tier) => {
              const on = reviewTiers.includes(tier);
              return (
                <button
                  key={tier}
                  type="button"
                  onClick={() => updateSettings({ reviewTiers: toggleTier(reviewTiers, tier) })}
                  className={cn(
                    "inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[10px] font-semibold cursor-pointer transition",
                    on
                      ? cn("bg-[var(--editor-bg-color)] text-[var(--editor-text-color)]", TIER_ACCENT[tier])
                      : "theme-border-soft  opacity-50 hover:opacity-80 text-[var(--editor-text-color)]",
                  )}
                >
                  <span className={cn("w-1.5 h-1.5 rounded-full", TIER_DOT[tier])} />
                  {t(`revise.tiers.${tier}`)} {tierCounts[tier]}
                </button>
              );
            })}
          </div>

          {!focusedIssue ? (
            <div className="text-xs theme-text-meta py-8 text-center">{t("revise.noIssuesInView")}</div>
          ) : (
            <>
              <FocusIssueCard
                issue={focusedIssue}
                cardRef={(el) => {
                  cardRefs.current[focusedIssue.id] = el;
                }}
                onJump={() => onJumpToIssue(focusedIssue)}
                onApply={(rep) => applyIssueFix(focusedIssue, rep)}
                onDismiss={() => dismissIssue(focusedIssue)}
                onHideRule={() => hideRule(focusedIssue)}
              />

              {shownRows.length > 0 && (
                <div className="flex flex-col divide-y theme-divide rounded-lg border theme-border-soft bg-[var(--editor-secondary-bg)] overflow-hidden">
                  {shownRows.map((issue) => {
                    const tier = tierOf(issue);
                    const primary = issue.replacements.find(Boolean);
                    return (
                      <button
                        key={issue.id}
                        type="button"
                        ref={(el) => {
                          cardRefs.current[issue.id] = el as unknown as HTMLDivElement | null;
                        }}
                        onClick={() => onJumpToIssue(issue)}
                        className="flex items-center gap-2 px-2.5 py-2 text-left hover:bg-[var(--editor-bg-color)] cursor-pointer transition-colors"
                      >
                        <span className={cn("w-1.5 h-1.5 rounded-full flex-shrink-0", TIER_DOT[tier])} />
                        <span dir="auto" className="flex-1 min-w-0 truncate text-[11px] text-[var(--editor-text-color)]">
                          {primary ? (
                            <>
                              <span className="line-through opacity-55">{excerpt(issue.match, 24)}</span>
                              <span className="mx-1 opacity-40">&rarr;</span>
                              <span className="font-semibold">{excerpt(primary, 24)}</span>
                            </>
                          ) : (
                            excerpt(issue.match || issue.message, 48)
                          )}
                        </span>
                        <span className="text-[9px] theme-text-meta flex-shrink-0">{issue.line}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {hiddenRowCount > 0 && (
                <button
                  type="button"
                  onClick={() => setRowLimit((n) => n + ROW_PAGE_SIZE)}
                  className="w-full rounded-md border theme-border bg-[var(--editor-secondary-bg)] hover:bg-[var(--editor-bg-color)] px-2.5 py-1.5 text-[10px] font-semibold text-[var(--editor-text-color)] opacity-80 hover:opacity-100 cursor-pointer"
                >
                  {t("revise.showMore", { count: Math.min(hiddenRowCount, ROW_PAGE_SIZE), remaining: hiddenRowCount })}
                </button>
              )}
            </>
          )}
        </div>
      )}

      {reviewTab === "changes" && (
        <div className="flex flex-col gap-2.5">
          {suggestions.length > 1 && onSettleAllSuggestions && (
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => onSettleAllSuggestions("accepted")}
                className={reviewActionClass}
              >
                <Check className="w-3 h-3" /> {t("revise.acceptAll", { count: suggestions.length })}
              </button>
              <button
                type="button"
                onClick={() => onSettleAllSuggestions("rejected")}
                className={reviewActionClass}
              >
                <X className="w-3 h-3" /> {t("revise.rejectAll")}
              </button>
            </div>
          )}
          {suggestions.length === 0 ? (
            <div className="text-xs theme-text-meta py-8 text-center">{t("revise.noPendingChanges")}</div>
          ) : (
            suggestions.map((sug) => (
              <SuggestionCard
                key={sug.id}
                suggestion={sug}
                active={sug.id === activeSuggestionId}
                cardRef={(el) => {
                  cardRefs.current[sug.id] = el;
                }}
                onCardClick={onCardClick}
                onAcceptSuggestion={onAcceptSuggestion}
                onRejectSuggestion={onRejectSuggestion}
                onAddSuggestionReply={onAddSuggestionReply}
              />
            ))
          )}
        </div>
      )}

      {reviewTab === "notes" && (
        <div className="flex flex-col gap-2.5">
          {annotations.length === 0 ? (
            <div className="text-xs theme-text-meta py-8 text-center">{t("revise.noNotesYet")}</div>
          ) : (
            annotations.map((ann) => (
              <div
                key={ann.id}
                ref={(el) => {
                  cardRefs.current[ann.id] = el;
                }}
                onClick={() => onCardClick(ann)}
                className={reviewCardClass(ann.id === activeAnnotationId, "theme-border-warning")}
              >
                <div className="flex justify-between items-center">
                  <span className="text-[10px] font-semibold text-[var(--editor-text-color)] opacity-80">
                    {ann.author_id}
                  </span>
                  <span className="text-[9px] theme-text-meta">
                    {new Date(ann.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </span>
                </div>
                {ann.selected_text && (
                  <span className="text-[11px] text-[var(--editor-text-color)] opacity-70 line-clamp-2 italic border-l theme-border pl-2">
                    &ldquo;{ann.selected_text}&rdquo;
                  </span>
                )}
                <p className="text-xs text-[var(--editor-text-color)] leading-relaxed">{ann.note}</p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onResolveAnnotation(ann.id);
                    }}
                    className={reviewActionClass}
                  >
                    <Check className="w-3 h-3" /> {t("revise.resolve")}
                  </button>
                </div>
                {ann.replies && ann.replies.length > 0 && (
                  <div className="mt-1 pl-3 border-l-2 theme-border-warning-soft flex flex-col gap-1.5">
                    {ann.replies.map((r) => (
                      <div key={r.id} className="text-[11px] leading-relaxed">
                        <span className="font-semibold opacity-90">{r.author_id}: </span>
                        <span className="opacity-75">{r.text}</span>
                      </div>
                    ))}
                  </div>
                )}
                <div onClick={(e) => e.stopPropagation()}>
                  <ReplyInput onSend={(text) => onAddAnnotationReply(ann.id, text)} />
                </div>
              </div>
            ))
          )}
        </div>
      )}

      <CorrectionPreviewModal
        open={previewOpen}
        source={previewSource}
        defaultSmartPunctuation={smartPunctuation}
        defaultTrackChanges={Boolean(trackChanges)}
        ignoredWords={new Set(ignoredAutocorrectWords)}
        language={localLlmLanguage}
        onClose={() => setPreviewOpen(false)}
        onApply={(edits, options) => {
          const applied = dispatchApplyCorrectionEdits(edits, options);
          setPreviewOpen(false);
          if (applied === 0) {
            showToast(t("revise.noCorrectionsApplied"));
          } else {
            showToast(
              applied === 1
                ? t("revise.appliedOneCorrection")
                : t("revise.appliedManyCorrections", { count: applied }),
            );
          }
        }}
      />
      </div>
      {hasMoreBelow && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12 flex items-end justify-center pb-1">
          <button
            type="button"
            title={t("revise.scrollToBottom")}
            aria-label={t("revise.scrollToLastItem")}
            onClick={() => {
              const el = scrollRef.current;
              if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
            }}
            className="pointer-events-auto flex items-center justify-center w-8 h-8 rounded-full border theme-border bg-[var(--editor-bg-color)]/80 text-[var(--editor-text-color)] shadow-sm hover:shadow-md hover:scale-105 transition cursor-pointer"
          >
            <ChevronDown className="w-5 h-5" />
          </button>
        </div>
      )}
    </div>
  );
}

export { SuggestionCard } from "./reviewCards";
