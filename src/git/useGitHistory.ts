import { useCallback, useEffect, useMemo } from 'react';
import { GitCommit, GitStatusEntry } from './types';
import { showFileAtCommit } from './gitCommands';
import { loadFileHistory } from './gitController';
import { useGitStore } from './gitStore';
import { showAlertDialog } from '../lib/tauriDialog';

/** What is uncommitted about one document. */
export interface UncommittedChange {
  /** Some of the change is staged. */
  staged: boolean;
  /** Some of the change is not staged yet. */
  unstaged: boolean;
  /** The file has never been committed. */
  isNew: boolean;
}

/**
 * Whether a status entry is about this document.
 *
 * `git status` reports paths relative to the repository root while a document
 * carries its absolute path, and the workspace may be a subfolder of the
 * repository — so neither equality nor a workspace-relative path is reliable,
 * but the entry's path is always a suffix of the absolute one.
 */
export function entryMatchesFile(entryPath: string, filePath: string): boolean {
  if (!entryPath || !filePath) return false;
  const entry = entryPath.replace(/\\/g, '/');
  const file = filePath.replace(/\\/g, '/');
  return file === entry || file.endsWith(`/${entry}`);
}

export function summariseChanges(entries: GitStatusEntry[], filePath: string): UncommittedChange | null {
  const mine = entries.filter(e => entryMatchesFile(e.path, filePath));
  if (mine.length === 0) return null;
  return {
    staged: mine.some(e => e.staged),
    unstaged: mine.some(e => !e.staged),
    isNew: mine.some(e => e.status.includes('?') || e.status.includes('A')),
  };
}

const NO_COMMITS: GitCommit[] = [];

/**
 * One document's git history, read from the shared store.
 *
 * It no longer fetches on its own schedule. History is reread when HEAD moves
 * (a commit, a pull, a branch switch) — not whenever status changes, which it
 * does on every save and every stage.
 */
export function useGitHistory(workspacePath: string | null, filePath: string | null) {
  const headHash = useGitStore(s => s.headHash);
  const repoStatus = useGitStore(s => s.repoStatus);
  const entry = useGitStore(s => (filePath ? s.fileHistory[filePath] : undefined));
  const status = useGitStore(s => s.status);
  const unpushedList = useGitStore(s => s.unpushed);

  const hasEntry = entry !== undefined;
  useEffect(() => {
    if (!workspacePath || !filePath || repoStatus !== 'repo' || headHash === null) return;
    void loadFileHistory(filePath);
    // `hasEntry` re-triggers a load after the cache was cleared (a branch
    // switch) without making a failed load retry in a loop.
  }, [workspacePath, filePath, repoStatus, headHash, hasEntry]);

  const uncommitted = useMemo(
    () => (filePath && status ? summariseChanges(status.entries, filePath) : null),
    [status, filePath],
  );
  const unpushed = useMemo(() => new Set(unpushedList), [unpushedList]);

  const loadMore = useCallback(() => {
    if (filePath) void loadFileHistory(filePath, true);
  }, [filePath]);

  const restoreFromCommit = useCallback(async (commitHash: string) => {
    if (!workspacePath || !filePath) return null;
    try {
      return await showFileAtCommit(workspacePath, commitHash, filePath);
    } catch (e) {
      // Swallowing this meant the caller skipped the restore and the document
      // simply did not change, which reads as "that version was identical".
      console.error('Failed to read file at commit', commitHash, e);
      await showAlertDialog(
        'Restore Failed',
        'This version could not be read from the repository. Your document has not been changed.',
      );
      return null;
    }
  }, [workspacePath, filePath]);

  return {
    commits: entry?.commits ?? NO_COMMITS,
    checkpoints: entry?.checkpoints ?? NO_COMMITS,
    loading: entry?.loading ?? false,
    error: entry?.error ?? null,
    hasMore: entry?.hasMore ?? false,
    loadMore,
    uncommitted,
    unpushed,
    ahead: status?.ahead ?? 0,
    behind: status?.behind ?? 0,
    restoreFromCommit,
  };
}
