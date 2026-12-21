/**
 * The one place that talks to git on behalf of the UI.
 *
 * History used to share git state with a left-hand Version Control panel.
 * Everything now flows through here into `useGitStore`, and History reads from it.
 *
 * These are plain functions over `useGitStore.getState()` rather than a hook so
 * any component — or a keyboard shortcut — can call them without being mounted
 * under a particular provider.
 */
import { useGitStore } from './gitStore';
import {
  addRemote, checkGitAvailable, checkIsRepo, checkoutBranch, commitChanges, createBranch,
  createGitCheckpoint, discardChanges, ensureGitIgnores, fetchChanges, getGitBranches,
  getGitCheckpoints, getGitLog, getGitStatus, getHeadHash, getRemoteUrl, getUnpushed,
  gitDiff, hasRemote, hasRemoteChanges, initRepo, pullChanges, pushChanges, stageFiles,
  undoLastCommit, unstageFiles,
} from './gitCommands';
import { showAlertDialog } from '../lib/tauriDialog';

/** Commits fetched per page of a document's history. */
export const HISTORY_PAGE_SIZE = 50;

/** Workspaces whose `.gitignore` has already been checked this session. */
const ignoresEnsured = new Set<string>();

let gitAvailable = false;
/** Orders overlapping refreshes: only the most recent one may write results. */
let refreshSeq = 0;

const state = () => useGitStore.getState();

/** Turns raw git stderr into a sentence someone can act on. */
export function friendlyGitError(raw: string): string {
  if (raw.includes('nothing added to commit but untracked files present')) return 'Stage your files before committing.';
  if (raw.includes('no changes added to commit')) return 'No changes staged for commit.';
  if (raw.includes('nothing to commit')) return 'There is nothing to commit.';
  if (raw.includes('pathspec') && raw.includes('did not match any files')) return 'No matching files found.';
  if (raw.includes('could not resolve HEAD')) return 'No commits yet in this repository.';
  if (raw.includes('non-fast-forward') || raw.includes('fetch first')) return 'Your branch is behind. Pull first.';
  if (raw.includes('Author identity unknown') || raw.includes('Please tell me who you are')) {
    return 'Git user name and email are not configured. Set user.name and user.email in git config.';
  }
  if (raw.includes('Authentication failed') || raw.includes('could not read Username')) {
    return 'Authentication failed. Check your connected GitHub account or git credentials.';
  }
  if (raw.includes('Need to specify how to reconcile divergent branches')) {
    return 'Your local and remote branches have diverged. Reconcile them with git pull --rebase or git pull --no-rebase.';
  }
  if (raw.includes('CONFLICT') || raw.includes('unmerged files')) {
    return 'There are merge conflicts that need to be resolved before continuing.';
  }
  if (raw.includes('would be overwritten by checkout')) {
    return 'Save or commit your local changes before switching branches.';
  }
  return raw;
}

async function reportGitError(action: string, error: unknown): Promise<void> {
  const raw = error instanceof Error ? error.message : String(error);
  console.error(`[Git] ${action} failed:`, error);
  state().setError(raw);
  await showAlertDialog(`Git ${action} Failed`, friendlyGitError(raw));
}

// ── Reading state ───────────────────────────────────────────────────────────

/** Branches, remote and its URL. Changes on specific actions, not on every save. */
export async function loadRepoInfo(): Promise<void> {
  const path = state().workspacePath;
  if (!path || state().repoStatus !== 'repo') return;
  try {
    const [branches, remoteExists] = await Promise.all([getGitBranches(path), hasRemote(path)]);
    const remoteUrl = remoteExists ? await getRemoteUrl(path) : '';
    if (state().workspacePath !== path) return;
    state().setBranches(branches);
    state().setRemoteExists(remoteExists);
    state().setRemoteUrl(remoteUrl);
  } catch { /* informational; the panel renders without it */ }
}

export async function loadUnpushed(): Promise<void> {
  const path = state().workspacePath;
  if (!path || state().repoStatus !== 'repo') return;
  try {
    const hashes = await getUnpushed(path);
    if (state().workspacePath === path) state().setUnpushed(hashes);
  } catch { /* the badge is optional */ }
}

/**
 * Reads repository state: availability, status, and HEAD.
 *
 * HEAD is read alongside status because it is what history is keyed on.
 * Branch and remote details, and the unpushed set, are only reloaded when HEAD,
 * the branch, or the ahead count actually moved — they do not change when a
 * file is merely saved.
 *
 * `light` skips the availability and is-repo probes once the workspace is known
 * to be a repository, which is what the burst of file events wants.
 */
export async function refreshGit(options: { light?: boolean; force?: boolean } = {}): Promise<void> {
  const path = state().workspacePath;
  if (!path) return;

  const seq = ++refreshSeq;
  const superseded = () => seq !== refreshSeq || state().workspacePath !== path;

  const readRepository = async () => {
    const previous = state();
    const [status, head] = await Promise.all([getGitStatus(path), getHeadHash(path)]);
    if (superseded()) return;

    const moved = options.force
      || head !== previous.headHash
      || status.branch !== previous.status?.branch
      || status.ahead !== previous.status?.ahead;

    state().setStatus(status);
    state().setHeadHash(head);
    state().setRepoStatus('repo');
    state().setError(null);

    if (!ignoresEnsured.has(path)) {
      // The workspace database lives inside the workspace folder, so a
      // repository that predates the app would otherwise commit it. Once per
      // workspace is all this can ever accomplish.
      ignoresEnsured.add(path);
      ensureGitIgnores(path).catch(() => ignoresEnsured.delete(path));
    }

    if (moved) {
      void loadRepoInfo();
      void loadUnpushed();
    }
  };

  try {
    if (options.light && state().repoStatus === 'repo') {
      try { await readRepository(); return; } catch { /* fall through to the full check */ }
      if (superseded()) return;
    }

    // `checking` is only for the first look. Setting it on every refresh made
    // the whole panel disappear and reappear around each save.
    if (state().repoStatus === 'unknown') state().setRepoStatus('checking');

    if (!gitAvailable) gitAvailable = await checkGitAvailable();
    if (superseded()) return;
    if (!gitAvailable) {
      state().setRepoStatus('git-not-found');
      state().setStatus(null);
      return;
    }
    if (!(await checkIsRepo(path))) {
      if (superseded()) return;
      state().setRepoStatus('not-repo');
      state().setStatus(null);
      state().setHeadHash(null);
      return;
    }
    await readRepository();
  } catch (e) {
    if (superseded()) return;
    state().setRepoStatus('repo');
    state().setError(e instanceof Error ? e.message : String(e));
  }
}

/**
 * Asks the remote whether it has moved on. Runs `git fetch`, so it is kept
 * apart from `refreshGit` and called on its own slow cadence.
 */
export async function checkRemote(): Promise<void> {
  const path = state().workspacePath;
  if (!path || state().repoStatus !== 'repo') return;
  try {
    const behind = await hasRemoteChanges(path);
    if (state().workspacePath !== path) return;
    state().setBehindRemote(behind);
    // The fetch moved the remote-tracking refs, so ahead/behind and the
    // unpushed set are both worth recomputing.
    await refreshGit({ light: true, force: true });
  } catch { /* offline, or no upstream */ }
}

/**
 * Loads (or pages) one document's history.
 *
 * A history already read at the current HEAD is reused: this is the whole point
 * of keying on HEAD instead of on status.
 */
export async function loadFileHistory(filePath: string, more = false, force = false): Promise<void> {
  const path = state().workspacePath;
  const head = state().headHash;
  if (!path || head === null || state().repoStatus !== 'repo') return;

  const existing = state().fileHistory[filePath];
  if (existing?.loading) return;
  if (!more && !force && existing && existing.head === head && !existing.error) return;

  // Before the first commit there is no git commit history yet, but checkpoints
  // on `refs/frontmatter/checkpoints` can still exist.
  if (head === '') {
    state().setFileHistory(filePath, {
      commits: [],
      checkpoints: existing?.checkpoints ?? [],
      head,
      hasMore: false,
      loading: true,
      error: null,
    });
    try {
      const checkpoints = await getGitCheckpoints(path, filePath).catch(() => []);
      if (state().workspacePath !== path) return;
      state().setFileHistory(filePath, {
        commits: [],
        checkpoints,
        head,
        hasMore: false,
        loading: false,
        error: null,
      });
    } catch (e) {
      if (state().workspacePath !== path) return;
      state().setFileHistory(filePath, {
        commits: [],
        checkpoints: existing?.checkpoints ?? [],
        head: '',
        hasMore: false,
        loading: false,
        error: e instanceof Error ? e.message : String(e),
      });
    }
    return;
  }

  const base = more && existing ? existing.commits : [];
  state().setFileHistory(filePath, {
    // Keep showing the old list while a refresh is in flight instead of blanking it.
    commits: more ? base : existing?.commits ?? [],
    checkpoints: existing?.checkpoints ?? [],
    head: existing?.head ?? head,
    hasMore: existing?.hasMore ?? false,
    loading: true,
    error: null,
  });

  try {
    const [page, checkpoints] = await Promise.all([
      getGitLog(path, filePath, { limit: HISTORY_PAGE_SIZE + 1, skip: base.length }),
      more && existing ? Promise.resolve(existing.checkpoints) : getGitCheckpoints(path, filePath).catch(() => []),
    ]);
    if (state().workspacePath !== path) return;
    state().setFileHistory(filePath, {
      commits: [...base, ...page.slice(0, HISTORY_PAGE_SIZE)],
      checkpoints,
      head,
      hasMore: page.length > HISTORY_PAGE_SIZE,
      loading: false,
      error: null,
    });
  } catch (e) {
    if (state().workspacePath !== path) return;
    state().setFileHistory(filePath, {
      commits: base,
      checkpoints: existing?.checkpoints ?? [],
      head: '',
      hasMore: false,
      loading: false,
      error: e instanceof Error ? e.message : String(e),
    });
  }
}

// ── Actions ─────────────────────────────────────────────────────────────────
// Each reports its own failure and refreshes afterwards, success or not: a
// commit that succeeded before its push failed has still changed the repository.

export async function initialize(): Promise<boolean> {
  const path = state().workspacePath;
  if (!path) return false;
  try {
    await initRepo(path);
    state().setRepoStatus('unknown');
    await refreshGit({ force: true });
    return true;
  } catch (e) {
    await reportGitError('Initialize Repository', e);
    return false;
  }
}

export async function stage(files: string[]): Promise<boolean> {
  const path = state().workspacePath;
  if (!path) return false;
  try {
    await stageFiles(path, files);
    state().setError(null);
    return true;
  } catch (e) {
    await reportGitError(files.length === 0 ? 'Stage All' : 'Stage File', e);
    return false;
  } finally {
    await refreshGit({ light: true });
  }
}

export async function unstage(files: string[]): Promise<boolean> {
  const path = state().workspacePath;
  if (!path) return false;
  try {
    await unstageFiles(path, files);
    state().setError(null);
    return true;
  } catch (e) {
    await reportGitError(files.length === 0 ? 'Unstage All' : 'Unstage File', e);
    return false;
  } finally {
    await refreshGit({ light: true });
  }
}

/** Commits the staged changes, optionally pushing straight after. */
export async function commit(message: string, options: { push?: boolean } = {}): Promise<boolean> {
  const path = state().workspacePath;
  const trimmed = message.trim();
  if (!path || !trimmed) return false;

  state().setIsCommitting(true);
  let step = 'Commit';
  try {
    const sha = await commitChanges(path, trimmed);
    state().setError(null);
    state().setLastCommitted(sha || 'HEAD', trimmed);
    if (options.push && state().remoteExists) {
      step = 'Commit & Push';
      state().setIsPushing(true);
      await pushChanges(path);
      state().setBehindRemote(false);
    }
    return true;
  } catch (e) {
    await reportGitError(step, e);
    return false;
  } finally {
    state().setIsCommitting(false);
    state().setIsPushing(false);
    await refreshGit({ light: true });
  }
}

/**
 * Commits one document, whatever else is staged, optionally pushing right after.
 *
 * Staged first so a brand-new or modified file is included, then committed with
 * a pathspec so the rest of the index is left exactly as it was.
 */
export async function commitFile(
  filePath: string,
  message: string,
  options: { push?: boolean } = {},
): Promise<boolean> {
  const path = state().workspacePath;
  const trimmed = message.trim();
  if (!path || !trimmed) return false;

  state().setIsCommitting(true);
  let step = 'Commit';
  try {
    await stageFiles(path, [filePath]);
    const sha = await commitChanges(path, trimmed, [filePath]);
    state().setError(null);
    state().setLastCommitted(sha || 'HEAD', trimmed);
    if (options.push && state().remoteExists) {
      step = 'Commit & Push';
      state().setIsPushing(true);
      await pushChanges(path);
      state().setBehindRemote(false);
    }
    return true;
  } catch (e) {
    await reportGitError(step, e);
    return false;
  } finally {
    state().setIsCommitting(false);
    state().setIsPushing(false);
    await refreshGit({ light: true });
  }
}

export async function createCheckpoint(filePath: string, label?: string): Promise<boolean> {
  const path = state().workspacePath;
  if (!path || !filePath) return false;
  try {
    await createGitCheckpoint(path, filePath, label);
    // Force refresh because checkpoints live on refs/frontmatter/checkpoints
    // and do not move HEAD.
    await loadFileHistory(filePath, false, true);
    return true;
  } catch (e) {
    console.error('Failed to create git checkpoint:', e);
    return false;
  }
}

export async function discard(files: string[]): Promise<boolean> {
  const path = state().workspacePath;
  if (!path) return false;
  try {
    await discardChanges(path, files);
    state().setError(null);
    return true;
  } catch (e) {
    await reportGitError('Discard Changes', e);
    return false;
  } finally {
    await refreshGit({ light: true });
  }
}

export async function undoCommit(): Promise<boolean> {
  const path = state().workspacePath;
  if (!path) return false;
  try {
    await undoLastCommit(path);
    state().setLastCommitted(null, null);
    state().setError(null);
    return true;
  } catch (e) {
    await reportGitError('Undo Commit', e);
    return false;
  } finally {
    await refreshGit({ light: true, force: true });
  }
}

export async function fetch(): Promise<boolean> {
  const path = state().workspacePath;
  if (!path) return false;
  state().setIsFetching(true);
  try {
    await fetchChanges(path);
    state().setError(null);
    return true;
  } catch (e) {
    await reportGitError('Fetch', e);
    return false;
  } finally {
    state().setIsFetching(false);
    await refreshGit({ light: true, force: true });
  }
}

export async function sync(): Promise<boolean> {
  const path = state().workspacePath;
  if (!path) return false;
  const status = state().status;
  const canPull = (status?.behind ?? 0) > 0 || state().behindRemote;
  const canPush = (status?.ahead ?? 0) > 0;

  if (canPull) {
    const pulled = await pull();
    if (!pulled) return false;
  }
  if (canPush) {
    const pushed = await push();
    if (!pushed) return false;
  }
  if (!canPull && !canPush) {
    await fetch();
  }
  return true;
}

export async function getDiff(filePath: string, staged = false): Promise<string> {
  const path = state().workspacePath;
  if (!path) return '';
  try {
    return await gitDiff(path, filePath, staged);
  } catch (e) {
    return '';
  }
}

export async function push(): Promise<boolean> {
  const path = state().workspacePath;
  if (!path) return false;
  state().setIsPushing(true);
  try {
    await pushChanges(path);
    state().setError(null);
    state().setBehindRemote(false);
    return true;
  } catch (e) {
    await reportGitError('Push', e);
    return false;
  } finally {
    state().setIsPushing(false);
    await refreshGit({ light: true, force: true });
  }
}

export async function pull(): Promise<boolean> {
  const path = state().workspacePath;
  if (!path) return false;
  state().setIsPulling(true);
  try {
    await pullChanges(path);
    state().setError(null);
    state().setBehindRemote(false);
    return true;
  } catch (e) {
    await reportGitError('Pull', e);
    return false;
  } finally {
    state().setIsPulling(false);
    await refreshGit({ light: true, force: true });
  }
}

export async function switchBranch(name: string): Promise<boolean> {
  const path = state().workspacePath;
  if (!path) return false;
  try {
    await checkoutBranch(path, name);
    state().setError(null);
    return true;
  } catch (e) {
    await reportGitError('Switch Branch', e);
    return false;
  } finally {
    // Two branches can point at the same commit, so HEAD alone would not move
    // and the history for this branch would never be reread.
    state().clearFileHistory();
    await refreshGit({ light: true, force: true });
  }
}

export async function createAndSwitchBranch(name: string): Promise<boolean> {
  const path = state().workspacePath;
  const trimmed = name.trim();
  if (!path || !trimmed) return false;
  try {
    await createBranch(path, trimmed);
    await checkoutBranch(path, trimmed);
    state().setError(null);
    return true;
  } catch (e) {
    await reportGitError('Create Branch', e);
    return false;
  } finally {
    state().clearFileHistory();
    await refreshGit({ light: true, force: true });
  }
}

export async function connectRemote(url: string): Promise<boolean> {
  const path = state().workspacePath;
  const trimmed = url.trim();
  if (!path || !trimmed) return false;
  try {
    await addRemote(path, 'origin', trimmed);
    state().setError(null);
    return true;
  } catch (e) {
    await reportGitError('Add Remote', e);
    return false;
  } finally {
    await refreshGit({ light: true, force: true });
  }
}
