import { beforeEach, describe, expect, it, vi } from 'vitest';

const getGitLog = vi.fn();
const getGitCheckpoints = vi.fn();
vi.mock('./gitCommands', () => ({
  getGitLog: (...args: unknown[]) => getGitLog(...args),
  getGitCheckpoints: (...args: unknown[]) => getGitCheckpoints(...args),
  createGitCheckpoint: vi.fn(),
  discardChanges: vi.fn(),
  undoLastCommit: vi.fn(),
  fetchChanges: vi.fn(),
  gitDiff: vi.fn(),
  addRemote: vi.fn(), checkGitAvailable: vi.fn(), checkIsRepo: vi.fn(), checkoutBranch: vi.fn(),
  commitChanges: vi.fn(), createBranch: vi.fn(), ensureGitIgnores: vi.fn(), getGitBranches: vi.fn(),
  getGitStatus: vi.fn(), getHeadHash: vi.fn(), getRemoteUrl: vi.fn(), getUnpushed: vi.fn(),
  hasRemote: vi.fn(), hasRemoteChanges: vi.fn(), initRepo: vi.fn(), pullChanges: vi.fn(),
  pushChanges: vi.fn(), stageFiles: vi.fn(), unstageFiles: vi.fn(),
}));
vi.mock('../lib/tauriDialog', () => ({ showAlertDialog: vi.fn() }));

import { HISTORY_PAGE_SIZE, friendlyGitError, loadFileHistory } from './gitController';
import { useGitStore } from './gitStore';
import { entryMatchesFile, summariseChanges } from './useGitHistory';

const commit = (n: number) => ({ hash: `h${n}`, shortHash: `s${n}`, message: `m${n}`, author: 'a', date: '2024-01-01T00:00:00Z' });

beforeEach(() => {
  getGitLog.mockReset();
  getGitCheckpoints.mockReset();
  getGitCheckpoints.mockResolvedValue([]);
  useGitStore.getState().reset();
  useGitStore.setState({ workspacePath: '/repo', repoStatus: 'repo', headHash: 'head1' });
});

describe('loadFileHistory', () => {
  it('rereads only when HEAD has moved', async () => {
    getGitLog.mockResolvedValue([commit(1)]);

    await loadFileHistory('/repo/a.md');
    await loadFileHistory('/repo/a.md');
    expect(getGitLog).toHaveBeenCalledTimes(1);

    useGitStore.setState({ headHash: 'head2' });
    await loadFileHistory('/repo/a.md');
    expect(getGitLog).toHaveBeenCalledTimes(2);
  });

  it('pages: asks for one extra to learn whether more exist, and appends', async () => {
    const full = Array.from({ length: HISTORY_PAGE_SIZE + 1 }, (_, i) => commit(i));
    getGitLog.mockResolvedValueOnce(full);
    await loadFileHistory('/repo/a.md');

    let entry = useGitStore.getState().fileHistory['/repo/a.md'];
    expect(entry.commits).toHaveLength(HISTORY_PAGE_SIZE);
    expect(entry.hasMore).toBe(true);
    expect(getGitLog).toHaveBeenLastCalledWith('/repo', '/repo/a.md', { limit: HISTORY_PAGE_SIZE + 1, skip: 0 });

    getGitLog.mockResolvedValueOnce([commit(900)]);
    await loadFileHistory('/repo/a.md', true);
    entry = useGitStore.getState().fileHistory['/repo/a.md'];
    expect(entry.commits).toHaveLength(HISTORY_PAGE_SIZE + 1);
    expect(entry.hasMore).toBe(false);
    expect(getGitLog).toHaveBeenLastCalledWith('/repo', '/repo/a.md', { limit: HISTORY_PAGE_SIZE + 1, skip: HISTORY_PAGE_SIZE });
  });

  it('records a failure rather than showing it as an empty history', async () => {
    getGitLog.mockRejectedValue(new Error('boom'));
    await loadFileHistory('/repo/a.md');
    expect(useGitStore.getState().fileHistory['/repo/a.md'].error).toBe('boom');
  });

  it('does not run git log before the first commit, but still loads checkpoints', async () => {
    useGitStore.setState({ headHash: '' });
    getGitCheckpoints.mockResolvedValueOnce([commit(42)]);
    await loadFileHistory('/repo/a.md');
    expect(getGitLog).not.toHaveBeenCalled();
    expect(getGitCheckpoints).toHaveBeenCalledWith('/repo', '/repo/a.md');
    expect(useGitStore.getState().fileHistory['/repo/a.md'].commits).toEqual([]);
    expect(useGitStore.getState().fileHistory['/repo/a.md'].checkpoints).toEqual([commit(42)]);
  });

  it('refetches when force is true even if HEAD has not moved', async () => {
    getGitLog.mockResolvedValue([commit(1)]);
    getGitCheckpoints.mockResolvedValueOnce([]).mockResolvedValueOnce([commit(2)]);

    await loadFileHistory('/repo/a.md');
    await loadFileHistory('/repo/a.md', false, true);

    expect(getGitCheckpoints).toHaveBeenCalledTimes(2);
    expect(useGitStore.getState().fileHistory['/repo/a.md'].checkpoints).toEqual([commit(2)]);
  });

  it('waits until HEAD is known', async () => {
    useGitStore.setState({ headHash: null });
    await loadFileHistory('/repo/a.md');
    expect(getGitLog).not.toHaveBeenCalled();
  });
});

describe('friendlyGitError', () => {
  it('translates the common failures and passes the rest through', () => {
    expect(friendlyGitError('! [rejected] (non-fast-forward)')).toBe('Your branch is behind. Pull first.');
    expect(friendlyGitError('nothing to commit, working tree clean')).toBe('There is nothing to commit.');
    expect(friendlyGitError('something else')).toBe('something else');
  });
});

describe('matching status entries to a document', () => {
  it('matches a repo-relative entry against an absolute path, even from a subfolder workspace', () => {
    expect(entryMatchesFile('book/ch1.md', '/Users/me/repo/book/ch1.md')).toBe(true);
    expect(entryMatchesFile('ch1.md', '/Users/me/repo/book/ch1.md')).toBe(true);
  });

  it('does not match a file that merely ends with the same letters', () => {
    expect(entryMatchesFile('h1.md', '/Users/me/repo/ch1.md')).toBe(false);
  });

  it('summarises staged and unstaged parts of one file', () => {
    const entries = [
      { path: 'a.md', staged: true, status: 'M' },
      { path: 'a.md', staged: false, status: 'M' },
      { path: 'other.md', staged: false, status: '?' },
    ];
    expect(summariseChanges(entries, '/r/a.md')).toEqual({ staged: true, unstaged: true, isNew: false });
    expect(summariseChanges(entries, '/r/other.md')).toEqual({ staged: false, unstaged: true, isNew: true });
    expect(summariseChanges(entries, '/r/clean.md')).toBeNull();
  });
});
