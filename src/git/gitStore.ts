import { create } from 'zustand';
import { GitBranch, GitCommit, GitStatus, RepoStatus } from './types';

/** One document's slice of history, with the HEAD it was read at. */
export interface FileHistory {
  commits: GitCommit[];
  checkpoints: GitCommit[];
  /** HEAD when this was fetched; a different HEAD means it is stale. */
  head: string;
  hasMore: boolean;
  loading: boolean;
  /** Set when the log could not be read, as opposed to being empty. */
  error: string | null;
}

interface GitStore {
  repoStatus: RepoStatus;
  workspacePath: string | null;
  setRepoStatus: (status: RepoStatus) => void;
  setWorkspacePath: (path: string | null) => void;

  status: GitStatus | null;
  setStatus: (status: GitStatus | null) => void;

  /**
   * HEAD's commit hash, or '' before the first commit. History is keyed on
   * this rather than on `status`, which changes on every save and stage.
   */
  headHash: string | null;
  setHeadHash: (hash: string | null) => void;

  /** Commits not yet on any remote, for flagging them in history. */
  unpushed: string[];
  setUnpushed: (hashes: string[]) => void;

  /** Per-document history, keyed by the document's file path. */
  fileHistory: Record<string, FileHistory>;
  setFileHistory: (filePath: string, history: FileHistory) => void;
  clearFileHistory: () => void;

  /** Branch and remote facts. They change on specific actions, not per save. */
  branches: GitBranch[];
  setBranches: (branches: GitBranch[]) => void;
  remoteExists: boolean;
  setRemoteExists: (v: boolean) => void;
  remoteUrl: string;
  setRemoteUrl: (url: string) => void;

  isCommitting: boolean;
  setIsCommitting: (v: boolean) => void;
  isPushing: boolean;
  setIsPushing: (v: boolean) => void;
  isPulling: boolean;
  setIsPulling: (v: boolean) => void;
  isFetching: boolean;
  setIsFetching: (v: boolean) => void;

  lastCommittedSha: string | null;
  lastCommittedMessage: string | null;
  setLastCommitted: (sha: string | null, message?: string | null) => void;

  error: string | null;
  setError: (e: string | null) => void;

  /**
   * Whether the upstream has commits this branch does not. Kept apart from
   * `error` — "the remote moved on" is ordinary news, and rendering it as an
   * error meant a routine fetch result looked like a failure.
   */
  behindRemote: boolean;
  setBehindRemote: (v: boolean) => void;

  branchMenuOpen: boolean;
  setBranchMenuOpen: (v: boolean) => void;
  newBranchName: string;
  setNewBranchName: (v: string) => void;

  /** Forgets everything read from the previous workspace. */
  reset: () => void;
}

const emptyWorkspaceState = {
  repoStatus: 'unknown' as RepoStatus,
  status: null,
  headHash: null,
  unpushed: [] as string[],
  fileHistory: {} as Record<string, FileHistory>,
  branches: [] as GitBranch[],
  remoteExists: false,
  remoteUrl: '',
  error: null,
  behindRemote: false,
  lastCommittedSha: null,
  lastCommittedMessage: null,
  isFetching: false,
};

export const useGitStore = create<GitStore>((set) => ({
  ...emptyWorkspaceState,
  workspacePath: null,
  setRepoStatus: (repoStatus) => set({ repoStatus }),
  setWorkspacePath: (workspacePath) => set({ workspacePath }),

  setStatus: (status) => set({ status }),
  setHeadHash: (headHash) => set({ headHash }),
  setUnpushed: (unpushed) => set({ unpushed }),

  setFileHistory: (filePath, history) =>
    set((s) => ({ fileHistory: { ...s.fileHistory, [filePath]: history } })),
  clearFileHistory: () => set({ fileHistory: {} }),

  setBranches: (branches) => set({ branches }),
  setRemoteExists: (remoteExists) => set({ remoteExists }),
  setRemoteUrl: (remoteUrl) => set({ remoteUrl }),

  isCommitting: false,
  setIsCommitting: (isCommitting) => set({ isCommitting }),
  isPushing: false,
  setIsPushing: (isPushing) => set({ isPushing }),
  isPulling: false,
  setIsPulling: (isPulling) => set({ isPulling }),
  isFetching: false,
  setIsFetching: (isFetching) => set({ isFetching }),

  lastCommittedSha: null,
  lastCommittedMessage: null,
  setLastCommitted: (lastCommittedSha, lastCommittedMessage = null) => set({ lastCommittedSha, lastCommittedMessage }),

  setError: (error) => set({ error }),
  setBehindRemote: (behindRemote) => set({ behindRemote }),

  branchMenuOpen: false,
  setBranchMenuOpen: (branchMenuOpen) => set({ branchMenuOpen }),
  newBranchName: '',
  setNewBranchName: (newBranchName) => set({ newBranchName }),

  reset: () => set({ ...emptyWorkspaceState }),
}));
