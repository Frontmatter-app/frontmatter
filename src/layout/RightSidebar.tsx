import React, { useEffect, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useWorkspace } from "../workspace/WorkspaceProvider";
import { Stage } from "../types";
import { cn } from "../lib/utils";
import { useWordCount } from "../hooks/useWordCount";
import { useOutline } from "../hooks/useOutline";
import { SuggestionCard, ReviseView } from "./rightSidebar/ReviseView";
import { useSidebarContext } from "./SidebarContext";
import { showPromptDialog } from "../lib/tauriDialog";
import { StageSwitcher } from "./rightSidebar/StageSwitcher";
import { HistoryPanel } from "./rightSidebar/HistoryPanel";
import { SectionNotes } from "./rightSidebar/SectionNotes";
import { FocusModeToggle } from "./rightSidebar/FocusModeToggle";
import { useYjsDocument } from "./rightSidebar/useYjsDocument";
import { useFocusSession } from "./rightSidebar/useFocusSession";
import { useSnapshotHistory } from "./rightSidebar/useSnapshotHistory";
import { useReviewState } from "./rightSidebar/useReviewState";

export function RightSidebar({ className, style }: { className?: string; style?: React.CSSProperties }) {
  const { t } = useTranslation();
  const { currentDocumentId, activeHeading, activeVersionId, setActiveVersionId } = useWorkspace();
  const { currentUserName } = useSidebarContext();
  const { ydoc, stage, setStage, docText, focusMode, setFocusMode, lintIgnoreState, updateLintIgnoreState } = useYjsDocument(currentDocumentId);
  const wordCount = useWordCount(ydoc);
  const outline = useOutline(ydoc ? ydoc.getText("draft") : null);
  const { focusSessionWords, toggleFocusMode } = useFocusSession({ wordCount, focusMode, setFocusMode, ydoc, currentDocumentId });
  const { snapshots, fetchSnapshots, createSnapshot, handleRestoreSnap, handleDeleteSnap, handleClearHistory } = useSnapshotHistory({ currentDocumentId, activeVersionId, setActiveVersionId, ydoc, currentUserName });
  const { annotations, suggestions, reviewTab, setReviewTab, cardRefs, lintIssues, grammarError, activeAnnotationId, activeSuggestionId, activeLintIssueId, handleCardClick, handleJumpToIssue, handleApplyFix, handleAcceptSuggestion, handleRejectSuggestion, handleSettleAllSuggestions, onAddSuggestionReply, onAddAnnotationReply, onResolveAnnotation } = useReviewState({ ydoc, stage, currentDocumentId, currentUserName, docText, lintIgnoreState, updateLintIgnoreState });
  const rawIgnoredAutocorrect = ydoc?.getMap("meta").get("ignored_autocorrect_words");
  const ignoredAutocorrectWords = Array.isArray(rawIgnoredAutocorrect)
    ? rawIgnoredAutocorrect.filter((w): w is string => typeof w === "string")
    : [];

  useEffect(() => {
    if (currentDocumentId) fetchSnapshots();
  }, [currentDocumentId, fetchSnapshots]);

  const handleCreateSnapshot = useCallback(async (label?: string) => {
    let name = label;
    if (name === undefined) {
      const answer = await showPromptDialog(t('history.dialogs.newCheckpointTitle'), t('history.dialogs.newCheckpointPrompt'));
      if (answer === null) return;
      name = answer.trim();
    }
    await createSnapshot(name);
  }, [createSnapshot, t]);

  if (!currentDocumentId || !ydoc) {
    return <div className={cn("flex flex-col h-full", className)} style={style} />;
  }

  const switchStage = (s: Stage) => { setStage(s); ydoc.getMap("meta").set("stage", s); };
  const reprCounter = lintIssues.length + suggestions.length + annotations.length;

  return (
    <div className={cn("relative h-full flex flex-col", className)} style={style}>
      <div className="px-4 pb-2 flex-1 min-h-0 flex flex-col relative overflow-hidden">
        <StageSwitcher stage={stage} reprCounter={reprCounter} onSwitch={switchStage} />

        {(stage === "write" || stage === "revise") && (
          <HistoryPanel
            stage={stage} activeVersionId={activeVersionId}
            snapshots={snapshots}
            onSetActiveVersion={setActiveVersionId}
            onRestore={handleRestoreSnap} onDelete={handleDeleteSnap}
            onClearHistory={handleClearHistory}
            onCreateSnapshot={handleCreateSnapshot}
          />
        )}

        {stage === "write" && (
          // Same room for a lifted card as the revise column; see ReviseView.
          <div className="flex-1 overflow-y-auto pt-4 px-2 -mx-2 flex flex-col gap-4 pb-24">
            {suggestions.length > 0 && (
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-[10px] font-bold theme-text-meta tracking-wider text-right uppercase">{t('revise.suggestionsHeading')}</h4>
                  <span className="text-[10px] theme-text-meta font-semibold">
                    {suggestions.length}
                  </span>
                </div>
                {suggestions.map((sug) => (
                  <SuggestionCard
                    key={sug.id}
                    suggestion={sug}
                    active={sug.id === activeSuggestionId}
                    cardRef={(el) => { cardRefs.current[sug.id] = el; }}
                    onCardClick={handleCardClick}
                    onAcceptSuggestion={handleAcceptSuggestion}
                    onRejectSuggestion={handleRejectSuggestion}
                    onAddSuggestionReply={onAddSuggestionReply}
                  />
                ))}
              </div>
            )}
            <SectionNotes activeHeading={activeHeading} outline={outline} />
          </div>
        )}

        {stage === "revise" && (
          <ReviseView
            docText={docText}
            lintIssues={lintIssues} grammarError={grammarError}
            suggestions={suggestions} annotations={annotations}
            reviewTab={reviewTab} onSetReviewTab={setReviewTab}
            lintIgnoreState={lintIgnoreState} onUpdateLintIgnore={updateLintIgnoreState}
            onJumpToIssue={handleJumpToIssue} onApplyFix={handleApplyFix}
            onCardClick={handleCardClick}
            onAcceptSuggestion={handleAcceptSuggestion} onRejectSuggestion={handleRejectSuggestion}
            onSettleAllSuggestions={handleSettleAllSuggestions}
            onResolveAnnotation={onResolveAnnotation}
            onAddSuggestionReply={onAddSuggestionReply}
            onAddAnnotationReply={onAddAnnotationReply}
            activeSuggestionId={activeSuggestionId} activeAnnotationId={activeAnnotationId}
            activeLintIssueId={activeLintIssueId}
            cardRefs={cardRefs}
            ignoredAutocorrectWords={ignoredAutocorrectWords}
          />
        )}
      </div>

      <FocusModeToggle focusMode={focusMode} focusSessionWords={focusSessionWords} wordCount={wordCount} onToggle={toggleFocusMode} />
    </div>
  );
}
