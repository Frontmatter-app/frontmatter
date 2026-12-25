import React, { useState, useMemo, useRef, useEffect, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, FileText, Search, X, BookmarkPlus } from "lucide-react";
import { cn } from "../../lib/utils";
import { SnapshotMeta } from "../../types";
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
}

interface HistoryEntry {
  id: string;
  label: string;
  sublabel: string;
  date: Date;
  isoDate: string;
  wordCount?: number | null;
}

export function HistoryPanel({
  stage,
  activeVersionId,
  snapshots,
  onSetActiveVersion,
  onRestore,
  onDelete,
  onClearHistory,
  onCreateSnapshot,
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

  const entries = useMemo<HistoryEntry[]>(() => {
    return snapshots
      .map((snap, i) => ({
        id: snap.id,
        label: snap.label || t("history.versionNumber", { number: snapshots.length - i }),
        sublabel: `${formatRelativeTime(new Date(snap.created_at))}${snap.author ? ` · ${snap.author}` : ""}`,
        date: new Date(snap.created_at),
        isoDate: snap.created_at,
        wordCount: snap.word_count,
      }))
      .sort((a, b) => b.date.getTime() - a.date.getTime());
  }, [snapshots, t]);

  const filteredEntries = useMemo(() => {
    if (!searchQuery.trim()) return entries;
    const q = searchQuery.toLowerCase();
    return entries.filter((e) => e.label.toLowerCase().includes(q) || e.sublabel.toLowerCase().includes(q));
  }, [entries, searchQuery]);

  useEffect(() => {
    setSelectedIndex(-1);
  }, [searchQuery, showHistory]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (!showHistory) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIndex((prev) => {
          const next = Math.min(prev + 1, filteredEntries.length - 1);
          const items = listRef.current?.querySelectorAll("[data-history-item]");
          items?.[next]?.scrollIntoView({ block: "nearest" });
          return next;
        });
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex((prev) => {
          const next = Math.max(prev - 1, 0);
          const items = listRef.current?.querySelectorAll("[data-history-item]");
          items?.[next]?.scrollIntoView({ block: "nearest" });
          return next;
        });
      } else if (e.key === "Enter" && selectedIndex >= 0 && selectedIndex < filteredEntries.length) {
        e.preventDefault();
        const entry = filteredEntries[selectedIndex];
        onSetActiveVersion(entry.id);
        setShowHistory(false);
      } else if (e.key === "Escape") {
        setShowHistory(false);
      }
    },
    [showHistory, filteredEntries, selectedIndex, onSetActiveVersion],
  );

  if (stage !== "write" && stage !== "revise") return null;

  const selectedEntry = activeVersionId === null ? null : entries.find((e) => e.id === activeVersionId);
  const hasHistory = entries.length > 0;

  return (
    <div ref={rootRef} className="flex flex-col gap-1.5 mb-6 relative" style={{ color: "var(--editor-text-color)" }}>
      <div className="flex items-center justify-end">
        <h4 className="text-[10px] font-bold tracking-wider text-right" style={{ color: "var(--editor-deleted-text-color)" }}>
          {t("history.title")}
        </h4>
      </div>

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
        onMouseEnter={(e) => {
          e.currentTarget.style.backgroundColor = "var(--editor-secondary-bg)";
        }}
        onMouseLeave={(e) => {
          if (!showHistory) e.currentTarget.style.backgroundColor = "transparent";
        }}
      >
        <span
          className={cn("text-right truncate", activeVersionId ? "font-semibold" : "")}
          style={{ color: activeVersionId ? "var(--editor-caret-color)" : undefined }}
        >
          {selectedEntry ? selectedEntry.label : t("history.latestVersion")}
        </span>
        <ChevronDown
          className={cn("w-3.5 h-3.5 transition-transform flex-shrink-0", showHistory && "rotate-180")}
          style={{ color: "var(--editor-deleted-text-color)" }}
        />
      </button>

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
                onMouseEnter={(e) => {
                  e.currentTarget.style.backgroundColor = "var(--editor-secondary-bg)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.backgroundColor = "transparent";
                }}
              >
                <X className="w-3 h-3" />
              </button>
            )}
            {onCreateSnapshot && (
              <button
                type="button"
                onClick={() => {
                  void onCreateSnapshot();
                }}
                title={t("history.checkpointTooltip")}
                className="flex-shrink-0 flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium transition cursor-pointer"
                style={{ color: "var(--editor-caret-color)" }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.backgroundColor = "var(--editor-secondary-bg)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.backgroundColor = "transparent";
                }}
              >
                <BookmarkPlus className="w-3 h-3" /> {t("history.checkpoint")}
              </button>
            )}
          </div>

          <div ref={listRef} className="overflow-y-auto flex-1 max-h-60">
            {!hasHistory && !searchQuery && (
              <div className="px-3 py-4 text-[10px] text-right" style={{ color: "var(--editor-deleted-text-color)" }}>
                <div className="font-medium mb-1">{t("history.noHistoryYet")}</div>
                <div className="opacity-70">
                  {onCreateSnapshot
                    ? t("history.versionsSavedAutomaticallyWithCheckpoint")
                    : t("history.versionsSavedAutomatically")}
                </div>
              </div>
            )}

            <div
              onClick={() => {
                onSetActiveVersion(null);
                setShowHistory(false);
              }}
              data-history-item
              className="px-3 py-2 text-xs border-b cursor-pointer font-semibold text-right transition"
              style={{
                borderColor: "var(--editor-fenced-code-border)",
                backgroundColor: activeVersionId === null ? "var(--editor-secondary-bg)" : "transparent",
                color: activeVersionId === null ? "var(--editor-caret-color)" : "var(--editor-text-color)",
              }}
              onMouseEnter={(e) => {
                if (activeVersionId !== null) e.currentTarget.style.backgroundColor = "var(--editor-secondary-bg)";
              }}
              onMouseLeave={(e) => {
                if (activeVersionId !== null) e.currentTarget.style.backgroundColor = "transparent";
              }}
            >
              <div className="font-medium">{t("history.latestVersionCurrent")}</div>
              <div className="text-[10px] mt-0.5 opacity-60">{t("history.currentDocumentState")}</div>
            </div>

            {filteredEntries.map((entry, idx) => {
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
                    void showNativeContextMenu(
                      [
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
                          id: "history_clear_all",
                          label: t("history.contextMenu.clearAllHistory"),
                          danger: true,
                          onSelect: () => onClearHistory(),
                        },
                      ],
                      { x: e.clientX, y: e.clientY },
                    );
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
                      {entry.wordCount != null && (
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
                      <span className="text-[10px]" style={{ color: "var(--editor-deleted-text-color)" }}>
                        {entry.sublabel}
                      </span>
                    </div>
                  </div>
                  <div className="flex-shrink-0 mt-0.5">
                    <FileText className="w-3 h-3" style={{ color: "var(--editor-caret-color)" }} />
                  </div>
                </div>
              );
            })}

            {searchQuery && filteredEntries.length === 0 && (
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
