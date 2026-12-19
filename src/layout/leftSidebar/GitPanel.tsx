import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, AlertCircle } from 'lucide-react';
import { useWorkspace } from '../../workspace/WorkspaceProvider';
import { useGitStore } from '../../git/gitStore';
import * as git from '../../git/gitController';
import { useWorkspacePermissions } from '../../permissions/useRepoPermissions';
import { useSettingsStore } from '../../settings/settingsStore';
import { GitHeaderBar, RemoteSection, ChangesSection } from './gitPanelSections';
import { CommitDocumentSection } from '../../forge/CommitDocumentSection';
import type * as Y from 'yjs';

/**
 * The Version Control section of the left sidebar.
 *
 * Provides a clean, modern Git interface with branch management,
 * ahead/behind sync indicator, staged/unstaged changes, inline diff preview,
 * keyboard shortcuts, and undo commit.
 */
export function GitPanel({ ydoc = null }: { ydoc?: Y.Doc | null }) {
  const {
    workspacePath,
    currentDocumentId,
    documents,
    openDocument,
    openFileFromPath,
    setActiveVersionId,
  } = useWorkspace();

  const store = useGitStore();
  const { settings } = useSettingsStore();
  const vc = settings.versionControl;
  const perms = useWorkspacePermissions();
  const isAdmin = perms.isAdmin;
  const isRepoContext = perms.isRepoContext;

  const [gitOpen, setGitOpen] = useState(false);
  const [commitMessage, setCommitMessage] = useState('');
  const [branchSectionOpen, setBranchSectionOpen] = useState(false);
  const [newBranchName, setNewBranchName] = useState('');
  const [remoteSectionOpen, setRemoteSectionOpen] = useState(false);
  const [addRemoteUrl, setAddRemoteUrl] = useState('');
  const [addingRemote, setAddingRemote] = useState(false);
  const [commitAction, setCommitAction] = useState<'commit' | 'commit_push'>('commit');
  const [commitDropdownOpen, setCommitDropdownOpen] = useState(false);

  const canInit   = !isRepoContext || isAdmin || perms.gitInit;
  const canCommit = !isRepoContext || isAdmin || perms.gitCommit;
  const canPush   = !isRepoContext || isAdmin || perms.gitPush;
  const canBranch = !isRepoContext || isAdmin || perms.gitBranch;

  // Opening the section is the one moment the remote check is worth its latency.
  useEffect(() => { if (gitOpen) void git.checkRemote(); }, [gitOpen]);

  const handleCommitAction = async () => {
    if (!commitMessage.trim() || !canCommit) return;
    const entries = store.status?.entries ?? [];
    const staged = entries.filter(e => e.staged);
    const unstaged = entries.filter(e => !e.staged);

    // If nothing is explicitly staged, stage all changes so commit just works
    if (staged.length === 0 && unstaged.length > 0) {
      await git.stage([]);
    }

    const ok = await git.commit(commitMessage, { push: commitAction === 'commit_push' && canPush });
    if (ok) setCommitMessage('');
  };

  const handleSwitchBranch = async (name: string) => {
    if (await git.switchBranch(name)) setBranchSectionOpen(false);
  };

  const handleCreateBranch = async () => {
    if (await git.createAndSwitchBranch(newBranchName)) {
      setNewBranchName('');
      setBranchSectionOpen(false);
    }
  };

  const handleAddRemote = async () => {
    if (!addRemoteUrl.trim()) return;
    setAddingRemote(true);
    try {
      if (await git.connectRemote(addRemoteUrl)) {
        setAddRemoteUrl('');
        setRemoteSectionOpen(false);
      }
    } finally {
      setAddingRemote(false);
    }
  };

  const handleSelectDiff = async (relPath: string) => {
    if (!workspacePath) return;
    const cleanWorkspace = workspacePath.replace(/[/\\]+$/, '');
    const cleanRel = relPath.replace(/^[/\\]+/, '');
    const targetFullPath = `${cleanWorkspace}/${cleanRel}`;

    const matchingDoc = documents.find(d => {
      if (!d.file_path) return false;
      return (
        d.file_path === targetFullPath ||
        d.file_path.replace(/\\/g, '/') === targetFullPath.replace(/\\/g, '/')
      );
    });

    if (matchingDoc && matchingDoc.id === currentDocumentId) {
      setActiveVersionId('HEAD');
    } else if (matchingDoc) {
      openDocument(matchingDoc.id);
      setActiveVersionId('HEAD');
    } else if (openFileFromPath) {
      await openFileFromPath(targetFullPath);
      setActiveVersionId('HEAD');
    }
  };

  if (!vc.enabled) return null;
  if (!workspacePath) return null;

  if (store.repoStatus === 'git-not-found') {
    return (
      <div className="border-t border-[var(--editor-fenced-code-border)] pt-4 mt-4 flex-shrink-0">
        <p className="px-3 py-2 text-[11px] text-[var(--editor-deleted-text-color)] opacity-70">
          Git is not installed, so version control is unavailable.
        </p>
      </div>
    );
  }

  if (store.repoStatus === 'not-repo') {
    if (isRepoContext && !isAdmin && !canInit) return null;
    return (
      <div className="border-t border-[var(--editor-fenced-code-border)] pt-4 mt-4 flex-shrink-0">
        <button
          onClick={() => { void git.initialize(); }}
          className="flex items-center gap-2 w-full px-3 py-2 text-xs font-medium text-[var(--editor-text-color)] bg-[var(--editor-secondary-bg)] hover:bg-black/5 dark:hover:bg-white/5 border border-[var(--editor-fenced-code-border)] rounded-lg transition cursor-pointer"
        >
          <span>Initialize Git Repository</span>
        </button>
      </div>
    );
  }

  if (store.repoStatus !== 'repo') return null;

  const status = store.status;
  const entries = status?.entries ?? [];
  const staged = entries.filter(e => e.staged);
  const unstaged = entries.filter(e => !e.staged);
  const hasChanges = entries.length > 0;
  const aheadCount = status?.ahead ?? 0;
  const behindCount = status?.behind ?? 0;
  const isSyncing = store.isPulling || store.isPushing || store.isFetching;

  return (
    <div className="border-t border-[var(--editor-fenced-code-border)] pt-4 mt-4 flex-shrink-0 flex flex-col text-[var(--editor-text-color)]">
      <button
        onClick={() => setGitOpen(o => !o)}
        className="flex items-center justify-between w-full px-2 py-1 rounded-md hover:bg-[var(--editor-secondary-bg)] transition cursor-pointer"
      >
        <div className="flex items-center gap-2">
          {gitOpen ? (
            <ChevronDown className="w-3.5 h-3.5 opacity-50" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 opacity-50" />
          )}
          <span className="text-[10px] font-bold text-[var(--editor-deleted-text-color)] tracking-wider uppercase">
            Version Control
          </span>
        </div>
        {hasChanges && (
          <span className="px-1.5 py-0.2 rounded-full bg-[var(--editor-secondary-bg)] border border-[var(--editor-fenced-code-border)] text-[var(--editor-caret-color)] text-[10px] font-bold">
            {entries.length}
          </span>
        )}
      </button>

      {gitOpen && (
        <div className="flex flex-col pl-4 mt-2 gap-3 text-xs">
          {store.error && (
            <div className="flex items-center gap-1.5 px-2 py-1 rounded text-[10px] text-[var(--editor-deleted-strike-color)] bg-[var(--editor-deleted-bg-color)] border border-[var(--editor-fenced-code-border)]">
              <AlertCircle className="w-3 h-3 flex-shrink-0" />
              <span className="truncate">{store.error}</span>
            </div>
          )}

          <GitHeaderBar
            currentBranch={status?.branch || 'main'}
            branches={store.branches}
            canBranch={canBranch}
            branchSectionOpen={branchSectionOpen}
            setBranchSectionOpen={setBranchSectionOpen}
            newBranchName={newBranchName}
            setNewBranchName={setNewBranchName}
            onSwitchBranch={handleSwitchBranch}
            onCreateBranch={handleCreateBranch}
            aheadCount={aheadCount}
            behindCount={behindCount}
            isSyncing={isSyncing}
            onSync={() => { void git.sync(); }}
            onFetch={() => { void git.fetch(); }}
            remoteExists={store.remoteExists}
          />

          <ChangesSection
            staged={staged}
            unstaged={unstaged}
            hasChanges={hasChanges}
            canCommit={canCommit}
            commitMessage={commitMessage}
            setCommitMessage={setCommitMessage}
            commitAction={commitAction}
            setCommitAction={setCommitAction}
            commitDropdownOpen={commitDropdownOpen}
            setCommitDropdownOpen={setCommitDropdownOpen}
            isCommitting={store.isCommitting}
            isPushing={store.isPushing}
            lastCommittedSha={store.lastCommittedSha}
            onUndoCommit={() => { void git.undoCommit(); }}
            onStageAll={(e) => { e.stopPropagation(); void git.stage([]); }}
            onUnstageAll={(e) => { e.stopPropagation(); void git.unstage([]); }}
            onDiscardAll={(e) => {
              e.stopPropagation();
              const paths = unstaged.map(u => u.path);
              if (paths.length) void git.discard(paths);
            }}
            onStageFile={(fp) => { void git.stage([fp]); }}
            onUnstageFile={(fp) => { void git.unstage([fp]); }}
            onDiscardFile={(fp) => { void git.discard([fp]); }}
            onSelectDiff={handleSelectDiff}
            onCommit={handleCommitAction}
          />

          <RemoteSection
            remoteExists={store.remoteExists}
            remoteSectionOpen={remoteSectionOpen}
            setRemoteSectionOpen={setRemoteSectionOpen}
            addRemoteUrl={addRemoteUrl}
            setAddRemoteUrl={setAddRemoteUrl}
            addingRemote={addingRemote}
            onAddRemote={handleAddRemote}
            isRepoContext={isRepoContext}
          />

          <CommitDocumentSection
            workspacePath={workspacePath}
            documentId={currentDocumentId}
            filePath={documents.find(d => d.id === currentDocumentId)?.file_path}
            ydoc={ydoc}
            active={gitOpen}
          />
        </div>
      )}
    </div>
  );
}
