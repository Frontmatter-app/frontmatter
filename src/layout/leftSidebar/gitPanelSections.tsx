import React, { useState } from 'react';
import {
  GitBranch, Check, Plus, Link, ChevronDown, ChevronRight, X,
  RotateCcw, RefreshCw, ArrowUp, ArrowDown
} from 'lucide-react';
import { GitStatusEntry } from '../../git/types';
import { cn } from '../../lib/utils';

interface GitHeaderBarProps {
  currentBranch: string;
  branches: { name: string; current: boolean }[];
  canBranch: boolean;
  branchSectionOpen: boolean;
  setBranchSectionOpen: (v: boolean) => void;
  newBranchName: string;
  setNewBranchName: (v: string) => void;
  onSwitchBranch: (name: string) => void;
  onCreateBranch: () => void;
  aheadCount: number;
  behindCount: number;
  isSyncing: boolean;
  onSync: () => void;
  onFetch: () => void;
  remoteExists: boolean;
}

export function GitHeaderBar(props: GitHeaderBarProps) {
  const {
    currentBranch, branches, canBranch, branchSectionOpen, setBranchSectionOpen,
    newBranchName, setNewBranchName, onSwitchBranch, onCreateBranch,
    aheadCount, behindCount, isSyncing, onSync, onFetch, remoteExists,
  } = props;

  const hasSyncActivity = aheadCount > 0 || behindCount > 0;

  return (
    <div className="flex flex-col gap-1.5 pb-2.5 border-b border-[var(--editor-fenced-code-border)]">
      <div className="flex items-center justify-between gap-1.5">
        {/* Branch dropdown trigger */}
        <button
          onClick={() => setBranchSectionOpen(!branchSectionOpen)}
          className="flex items-center gap-1.5 px-2 py-1 bg-[var(--editor-secondary-bg)] hover:bg-black/5 dark:hover:bg-white/5 border border-[var(--editor-fenced-code-border)] rounded-md transition text-xs font-semibold text-[var(--editor-text-color)] min-w-0 truncate cursor-pointer"
          title={`Current branch: ${currentBranch}`}
        >
          <GitBranch className="w-3.5 h-3.5 flex-shrink-0 text-[var(--editor-caret-color)]" />
          <span className="truncate max-w-[95px]">{currentBranch}</span>
          <ChevronDown className="w-3 h-3 flex-shrink-0 opacity-50" />
        </button>

        {/* Sync & ahead/behind pills */}
        <div className="flex items-center gap-1">
          {remoteExists && hasSyncActivity && (
            <div className="flex items-center gap-1 px-1.5 py-0.5 bg-[var(--editor-secondary-bg)] border border-[var(--editor-fenced-code-border)] rounded text-[10px] font-mono font-medium text-[var(--editor-text-color)]">
              {behindCount > 0 && (
                <span className="flex items-center text-[var(--editor-link-color)]" title={`${behindCount} commit(s) behind remote`}>
                  <ArrowDown className="w-2.5 h-2.5 mr-0.5" />{behindCount}
                </span>
              )}
              {aheadCount > 0 && (
                <span className="flex items-center text-[var(--editor-caret-color)]" title={`${aheadCount} commit(s) ahead of remote`}>
                  <ArrowUp className="w-2.5 h-2.5 mr-0.5" />{aheadCount}
                </span>
              )}
            </div>
          )}

          {remoteExists && (
            <button
              onClick={hasSyncActivity ? onSync : onFetch}
              disabled={isSyncing}
              title={hasSyncActivity ? `Sync branch (${behindCount} pull, ${aheadCount} push)` : 'Fetch latest changes'}
              className="flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium bg-[var(--editor-caret-color)] text-white hover:opacity-90 disabled:opacity-50 transition cursor-pointer shadow-sm"
            >
              <RefreshCw className={cn("w-3 h-3", isSyncing && "animate-spin")} />
              <span>{hasSyncActivity ? 'Sync' : 'Fetch'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Branch popover */}
      {branchSectionOpen && (
        <div className="flex flex-col gap-1.5 p-2 bg-[var(--editor-bg-color)] rounded-lg border border-[var(--editor-fenced-code-border)] mt-1 shadow-lg text-[var(--editor-text-color)] animate-in fade-in">
          <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--editor-deleted-text-color)] px-1">
            Switch Branch
          </div>
          <div className="flex flex-col max-h-36 overflow-y-auto gap-0.5">
            {branches.map(b => (
              <button
                key={b.name}
                onClick={() => onSwitchBranch(b.name)}
                disabled={b.current}
                className="flex items-center justify-between w-full px-2 py-1.5 rounded text-[11px] text-left hover:bg-[var(--editor-secondary-bg)] disabled:bg-[var(--editor-secondary-bg)] disabled:text-[var(--editor-caret-color)] disabled:font-semibold transition cursor-pointer"
              >
                <span className="truncate">{b.name}</span>
                {b.current && <Check className="w-3 h-3 text-[var(--editor-caret-color)] flex-shrink-0" />}
              </button>
            ))}
          </div>
          {canBranch && (
            <div className="flex gap-1 border-t border-[var(--editor-fenced-code-border)] pt-2 mt-1">
              <input
                value={newBranchName}
                onChange={e => setNewBranchName(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') onCreateBranch(); }}
                placeholder="New branch name..."
                className="flex-1 px-2 py-1 text-[11px] bg-[var(--editor-bg-color)] border border-[var(--editor-fenced-code-border)] text-[var(--editor-text-color)] rounded focus:outline-none focus:border-[var(--editor-caret-color)]"
              />
              <button
                onClick={onCreateBranch}
                disabled={!newBranchName.trim()}
                className="px-2.5 py-1 bg-[var(--editor-caret-color)] hover:opacity-90 disabled:opacity-40 text-white rounded text-[10px] font-semibold cursor-pointer"
              >
                Create
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function getStatusBadge(status: string) {
  const code = status.trim()[0] || 'M';
  if (code === 'A' || code === '?') {
    return (
      <span className="w-4 h-4 rounded text-[9px] font-bold font-mono flex items-center justify-center bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" title="Added / Untracked">
        A
      </span>
    );
  }
  if (code === 'D') {
    return (
      <span className="w-4 h-4 rounded text-[9px] font-bold font-mono flex items-center justify-center bg-rose-500/15 text-rose-600 dark:text-rose-400" title="Deleted">
        D
      </span>
    );
  }
  if (code === 'R') {
    return (
      <span className="w-4 h-4 rounded text-[9px] font-bold font-mono flex items-center justify-center bg-purple-500/15 text-purple-600 dark:text-purple-400" title="Renamed">
        R
      </span>
    );
  }
  return (
    <span className="w-4 h-4 rounded text-[9px] font-bold font-mono flex items-center justify-center bg-amber-500/15 text-amber-600 dark:text-amber-400" title="Modified">
      M
    </span>
  );
}

function splitPath(fullPath: string) {
  const normalized = fullPath.replace(/\\/g, '/');
  const lastSlash = normalized.lastIndexOf('/');
  if (lastSlash === -1) return { name: normalized, dir: '' };
  return {
    name: normalized.slice(lastSlash + 1),
    dir: normalized.slice(0, lastSlash),
  };
}

interface ChangesSectionProps {
  staged: GitStatusEntry[];
  unstaged: GitStatusEntry[];
  hasChanges: boolean;
  canCommit: boolean;
  commitMessage: string;
  setCommitMessage: (v: string) => void;
  commitAction: 'commit' | 'commit_push';
  setCommitAction: (v: 'commit' | 'commit_push') => void;
  commitDropdownOpen: boolean;
  setCommitDropdownOpen: (v: boolean) => void;
  isCommitting: boolean;
  isPushing: boolean;
  lastCommittedSha: string | null;
  onUndoCommit: () => void;
  onStageAll: (e: React.MouseEvent) => void;
  onUnstageAll: (e: React.MouseEvent) => void;
  onDiscardAll: (e: React.MouseEvent) => void;
  onStageFile: (path: string) => void;
  onUnstageFile: (path: string) => void;
  onDiscardFile: (path: string) => void;
  onSelectDiff: (path: string) => void;
  onCommit: () => void;
}

export function ChangesSection(props: ChangesSectionProps) {
  const {
    staged, unstaged, hasChanges, canCommit, commitMessage, setCommitMessage,
    commitAction, setCommitAction, commitDropdownOpen, setCommitDropdownOpen,
    isCommitting, isPushing, lastCommittedSha, onUndoCommit,
    onStageAll, onUnstageAll, onDiscardAll, onStageFile, onUnstageFile, onDiscardFile,
    onSelectDiff, onCommit,
  } = props;

  const [stagedOpen, setStagedOpen] = useState(true);
  const [unstagedOpen, setUnstagedOpen] = useState(true);

  // Suggested commit placeholder
  const firstPath = (staged[0] || unstaged[0])?.path;
  const suggestedMsg = firstPath ? `Update ${splitPath(firstPath).name}` : 'Commit message...';

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      if (e.shiftKey) {
        setCommitAction('commit_push');
      }
      onCommit();
    }
  };

  return (
    <div className="flex flex-col gap-2.5 text-[var(--editor-text-color)]">
      {/* Undo commit banner */}
      {lastCommittedSha && (
        <div className="flex items-center justify-between px-2.5 py-1.5 rounded-md bg-[var(--editor-secondary-bg)] border border-[var(--editor-fenced-code-border)] text-xs text-[var(--editor-text-color)] animate-in fade-in">
          <div className="flex items-center gap-1.5 min-w-0">
            <Check className="w-3.5 h-3.5 text-[var(--editor-caret-color)] flex-shrink-0" />
            <span className="truncate">
              Committed <code className="font-mono font-semibold">{lastCommittedSha.slice(0, 7)}</code>
            </span>
          </div>
          <button
            onClick={onUndoCommit}
            className="flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-semibold text-[var(--editor-caret-color)] hover:bg-black/5 dark:hover:bg-white/5 rounded transition cursor-pointer"
            title="Reset commit and keep files staged"
          >
            <RotateCcw className="w-3 h-3" />
            Undo
          </button>
        </div>
      )}

      {/* Commit Box (always ready when canCommit) */}
      {canCommit && (
        <div className="flex flex-col gap-1.5 p-2 bg-[var(--editor-secondary-bg)] rounded-lg border border-[var(--editor-fenced-code-border)]">
          <textarea
            value={commitMessage}
            onChange={e => setCommitMessage(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={suggestedMsg}
            rows={2}
            className="w-full px-2 py-1.5 text-xs bg-[var(--editor-bg-color)] border border-[var(--editor-fenced-code-border)] text-[var(--editor-text-color)] rounded-md focus:outline-none focus:border-[var(--editor-caret-color)] resize-none placeholder:text-[var(--editor-deleted-text-color)] placeholder:opacity-50"
          />
          <div className="flex items-center justify-between gap-1">
            <span className="text-[10px] text-[var(--editor-deleted-text-color)] opacity-60 select-none flex items-center gap-0.5 font-mono">
              <span>⌘↵</span>
              <span>commit</span>
            </span>

            <div className="relative flex">
              <button
                onClick={onCommit}
                disabled={isCommitting || isPushing || (!commitMessage.trim() && !staged.length && !unstaged.length)}
                className="flex items-center gap-1 px-3 py-1 bg-[var(--editor-caret-color)] hover:opacity-90 disabled:opacity-40 text-white rounded-l-md text-xs font-semibold transition cursor-pointer shadow-sm"
              >
                {isCommitting || isPushing ? 'Processing…' : (commitAction === 'commit' ? 'Commit' : 'Commit & Push')}
              </button>
              <button
                onClick={() => setCommitDropdownOpen(!commitDropdownOpen)}
                disabled={isCommitting || isPushing}
                className="px-1.5 py-1 bg-[var(--editor-caret-color)] hover:opacity-90 disabled:opacity-40 text-white border-l border-white/20 rounded-r-md transition cursor-pointer flex items-center justify-center shadow-sm"
              >
                <ChevronDown className="w-3 h-3" />
              </button>

              {commitDropdownOpen && (
                <div className="absolute right-0 bottom-full mb-1 bg-[var(--editor-bg-color)] border border-[var(--editor-fenced-code-border)] rounded-lg shadow-xl z-30 py-1 w-36 text-xs font-medium text-[var(--editor-text-color)]">
                  <button
                    onClick={() => { setCommitAction('commit'); setCommitDropdownOpen(false); }}
                    className={`w-full text-left px-3 py-1.5 hover:bg-[var(--editor-secondary-bg)] cursor-pointer ${commitAction === 'commit' ? 'font-bold text-[var(--editor-caret-color)]' : ''}`}
                  >
                    Commit
                  </button>
                  <button
                    onClick={() => { setCommitAction('commit_push'); setCommitDropdownOpen(false); }}
                    className={`w-full text-left px-3 py-1.5 hover:bg-[var(--editor-secondary-bg)] cursor-pointer ${commitAction === 'commit_push' ? 'font-bold text-[var(--editor-caret-color)]' : ''}`}
                  >
                    Commit & Push
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Staged files group */}
      {staged.length > 0 && (
        <div className="flex flex-col">
          <div
            onClick={() => setStagedOpen(!stagedOpen)}
            className="flex items-center justify-between py-1 px-1.5 rounded-md hover:bg-[var(--editor-secondary-bg)] cursor-pointer select-none text-xs font-semibold text-[var(--editor-text-color)]"
          >
            <div className="flex items-center gap-1.5">
              {stagedOpen ? (
                <ChevronDown className="w-3.5 h-3.5 opacity-50" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 opacity-50" />
              )}
              <span>Staged Changes</span>
              <span className="px-1.5 py-0.2 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px] font-bold">
                {staged.length}
              </span>
            </div>
            <button
              onClick={(e) => { e.stopPropagation(); onUnstageAll(e); }}
              title="Unstage all"
              className="p-1 hover:bg-black/5 dark:hover:bg-white/5 rounded text-[var(--editor-deleted-text-color)] hover:text-[var(--editor-text-color)] transition cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </div>

          {stagedOpen && (
            <div className="flex flex-col pl-2 mt-0.5 gap-0.5">
              {staged.map(entry => {
                const { name, dir } = splitPath(entry.path);
                return (
                  <div
                    key={entry.path}
                    onClick={() => onSelectDiff(entry.path)}
                    className="flex items-center justify-between py-1 px-1.5 rounded-md hover:bg-[var(--editor-secondary-bg)] group cursor-pointer transition select-none"
                    title={`Click to view diff for ${entry.path}`}
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      {getStatusBadge(entry.status)}
                      <div className="min-w-0 flex-1 flex items-baseline gap-1.5 truncate">
                        <span className="text-xs font-medium text-[var(--editor-text-color)] truncate">{name}</span>
                        {dir && <span className="text-[10px] text-[var(--editor-deleted-text-color)] opacity-60 truncate">{dir}</span>}
                      </div>
                    </div>
                    <button
                      onClick={(e) => { e.stopPropagation(); onUnstageFile(entry.path); }}
                      title="Unstage file"
                      className="p-1 text-[var(--editor-deleted-text-color)] hover:text-[var(--editor-text-color)] opacity-0 group-hover:opacity-100 transition cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Unstaged files group */}
      {unstaged.length > 0 && (
        <div className="flex flex-col">
          <div
            onClick={() => setUnstagedOpen(!unstagedOpen)}
            className="flex items-center justify-between py-1 px-1.5 rounded-md hover:bg-[var(--editor-secondary-bg)] cursor-pointer select-none text-xs font-semibold text-[var(--editor-text-color)]"
          >
            <div className="flex items-center gap-1.5">
              {unstagedOpen ? (
                <ChevronDown className="w-3.5 h-3.5 opacity-50" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 opacity-50" />
              )}
              <span>Changes</span>
              <span className="px-1.5 py-0.2 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 text-[10px] font-bold">
                {unstaged.length}
              </span>
            </div>
            <div className="flex items-center gap-0.5">
              <button
                onClick={(e) => { e.stopPropagation(); onDiscardAll(e); }}
                title="Discard all changes"
                className="p-1 hover:bg-black/5 dark:hover:bg-white/5 rounded text-[var(--editor-deleted-text-color)] hover:text-rose-500 transition cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
              <button
                onClick={(e) => { e.stopPropagation(); onStageAll(e); }}
                title="Stage all"
                className="p-1 hover:bg-black/5 dark:hover:bg-white/5 rounded text-[var(--editor-deleted-text-color)] hover:text-[var(--editor-text-color)] transition cursor-pointer"
              >
                <Plus className="w-3 h-3" />
              </button>
            </div>
          </div>

          {unstagedOpen && (
            <div className="flex flex-col pl-2 mt-0.5 gap-0.5">
              {unstaged.map(entry => {
                const { name, dir } = splitPath(entry.path);
                return (
                  <div
                    key={entry.path}
                    onClick={() => onSelectDiff(entry.path)}
                    className="flex items-center justify-between py-1 px-1.5 rounded-md hover:bg-[var(--editor-secondary-bg)] group cursor-pointer transition select-none"
                    title={`Click to view diff for ${entry.path}`}
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      {getStatusBadge(entry.status)}
                      <div className="min-w-0 flex-1 flex items-baseline gap-1.5 truncate">
                        <span className="text-xs font-medium text-[var(--editor-text-color)] truncate">{name}</span>
                        {dir && <span className="text-[10px] text-[var(--editor-deleted-text-color)] opacity-60 truncate">{dir}</span>}
                      </div>
                    </div>
                    <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition">
                      <button
                        onClick={(e) => { e.stopPropagation(); onDiscardFile(entry.path); }}
                        title="Discard changes"
                        className="p-1 text-[var(--editor-deleted-text-color)] hover:text-rose-500 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                      </button>
                      <button
                        onClick={(e) => { e.stopPropagation(); onStageFile(entry.path); }}
                        title="Stage file"
                        className="p-1 text-[var(--editor-deleted-text-color)] hover:text-[var(--editor-text-color)] cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {!hasChanges && (
        <div className="px-2 py-4 text-center text-xs text-[var(--editor-deleted-text-color)] opacity-60">
          Working tree clean
        </div>
      )}
    </div>
  );
}

interface RemoteSectionProps {
  remoteExists: boolean;
  remoteSectionOpen: boolean;
  setRemoteSectionOpen: (v: boolean) => void;
  addRemoteUrl: string;
  setAddRemoteUrl: (v: string) => void;
  addingRemote: boolean;
  onAddRemote: () => void;
  isRepoContext: boolean;
}

export function RemoteSection(props: RemoteSectionProps) {
  const {
    remoteExists, remoteSectionOpen, setRemoteSectionOpen,
    addRemoteUrl, setAddRemoteUrl, addingRemote, onAddRemote, isRepoContext,
  } = props;

  if (remoteExists || isRepoContext) return null;

  return (
    <div className="flex flex-col pt-2 border-t border-[var(--editor-fenced-code-border)]">
      <button
        onClick={() => setRemoteSectionOpen(!remoteSectionOpen)}
        className="flex items-center gap-1.5 text-xs text-[var(--editor-deleted-text-color)] hover:text-[var(--editor-text-color)] cursor-pointer font-medium transition"
      >
        <Link className="w-3.5 h-3.5 opacity-60" />
        <span>Connect Remote Repository</span>
      </button>
      {remoteSectionOpen && (
        <div className="flex gap-1.5 mt-2 bg-[var(--editor-secondary-bg)] p-2 rounded-lg border border-[var(--editor-fenced-code-border)] shadow-sm">
          <input
            value={addRemoteUrl}
            onChange={e => setAddRemoteUrl(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') onAddRemote(); }}
            placeholder="https://github.com/user/repo.git"
            className="flex-1 px-2 py-1 text-xs bg-[var(--editor-bg-color)] border border-[var(--editor-fenced-code-border)] text-[var(--editor-text-color)] rounded focus:outline-none focus:border-[var(--editor-caret-color)] placeholder:text-[var(--editor-deleted-text-color)] placeholder:opacity-50"
          />
          <button
            onClick={onAddRemote}
            disabled={addingRemote || !addRemoteUrl.trim()}
            className="px-2.5 py-1 bg-[var(--editor-caret-color)] hover:opacity-90 disabled:opacity-50 text-white rounded text-xs font-semibold cursor-pointer shadow-sm"
          >
            {addingRemote ? '…' : 'Add'}
          </button>
        </div>
      )}
    </div>
  );
}
