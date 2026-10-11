import { GitBranch, GitCommit, GitStatus, RepoStatus } from './types';
import { invoke } from '../filesystem/tauriCommands';

export async function checkGitAvailable(): Promise<boolean> {
  try {
    return await invoke<boolean>('git_is_available', {});
  } catch {
    return false;
  }
}

export async function checkIsRepo(path: string): Promise<boolean> {
  try {
    return await invoke<boolean>('git_is_repo', { path });
  } catch {
    return false;
  }
}

export async function initRepo(path: string): Promise<void> {
  await invoke('git_init', { path });
}

/** Makes sure the workspace's own storage is ignored by an existing repository. */
export async function ensureGitIgnores(path: string): Promise<void> {
  await invoke('git_ensure_ignores', { path });
}

export async function getGitStatus(path: string): Promise<GitStatus> {
  return invoke('git_status', { path });
}

export async function stageFiles(path: string, files: string[]): Promise<void> {
  await invoke('git_add', { path, files });
}

export async function unstageFiles(path: string, files: string[]): Promise<void> {
  await invoke('git_unstage', { path, files });
}

/** Commits the index, or only `files` when given (repository-relative or absolute). */
export async function commitChanges(path: string, message: string, files?: string[]): Promise<string> {
  return invoke('git_commit', { path, message, files: files ?? null });
}

/** HEAD's commit hash, or '' before the first commit. */
export async function getHeadHash(path: string): Promise<string> {
  return invoke('git_head', { path });
}

/** Hashes of commits no remote has yet. */
export async function getUnpushed(path: string): Promise<string[]> {
  return invoke('git_unpushed', { path });
}

/**
 * The token for the connected provider, or null.
 *
 * Read per operation rather than held: it is needed only for the lifetime of
 * one subprocess, and the Rust side passes it through the child's environment
 * so it reaches neither `.git/config` nor `ps`.
 *
 * A failure here is not propagated. Someone whose own credential helper already
 * works has never needed an account connected in the app, and breaking their
 * push because a keychain read failed would be a regression for them.
 */
async function forgeToken(): Promise<string | null> {
  try {
    const { readToken } = await import('../forge/tokenStore');
    return await readToken('github');
  } catch {
    return null;
  }
}

export async function pushChanges(
  path: string,
  options: { remote?: string; branch?: string } = {},
): Promise<void> {
  await invoke('git_push', {
    path,
    remote: options.remote ?? null,
    branch: options.branch ?? null,
    token: await forgeToken(),
  });
}

export async function pullChanges(
  path: string,
  options: { remote?: string; branch?: string } = {},
): Promise<void> {
  await invoke('git_pull', {
    path,
    remote: options.remote ?? null,
    branch: options.branch ?? null,
    token: await forgeToken(),
  });
}

export async function getGitLog(
  path: string,
  filePath?: string,
  page: { limit?: number; skip?: number } = {},
): Promise<GitCommit[]> {
  return invoke('git_log', {
    path,
    filePath: filePath ?? null,
    limit: page.limit ?? null,
    skip: page.skip ?? null,
  });
}

export async function getGitBranches(path: string): Promise<GitBranch[]> {
  return invoke('git_branches', { path });
}

export async function getCurrentBranch(path: string): Promise<string> {
  return invoke('git_current_branch', { path });
}

export async function checkoutBranch(path: string, branch: string): Promise<void> {
  await invoke('git_checkout', { path, branch });
}

export async function createBranch(path: string, name: string): Promise<void> {
  await invoke('git_create_branch', { path, name });
}

export async function hasRemoteChanges(path: string): Promise<boolean> {
  return invoke('git_has_remote_changes', { path });
}

export async function hasRemote(path: string): Promise<boolean> {
  return invoke('git_has_remote', { path });
}

export async function readGitignore(path: string): Promise<string[]> {
  return invoke('git_read_gitignore', { path });
}

export async function writeGitignore(path: string, patterns: string[]): Promise<void> {
  await invoke('git_write_gitignore', { path, patterns });
}

/**
 * Makes a workspace path repository-relative, which is the only form
 * `git show <commit>:<path>` accepts. Already-relative paths pass through.
 */
export function toRepoRelativePath(workspacePath: string, filePath: string): string {
  if (!workspacePath || !filePath.startsWith(workspacePath)) return filePath;
  return filePath.slice(workspacePath.length).replace(/^\/+/, '');
}

/**
 * Reads a file as it stood at a commit.
 *
 * The path is relativised here rather than at the call site. `git show` fails
 * on an absolute path, and of the two callers only one remembered to convert —
 * so restoring a version worked from the diff view and silently did nothing
 * from the history dropdown.
 */
export async function showFileAtCommit(path: string, commit: string, filePath: string): Promise<string> {
  return invoke('git_show_file', { path, commit, filePath: toRepoRelativePath(path, filePath) });
}

export async function addRemote(path: string, name: string, url: string): Promise<void> {
  await invoke('git_add_remote', { path, name, url });
}

export async function getRemoteUrl(path: string): Promise<string> {
  return invoke('git_get_remote_url', { path });
}

/**
 * The repository root containing a path, or null when it is not in one.
 *
 * Distinct from the workspace path on purpose: opening a subfolder of a
 * repository is ordinary, and a forge commit addresses files relative to the
 * repository root rather than to whatever folder happens to be open.
 */
export async function getRepoRoot(path: string): Promise<string | null> {
  try {
    const root = await invoke<string>('git_repo_root', { path });
    return root ? root : null;
  } catch {
    return null;
  }
}

export interface CloneResult {
  path: string;
  success: boolean;
  error?: string;
}

export async function cloneRepository(url: string, destination: string): Promise<CloneResult> {
  return invoke('git_clone', { url, destination });
}

export async function gitDiff(path: string, filePath: string, staged = false): Promise<string> {
  return invoke('git_diff', { path, filePath: toRepoRelativePath(path, filePath), staged });
}

export async function discardChanges(path: string, files: string[]): Promise<void> {
  const relFiles = files.map(f => toRepoRelativePath(path, f));
  await invoke('git_discard', { path, files: relFiles });
}

export async function undoLastCommit(path: string): Promise<void> {
  await invoke('git_undo_commit', { path });
}

export async function fetchChanges(path: string): Promise<void> {
  await invoke('git_fetch', { path, token: await forgeToken() });
}

export async function createGitCheckpoint(path: string, filePath: string, label?: string): Promise<GitCommit> {
  return invoke('git_create_checkpoint', { path, filePath: toRepoRelativePath(path, filePath), label });
}

export async function getGitCheckpoints(path: string, filePath?: string): Promise<GitCommit[]> {
  return invoke('git_checkpoint_log', { path, filePath: filePath ? toRepoRelativePath(path, filePath) : null });
}

