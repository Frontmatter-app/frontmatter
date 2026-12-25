import React, { useState, useMemo, useRef, useEffect, useCallback } from "react";
import { useTranslation } from "react-i18next";
import {
  ChevronDown, GitBranch, FileText, Search, X,
  BookmarkPlus, Bookmark, ArrowUp, ArrowDown, RefreshCw
} from "lucide-react";
import { cn } from "../../lib/utils";
import { SnapshotMeta } from "../../types";
import { GitCommit } from "../../git/types";
import type { UncommittedChange } from "../../git/useGitHistory";
import { showNativeContextMenu } from "../../menu/nativeContextMenu";
import { t as i18nT } from "../../i18n";

function formatRelativeTime(date: Date): string {
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHour = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHour / 24);

  if (diffSec < 60) return i18nT("history.relativeTime.justNow");
  if (diffMin < 60) return i18nT("history.relativeTime.minutesAgo", { count: diffMin });
  if (diffHour < 24) return i18nT("history.relativeTime.hoursAgo", { count: diffHour });
  if (diffDay === 1) return i18nT("history.relativeTime.yesterday");
  if (diffDay < 7) return i18nT("history.relativeTime.daysAgo", { count: diffDay });
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

interface HistoryPanelProps {
  stage: string;
  activeVersionId: string | null;
  snapshots: SnapshotMeta[];
  onSetActiveVersion: (id: string | null) => void;
  onRestore: (snapId: string) => void;
  onDelete: (snapId: string) => void;
  onClearHistory: () => void;
  onCreateSnapshot?: (label?: string) => void;
  gitCommits?: GitCommit[];
  gitCheckpoints?: GitCommit[];
  /** What is uncommitted about this document, or null when it is clean. */
  gitUncommitted?: UncommittedChange | null;
  /** Hashes of commits no remote has yet. */
  gitUnpushed?: Set<string>;
  gitAhead?: number;
  gitBehind?: number;
  gitHasRemote?: boolean;
  gitHasMore?: boolean;
  gitLoading?: boolean;
  gitError?: string | null;
  onLoadMoreGit?: () => void;
  /** Commits just this document. Absent when it cannot be committed. */
  onCommitFile?: () => void;
  /** Commits just this document and pushes to the remote. */
  onCommitAndPushFile?: () => void;
  /** Soft-resets the latest unpushed commit. */
  onUndoLastCommit?: () => void;
  onRestoreFromGit?: (commitHash: string) => void;
  onSync?: () => void;
  isSyncing?: boolean;
  isGitRepo?: boolean;
  onInitializeGit?: () => void;
}

interface HistoryEntry {
  id: string;
  type: "local" | "git" | "checkpoint";
  label: string;
  sublabel: string;
  date: Date;
  isoDate: string;
  wordCount?: number | null;
  shortHash?: string;
  unpushed?: boolean;
  author?: string;
  data: SnapshotMeta | GitCommit;
}

export function HistoryPanel({
  stage, activeVersionId, snapshots,
  onSetActiveVersion, onRestore, onDelete, onClearHistory,
  onCreateSnapshot,
  gitCommits = [],
  gitCheckpoints = [],
  gitUncommitted = null,
  gitUnpushed,
  gitAhead = 0,
  gitBehind = 0,
  gitHasRemote = false,
  gitHasMore = false,
  gitLoading = false,
  gitError = null,
  onLoadMoreGit,
  onCommitFile,
  onCommitAndPushFile,
  onUndoLastCommit,
  onRestoreFromGit,
  onSync,
  isSyncing = false,
  isGitRepo = false,
  onInitializeGit,
}: HistoryPanelProps) {
  const { t } = useTranslation();
  const [showHistory, setShowHistory] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const rootRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!showHistory) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setShowHistory(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowHistory(false);
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [showHistory]);

  if (stage !== "write" && stage !== "revise") return null;

  // Documents in a git workspace use pure Git history (Checkpoints + Commits).
  // Local SQLite snapshots are retired for git files and only shown for cloud/virtual docs.
  const isGitTracked = isGitRepo || gitCommits.length > 0 || gitCheckpoints.length > 0 || !!gitUncommitted;

  // ── Build merged history ──────────────────────────────────────────────────
  const localEntries = useMemo<HistoryEntry[]>(() => {
    if (isGitTracked) return [];
    return snapshots.map((snap, i) => ({
      id: snap.id,
      type: "local" as const,
      label: snap.label || t("history.versionNumber", { number: snapshots.length - i }),
      sublabel: `${formatRelativeTime(new Date(snap.created_at))}${snap.author ? ` · ${snap.author}` : ""}`,
      date: new Date(snap.created_at),
      isoDate: snap.created_at,
      wordCount: snap.word_count,
      author: snap.author,
      data: snap,
    }));
  }, [snapshots, isGitTracked, t]);

  const checkpointEntries = useMemo<HistoryEntry[]>(() =>
    gitCheckpoints.map(cp => ({
      id: cp.hash,
      type: "checkpoint" as const,
      label: cp.message?.replace(/^checkpoint:\s*/i, "") || t("history.manualCheckpoint"),
      sublabel: `${t("history.checkpoint")} · ${formatRelativeTime(new Date(cp.date))}`,
      date: new Date(cp.date),
      isoDate: cp.date,
      shortHash: cp.shortHash,
      author: cp.author,
      data: cp,
    })),
    [gitCheckpoints, t]
  );

  const gitEntries = useMemo<HistoryEntry[]>(() =>
    gitCommits.map(commit => ({
      id: commit.hash,
      type: "git" as const,
      label: commit.message,
      sublabel: `${commit.author} · ${formatRelativeTime(new Date(commit.date))}`,
      date: new Date(commit.date),
      isoDate: commit.date,
      shortHash: commit.shortHash,
      unpushed: gitUnpushed?.has(commit.hash) ?? false,
      author: commit.author,
      data: commit,
    })),
    [gitCommits, gitUnpushed]
  );

  const unpushedCount = useMemo(
    () => gitCommits.filter(c => gitUnpushed?.has(c.hash)).length,
    [gitCommits, gitUnpushed]
  );

  const mergedHistory = useMemo(() => {
    return [...checkpointEntries, ...localEntries, ...gitEntries].sort(
      (a, b) => b.date.getTime() - a.date.getTime()
    );
  }, [checkpointEntries, localEntries, gitEntries]);

  const selectedEntry = activeVersionId === null ? null : mergedHistory.find(e => e.id === activeVersionId);
  const hasHistory = mergedHistory.length > 0;

  const filteredLocal = useMemo(() => {
    if (!searchQuery.trim()) return localEntries;
    const q = searchQuery.toLowerCase();
    return localEntries.filter(e => e.label.toLowerCase().includes(q) || e.sublabel.toLowerCase().includes(q));
  }, [localEntries, searchQuery]);

  const filteredCheckpoints = useMemo(() => {
    if (!searchQuery.trim()) return checkpointEntries;
    const q = searchQuery.toLowerCase();
    return checkpointEntries.filter(e => e.label.toLowerCase().includes(q) || e.sublabel.toLowerCase().includes(q));
  }, [checkpointEntries, searchQuery]);

  const filteredGit = useMemo(() => {
    if (!searchQuery.trim()) return gitEntries;
    const q = searchQuery.toLowerCase();
    return gitEntries.filter(e => e.label.toLowerCase().includes(q) || e.sublabel.toLowerCase().includes(q));
  }, [gitEntries, searchQuery]);

  const filteredHistory = useMemo(
    () => [...filteredCheckpoints, ...filteredGit, ...filteredLocal],
    [filteredCheckpoints, filteredGit, filteredLocal]
  );

  useEffect(() => { setSelectedIndex(-1); }, [searchQuery, showHistory]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (!showHistory) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex(prev => {
        const next = Math.min(prev + 1, filteredHistory.length - 1);
        const items = listRef.current?.querySelectorAll("[data-history-item]");
        items?.[next]?.scrollIntoView({ block: "nearest" });
        return next;
      });
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex(prev => {
        const next = Math.max(prev - 1, 0);
        const items = listRef.current?.querySelectorAll("[data-history-item]");
        items?.[next]?.scrollIntoView({ block: "nearest" });
        return next;
      });
    } else if (e.key === "Enter" && selectedIndex >= 0 && selectedIndex < filteredHistory.length) {
      e.preventDefault();
      const entry = filteredHistory[selectedIndex];
      onSetActiveVersion(entry.id);
      setShowHistory(false);
    } else if (e.key === "Escape") {
      setShowHistory(false);
    }
  }, [showHistory, filteredHistory, selectedIndex, onSetActiveVersion]);

  const renderEntry = (entry: HistoryEntry, idx: number) => {
    const isActive = activeVersionId === entry.id;
    const isHighlighted = selectedIndex === idx;
    return (
      <div
        key={entry.id}
        data-history-item
        onClick={() => {
          setSelectedIndex(idx);
          onSetActiveVersion(entry.id);
          setShowHistory(false);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const pos = { x: e.clientX, y: e.clientY };
          if (entry.type === "local") {
            void showNativeContextMenu([
              {
                id: `history_restore_${entry.id}`,
                label: t("history.contextMenu.restoreVersion"),
                onSelect: () => onRestore(entry.id),
              },
              {
                id: `history_delete_${entry.id}`,
                label: t("history.contextMenu.deleteVersion"),
                danger: true,
                onSelect: () => onDelete(entry.id),
              },
              { divider: true },
              {
                id: `history_clear_all`,
                label: t("history.contextMenu.clearAllHistory"),
                danger: true,
                onSelect: () => onClearHistory(),
              },
            ], pos);
          } else if (entry.type === "checkpoint" || entry.type === "git") {
            const isLatestUnpushedCommit =
              entry.type === "git" &&
              entry.unpushed &&
              gitCommits[0]?.hash === entry.id &&
              !!onUndoLastCommit;
            void showNativeContextMenu([
              {
                id: `history_restore_git_${entry.id}`,
                label: entry.type === "checkpoint" ? t("history.contextMenu.restoreCheckpoint") : t("history.contextMenu.restoreFromCommit"),
                onSelect: () => onRestoreFromGit?.(entry.id),
              },
              ...(isLatestUnpushedCommit
                ? [
                    { divider: true as const },
                    {
                      id: `history_undo_commit_${entry.id}`,
                      label: t("history.contextMenu.undoLastCommit"),
                      danger: true,
                      onSelect: () => onUndoLastCommit(),
                    },
                  ]
                : []),
            ], pos);
          }
        }}
        className="px-3 py-2 text-xs border-b last:border-b-0 cursor-pointer select-none text-right flex items-start justify-end gap-2 transition"
        style={{
          borderColor: "var(--editor-fenced-code-border)",
          backgroundColor: isActive || isHighlighted ? "var(--editor-secondary-bg)" : "transparent",
          color: isActive ? "var(--editor-caret-color)" : "var(--editor-text-color)",
        }}
        onMouseEnter={() => setSelectedIndex(idx)}
        onMouseLeave={() => setSelectedIndex(-1)}
        title={entry.isoDate}
      >
        <div className="flex-1 min-w-0">
          <div className="font-medium truncate">{entry.label}</div>
          <div className="flex items-center justify-end gap-1.5 mt-0.5 flex-wrap">
            {entry.type === "local" && entry.wordCount != null && (
              <span
                className="text-[9px] font-medium px-1 py-0.5 rounded"
                style={{
                  background: "var(--editor-secondary-bg)",
                  color: "var(--editor-deleted-text-color)",
                }}
              >
                {t("history.wordCountShort", { count: entry.wordCount })}
              </span>
            )}
            {entry.type === "checkpoint" && entry.shortHash && (
              <span
                className="text-[9px] font-mono font-medium px-1 py-0.5 rounded"
                style={{
                  background: "var(--editor-success-bg)",
                  color: "var(--editor-success)",
                }}
              >
                cp {entry.shortHash}
              </span>
            )}
            {entry.type === "git" && entry.shortHash && (
              <span
                className="text-[9px] font-mono font-medium px-1 py-0.5 rounded"
                style={{
                  background: "var(--editor-accent-bg)",
                  color: "var(--editor-accent)",
                }}
              >
                {entry.shortHash}
              </span>
            )}
            {entry.type === "git" && entry.unpushed && (
              <span
                className="text-[9px] font-medium px-1 py-0.5 rounded"
                title={t("history.notPushedTooltip")}
                style={{ background: "var(--editor-warning-bg)", color: "var(--editor-warning)" }}
              >
                {t("history.unpushed")}
              </span>
            )}
            <span className="text-[10px]" style={{ color: "var(--editor-deleted-text-color)" }}>
              {entry.sublabel}
            </span>
          </div>
        </div>
        <div className="flex-shrink-0 mt-0.5">
          {entry.type === "checkpoint" ? (
            <Bookmark className="w-3 h-3" style={{ color: "var(--editor-success)" }} />
          ) : entry.type === "git" ? (
            <GitBranch className="w-3 h-3" style={{ color: "var(--editor-accent)" }} />
          ) : (
            <FileText className="w-3 h-3" style={{ color: "var(--editor-caret-color)" }} />
          )}
        </div>
      </div>
    );
  };

  const hasSyncActivity = gitAhead > 0 || gitBehind > 0 || unpushedCount > 0;
  const showSyncButton = Boolean(onSync && (gitHasRemote || hasSyncActivity));

  return (
    <div ref={rootRef} className="flex flex-col gap-1.5 mb-6 relative" style={{ color: "var(--editor-text-color)" }}>
      {/* Header with Title and Sync Indicator */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          {showSyncButton && onSync && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onSync(); }}
              disabled={isSyncing}
              title={
                hasSyncActivity
                  ? t("history.syncActivityTooltip", { behind: gitBehind, ahead: gitAhead || unpushedCount })
                  : t("history.syncTooltip")
              }
              className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium theme-bg-accent-soft theme-text-accent theme-hover-bg-accent-soft transition cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={cn("w-2.5 h-2.5", isSyncing && "animate-spin")} />
              {!hasSyncActivity && <span>{t("history.sync")}</span>}
              {gitBehind > 0 && (
                <span className="flex items-center theme-text-primary"><ArrowDown className="w-2.5 h-2.5 mr-0.5" />{gitBehind}</span>
              )}
              {(gitAhead > 0 || unpushedCount > 0) && (
                <span className="flex items-center theme-text-accent"><ArrowUp className="w-2.5 h-2.5 mr-0.5" />{gitAhead || unpushedCount}</span>
              )}
            </button>
          )}
        </div>
        <h4 className="text-[10px] font-bold tracking-wider text-right" style={{ color: "var(--editor-deleted-text-color)" }}>
          {t("history.title")}
        </h4>
      </div>

      {/* Trigger button */}
      <button
        type="button"
        onClick={() => {
          const next = !showHistory;
          setShowHistory(next);
          if (next) setTimeout(() => searchInputRef.current?.focus(), 50);
        }}
        className="flex items-center justify-end gap-1.5 w-full px-2.5 py-1.5 text-xs font-medium rounded-md transition cursor-pointer"
        style={{
          color: "var(--editor-text-color)",
          backgroundColor: showHistory ? "var(--editor-secondary-bg)" : "transparent",
          border: "1px solid transparent",
        }}
        onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = "var(--editor-secondary-bg)"; }}
        onMouseLeave={(e) => { if (!showHistory) e.currentTarget.style.backgroundColor = "transparent"; }}
      >
        {gitUncommitted && (
          <span
            className="w-1.5 h-1.5 rounded-full flex-shrink-0 theme-bg-warning"
            title={t("history.uncommittedChangesDot")}
          />
        )}
        <span
          className={cn("text-right truncate", activeVersionId ? "font-semibold" : "")}
          style={{ color: activeVersionId ? "var(--editor-caret-color)" : undefined }}
        >
          {activeVersionId === "HEAD"
            ? t("history.uncommittedVsHead")
            : selectedEntry
              ? selectedEntry.label
              : t("history.latestVersion")}
        </span>
        <ChevronDown
          className={cn("w-3.5 h-3.5 transition-transform flex-shrink-0", showHistory && "rotate-180")}
          style={{ color: "var(--editor-deleted-text-color)" }}
        />
      </button>

      {/* Dropdown */}
      {showHistory && (
        <div
          className="absolute top-full left-0 right-0 mt-1 rounded-xl shadow-xl z-20 max-h-80 flex flex-col border overflow-hidden"
          style={{
            backgroundColor: "var(--editor-bg-color)",
            borderColor: "var(--editor-fenced-code-border)",
            color: "var(--editor-text-color)",
          }}
          onKeyDown={handleKeyDown}
        >
          {/* Search & Checkpoint creation */}
          <div
            className="px-2 py-1.5 border-b flex items-center gap-1.5"
            style={{ borderColor: "var(--editor-fenced-code-border)" }}
          >
            <Search className="w-3 h-3 flex-shrink-0" style={{ color: "var(--editor-deleted-text-color)" }} />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t("history.searchPlaceholder")}
              className="flex-1 min-w-0 text-xs bg-transparent border-none outline-none"
              style={{ color: "var(--editor-text-color)" }}
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="flex-shrink-0 p-0.5 rounded transition cursor-pointer"
                style={{ color: "var(--editor-deleted-text-color)" }}
                onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = "var(--editor-secondary-bg)"; }}
                onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = "transparent"; }}
              >
                <X className="w-3 h-3" />
              </button>
            )}
            {onInitializeGit && !isGitRepo && (
              <button
                type="button"
                onClick={() => { void onInitializeGit(); }}
                title={t("history.initializeGitTooltip")}
                className="flex-shrink-0 flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium transition cursor-pointer"
                style={{ color: "var(--editor-caret-color)" }}
                onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = "var(--editor-secondary-bg)"; }}
                onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = "transparent"; }}
              >
                {t("history.initializeGit")}
              </button>
            )}
            {onCreateSnapshot && (
              <button
                type="button"
                onClick={() => { void onCreateSnapshot(); }}
                title={t("history.checkpointTooltip")}
                className="flex-shrink-0 flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium transition cursor-pointer"
                style={{ color: "var(--editor-caret-color)" }}
                onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = "var(--editor-secondary-bg)"; }}
                onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = "transparent"; }}
              >
                <BookmarkPlus className="w-3 h-3" /> {t("history.checkpoint")}
              </button>
            )}
          </div>

          {/* List */}
          <div ref={listRef} className="overflow-y-auto flex-1 max-h-60">
            {!hasHistory && !searchQuery && !gitUncommitted && (
              <div className="px-3 py-4 text-[10px] text-right" style={{ color: "var(--editor-deleted-text-color)" }}>
                <div className="font-medium mb-1">{t("history.noHistoryYet")}</div>
                <div className="opacity-70">
                  {isGitTracked
                    ? t("history.noCommitsOrCheckpoints")
                    : onCreateSnapshot
                      ? t("history.versionsSavedAutomaticallyWithCheckpoint")
                      : t("history.versionsSavedAutomatically")}
                </div>
              </div>
            )}

            {/* Latest Version (always shown) */}
            <div
              onClick={() => { onSetActiveVersion(null); setShowHistory(false); }}
              data-history-item
              className="px-3 py-2 text-xs border-b cursor-pointer font-semibold text-right transition"
              style={{
                borderColor: "var(--editor-fenced-code-border)",
                backgroundColor: activeVersionId === null ? "var(--editor-secondary-bg)" : "transparent",
                color: activeVersionId === null ? "var(--editor-caret-color)" : "var(--editor-text-color)",
              }}
              onMouseEnter={(e) => { if (activeVersionId !== null) e.currentTarget.style.backgroundColor = "var(--editor-secondary-bg)"; }}
              onMouseLeave={(e) => { if (activeVersionId !== null) e.currentTarget.style.backgroundColor = "transparent"; }}
            >
              <div className="font-medium">{t("history.latestVersionCurrent")}</div>
              <div className="text-[10px] mt-0.5 opacity-60">{t("history.currentDocumentState")}</div>
            </div>

            {/* Uncommitted changes: click to view live diff vs HEAD */}
            {gitUncommitted && (
              <div
                onClick={() => { onSetActiveVersion("HEAD"); setShowHistory(false); }}
                className="px-3 py-2 text-xs border-b flex items-center justify-between gap-2 text-right cursor-pointer transition select-none"
                style={{
                  borderColor: "var(--editor-fenced-code-border)",
                  backgroundColor: activeVersionId === "HEAD" ? "var(--editor-secondary-bg)" : "transparent",
                }}
              >
                <div className="flex items-center gap-1 flex-shrink-0">
                  {onCommitFile && (
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); setShowHistory(false); onCommitFile(); }}
                      title={t("history.commitTooltip")}
                      className="px-2 py-1 rounded text-[10px] font-semibold transition cursor-pointer hover:opacity-85"
                      style={{ background: "var(--editor-accent-bg)", color: "var(--editor-accent)" }}
                    >
                      {t("history.commit")}
                    </button>
                  )}
                  {onCommitAndPushFile && (
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); setShowHistory(false); onCommitAndPushFile(); }}
                      title={t("history.pushTooltip")}
                      className="px-2 py-1 rounded text-[10px] font-semibold transition cursor-pointer hover:opacity-85"
                      style={{ background: "var(--editor-success-bg)", color: "var(--editor-success)" }}
                    >
                      {t("history.push")}
                    </button>
                  )}
                </div>
                <div className="min-w-0">
                  <div className="font-medium truncate flex items-center justify-end gap-1.5">
                    <span
                      className="text-[9px] font-medium px-1 py-0.2 rounded"
                      style={{ background: "var(--editor-warning-bg)", color: "var(--editor-warning)" }}
                    >{t("history.diffVsHead")}</span>
                    <span>{t("history.uncommittedChanges")}</span>
                  </div>
                  <div className="text-[10px] mt-0.5" style={{ color: "var(--editor-deleted-text-color)" }}>
                    {gitUncommitted.isNew ? t("history.newFile") : t("history.modified")}
                    {" · "}
                    {gitUncommitted.staged && gitUncommitted.unstaged ? t("history.partlyStaged") : gitUncommitted.staged ? t("history.staged") : t("history.notStaged")}
                  </div>
                </div>
              </div>
            )}

            {/* Checkpoints section */}
            {filteredCheckpoints.length > 0 && (
              <>
                <div
                  className="px-3 py-1 text-[9px] font-bold uppercase tracking-wider border-b flex items-center justify-end gap-1"
                  style={{
                    borderColor: "var(--editor-fenced-code-border)",
                    backgroundColor: "var(--editor-secondary-bg)",
                    color: "var(--editor-success)",
                  }}
                >
                  <Bookmark className="w-2.5 h-2.5" />
                  {t("history.checkpointsHeading")}
                </div>
                {filteredCheckpoints.map((entry, idx) => renderEntry(entry, idx))}
              </>
            )}

            {/* Git Commits section */}
            {(filteredGit.length > 0 || gitError) && (
              <>
                <div
                  className="px-3 py-1 text-[9px] font-bold uppercase tracking-wider border-b flex items-center justify-end gap-1.5"
                  style={{
                    borderColor: "var(--editor-fenced-code-border)",
                    backgroundColor: "var(--editor-secondary-bg)",
                    color: "var(--editor-caret-color)",
                  }}
                >
                  {gitBehind > 0 && (
                    <span className="flex items-center normal-case" title={t("history.commitsToPull", { count: gitBehind })}>
                      <ArrowDown className="w-2.5 h-2.5" />{gitBehind}
                    </span>
                  )}
                  {gitAhead > 0 && (
                    <span className="flex items-center normal-case" title={t("history.commitsToPush", { count: gitAhead })}>
                      <ArrowUp className="w-2.5 h-2.5" />{gitAhead}
                    </span>
                  )}
                  {unpushedCount > 0 && gitAhead === 0 && (
                    <span className="normal-case">{t("history.unpushedCount", { count: unpushedCount })}</span>
                  )}
                  <GitBranch className="w-2.5 h-2.5" />
                  {t("history.gitCommitsHeading")}
                </div>
                {gitError && (
                  <div
                    className="px-3 py-1.5 text-[10px] text-right border-b"
                    style={{ color: "var(--editor-deleted-strike-color)", borderColor: "var(--editor-fenced-code-border)" }}
                  >
                    {t("history.couldNotReadGitHistory", { error: gitError })}
                  </div>
                )}
                {filteredGit.map((entry, idx) => renderEntry(entry, filteredCheckpoints.length + idx))}
                {gitHasMore && !searchQuery && onLoadMoreGit && (
                  <button
                    type="button"
                    onClick={onLoadMoreGit}
                    disabled={gitLoading}
                    className="w-full px-3 py-1.5 text-[10px] font-medium border-b transition disabled:opacity-50 cursor-pointer"
                    style={{ color: "var(--editor-caret-color)", borderColor: "var(--editor-fenced-code-border)" }}
                  >
                    {gitLoading ? t("common.loading") : t("history.loadOlderCommits")}
                  </button>
                )}
              </>
            )}

            {/* Local Snapshots section — only for cloud or virtual documents without Git */}
            {!isGitTracked && filteredLocal.length > 0 && (
              <>
                <div
                  className="px-3 py-1 text-[9px] font-bold uppercase tracking-wider border-b flex items-center justify-end gap-1"
                  style={{
                    borderColor: "var(--editor-fenced-code-border)",
                    backgroundColor: "var(--editor-secondary-bg)",
                    color: "var(--editor-caret-color)",
                  }}
                >
                  <FileText className="w-2.5 h-2.5" />
                  {t("history.localSnapshotsHeading")}
                </div>
                {filteredLocal.map((entry, idx) => renderEntry(entry, filteredCheckpoints.length + filteredGit.length + idx))}
              </>
            )}

            {/* Empty search result */}
            {searchQuery && filteredHistory.length === 0 && (
              <div className="px-3 py-3 text-[10px] text-right" style={{ color: "var(--editor-deleted-text-color)" }}>
                {t("history.noMatchingEntries")}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
