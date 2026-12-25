import React, { useEffect, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useWorkspace } from "../workspace/WorkspaceProvider";
import { Stage } from "../types";
import { cn } from "../lib/utils";
import { useWordCount } from "../hooks/useWordCount";
import { useOutline } from "../hooks/useOutline";
import { SuggestionCard, ReviseView } from "./rightSidebar/ReviseView";
import { useSidebarContext } from "./SidebarContext";
import { guardRepoAuth, guardRepoPermission } from "../permissions/permissionGuards";
import { showAlertDialog, showConfirmDialog, showPromptDialog } from "../lib/tauriDialog";
import { StageSwitcher } from "./rightSidebar/StageSwitcher";
import { HistoryPanel } from "./rightSidebar/HistoryPanel";
import { SectionNotes } from "./rightSidebar/SectionNotes";
import { FocusModeToggle } from "./rightSidebar/FocusModeToggle";
import { useYjsDocument } from "./rightSidebar/useYjsDocument";
import { useFocusSession } from "./rightSidebar/useFocusSession";
import { useSnapshotHistory } from "./rightSidebar/useSnapshotHistory";
import { useReviewState } from "./rightSidebar/useReviewState";
import { useGitHistory } from "../git/useGitHistory";
import { commitFile, createCheckpoint, initialize as gitInitialize, sync as gitSync, undoCommit as gitUndoCommit } from "../git/gitController";
import { useGitStore } from "../git/gitStore";
import { checkpointBeforeRestore, replaceTextMinimally } from "../yjs/restoreText";

export function RightSidebar({ className, style }: { className?: string; style?: React.CSSProperties }) {
  const { t } = useTranslation();
  const { currentDocumentId, activeHeading, activeVersionId, setActiveVersionId, documents, workspacePath } = useWorkspace();
  const { user, isRepoContext, isAdmin, currentUserName, perms } = useSidebarContext();
  const { ydoc, stage, setStage, docText, focusMode, setFocusMode, lintIgnoreState, updateLintIgnoreState } = useYjsDocument(currentDocumentId);
  const wordCount = useWordCount(ydoc);
  const outline = useOutline(ydoc ? ydoc.getText("draft") : null);
  const { focusSessionWords, toggleFocusMode } = useFocusSession({ wordCount, focusMode, setFocusMode, ydoc, currentDocumentId });
  const { snapshots, fetchSnapshots, createSnapshot, handleRestoreSnap, handleDeleteSnap, handleClearHistory } = useSnapshotHistory({ currentDocumentId, activeVersionId, setActiveVersionId, ydoc, currentUserName });
  const currentDoc = documents.find(d => d.id === currentDocumentId);
  const currentDocPath = currentDoc?.file_path || null;
  const git = useGitHistory(workspacePath, currentDocPath);
  const { restoreFromCommit } = git;
  const gitStore = useGitStore();
  const isSyncing = gitStore.isPulling || gitStore.isPushing || gitStore.isFetching;
  const { annotations, suggestions, reviewTab, setReviewTab, cardRefs, lintIssues, grammarError, activeAnnotationId, activeSuggestionId, activeLintIssueId, handleCardClick, handleJumpToIssue, handleApplyFix, handleAcceptSuggestion, handleRejectSuggestion, handleSettleAllSuggestions, onAddSuggestionReply, onAddAnnotationReply, onResolveAnnotation } = useReviewState({ ydoc, stage, currentDocumentId, currentUserName, docText, lintIgnoreState, updateLintIgnoreState });
  const rawIgnoredAutocorrect = ydoc?.getMap("meta").get("ignored_autocorrect_words");
  const ignoredAutocorrectWords = Array.isArray(rawIgnoredAutocorrect)
    ? rawIgnoredAutocorrect.filter((w): w is string => typeof w === "string")
    : [];

  const isGitRepo = gitStore.repoStatus === 'repo' && !!currentDocPath;

  useEffect(() => {
    if (currentDocumentId && !isGitRepo) fetchSnapshots();
  }, [currentDocumentId, isGitRepo]);

  const canWrite = isAdmin || (!isRepoContext || perms.canWriteFile());

  const handleRestoreFromGit = useCallback(async (commitHash: string) => {
    if (!(await guardRepoAuth(isRepoContext, user, 'restore from git history'))) return;
    if (!canWrite) { showAlertDialog(t('common.permissionDenied'), t('history.dialogs.noRestorePermission')); return; }
    if (!ydoc || !currentDocumentId) return;

    const confirmed = await showConfirmDialog(
      t('history.dialogs.restoreCommitTitle'),
      t('history.dialogs.restoreCommitMessage'),
    );
    if (!confirmed) return;

    const content = await restoreFromCommit(commitHash);
    if (content === null) return;

    // The safety net comes before the edit: a restore that cannot be undone is
    // the thing this guards against. For git-tracked documents, save a git
    // checkpoint so it actually appears in the History panel (SQLite snapshots
    // are hidden for git files).
    if (isGitRepo && currentDocPath) {
      const saved = await createCheckpoint(currentDocPath, `Before restoring ${commitHash.slice(0, 7)}`);
      if (!saved) {
        const proceed = await showConfirmDialog(
          t('history.dialogs.restoreWithoutCheckpointTitle'),
          t('history.dialogs.restoreWithoutCheckpointMessage'),
        );
        if (!proceed) return;
      }
    } else {
      const saved = await checkpointBeforeRestore(ydoc, currentDocumentId, `Before restoring ${commitHash.slice(0, 7)}`, currentUserName);
      if (!saved) return;
      await fetchSnapshots();
    }

    ydoc.transact(() => {
      replaceTextMinimally(ydoc.getText('markdown'), content);
    }, 'git-restore');
  }, [ydoc, currentDocumentId, restoreFromCommit, isRepoContext, user, canWrite, currentUserName, isGitRepo, currentDocPath, fetchSnapshots, t]);

  const handleCommitFile = useCallback(async (pushAfter = false) => {
    if (!currentDocPath) return;
    if (!(await guardRepoAuth(isRepoContext, user, 'commit'))) return;
    if (!canWrite || !(isAdmin || !isRepoContext || perms.gitCommit)) {
      showAlertDialog(t('common.permissionDenied'), t('history.dialogs.noCommitPermission'));
      return;
    }
    const title = currentDoc?.title || 'document';
    const dialogTitle = pushAfter ? t('history.dialogs.commitAndPushTitle') : t('history.dialogs.commitDocumentTitle');
    const message = await showPromptDialog(dialogTitle, t('history.dialogs.commitMessagePrompt'), `Update ${title}`);
    if (message === null || !message.trim()) return;
    await commitFile(currentDocPath, message, { push: pushAfter });
  }, [currentDocPath, currentDoc, isRepoContext, user, canWrite, isAdmin, perms, t]);

  const handleUndoCommit = useCallback(async () => {
    if (!(await guardRepoAuth(isRepoContext, user, 'undo commit'))) return;
    if (!canWrite || !(isAdmin || !isRepoContext || perms.gitCommit)) {
      showAlertDialog(t('common.permissionDenied'), t('history.dialogs.noUndoCommitPermission'));
      return;
    }
    const confirmed = await showConfirmDialog(
      t('history.dialogs.undoCommitTitle'),
      t('history.dialogs.undoCommitMessage'),
    );
    if (!confirmed) return;
    await gitUndoCommit();
  }, [isRepoContext, user, canWrite, isAdmin, perms, t]);

  const guardedCreateSnapshot = useCallback(async (label?: string) => {
    if (!(await guardRepoAuth(isRepoContext, user, 'create snapshots'))) return;
    if (!canWrite) { showAlertDialog(t('common.permissionDenied'), t('history.dialogs.noCreateSnapshotPermission')); return; }

    let name = label;
    if (name === undefined) {
      // Matches the checkpoint prompt in the left sidebar. A dismissed prompt
      // returns null; an empty string is a deliberate "no name", and still
      // marks the version as one a person asked for.
      const answer = await showPromptDialog(t('history.dialogs.newCheckpointTitle'), t('history.dialogs.newCheckpointPrompt'));
      if (answer === null) return;
      name = answer.trim();
    }
    if (isGitRepo && currentDocPath) {
      await createCheckpoint(currentDocPath, name || undefined);
    } else {
      await createSnapshot(name);
    }
  }, [createSnapshot, isRepoContext, user, canWrite, isGitRepo, currentDocPath, t]);

  const guardedRestoreSnap = useCallback(async (snapId: string) => {
    if (!canWrite) { showAlertDialog(t('common.permissionDenied'), t('history.dialogs.noRestoreSnapshotPermission')); return; }
    await handleRestoreSnap(snapId);
  }, [handleRestoreSnap, canWrite, t]);

  const guardedDeleteSnap = useCallback(async (snapId: string) => {
    if (!canWrite) { showAlertDialog(t('common.permissionDenied'), t('history.dialogs.noDeleteSnapshotPermission')); return; }
    await handleDeleteSnap(snapId);
  }, [handleDeleteSnap, canWrite, t]);

  const guardedClearHistory = useCallback(async () => {
    if (!canWrite) { showAlertDialog(t('common.permissionDenied'), t('history.dialogs.noClearHistoryPermission')); return; }
    await handleClearHistory();
  }, [handleClearHistory, canWrite, t]);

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
            snapshots={isGitRepo ? [] : snapshots}
            isGitRepo={isGitRepo}
            onSetActiveVersion={setActiveVersionId}
            onRestore={guardedRestoreSnap} onDelete={guardedDeleteSnap}
            onClearHistory={guardedClearHistory}
            onCreateSnapshot={guardedCreateSnapshot}
            gitCommits={git.commits}
            gitCheckpoints={git.checkpoints}
            gitUncommitted={git.uncommitted}
            gitUnpushed={git.unpushed}
            gitAhead={git.ahead}
            gitBehind={git.behind}
            gitHasMore={git.hasMore}
            gitLoading={git.loading}
            gitError={git.error}
            onLoadMoreGit={git.loadMore}
            onCommitFile={currentDocPath ? () => { void handleCommitFile(false); } : undefined}
            onCommitAndPushFile={currentDocPath && gitStore.remoteExists ? () => { void handleCommitFile(true); } : undefined}
            onUndoLastCommit={handleUndoCommit}
            gitHasRemote={gitStore.remoteExists}
            onRestoreFromGit={handleRestoreFromGit}
            onSync={() => { void gitSync(); }}
            isSyncing={isSyncing}
            onInitializeGit={gitStore.repoStatus === 'not-repo' ? () => { void gitInitialize(); } : undefined}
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
