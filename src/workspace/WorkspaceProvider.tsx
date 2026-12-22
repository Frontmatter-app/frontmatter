import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { listen } from '@tauri-apps/api/event';
import { invoke } from '../filesystem/tauriCommands';
import { useRepoPermissions } from '../permissions/useRepoPermissions';
import { useWorkspaceDocuments } from './useWorkspaceDocuments';
import { useWorkspaceInit } from './useWorkspaceInit';
import { useWorkspaceTabRestore } from './useWorkspaceTabRestore';
import { useWorkspacePersistence } from './useWorkspacePersistence';
import { useFileChangeListener, useManualSave, useCloseHandler } from './useWorkspaceEventListeners';
import { useWorkspaceOperations } from './useWorkspaceOperations';
import { useMenuEvents } from './useMenuEvents';
import { useShallowMemo } from '../lib/useShallowMemo';
import type { WorkspaceContextType } from './workspaceTypes';
import type { DocumentMeta } from '../types';

const WorkspaceContext: React.Context<WorkspaceContextType | null> =
  import.meta.hot?.data?.workspaceContext ??
  createContext<WorkspaceContextType | null>(null);

if (import.meta.hot?.data) {
  import.meta.hot.data.workspaceContext = WorkspaceContext;
}

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [currentDocumentId, setCurrentDocumentId] = useState<string | null>(null);
  const [workspacePath, setWorkspacePath] = useState<string | null>(null);
  const perms = useRepoPermissions(workspacePath);
  const isRepoContext = perms.isRepoContext;
  const [isInitializing, setIsInitializing] = useState(true);
  const [directoryTree, setDirectoryTree] = useState<any>(null);
  const [activeHeading, setActiveHeading] = useState<string | null>(null);
  const [activeVersionId, setActiveVersionId] = useState<string | null>(null);
  const [activeAnnotationId, setActiveAnnotationId] = useState<string | null>(null);
  const [activeSuggestionId, setActiveSuggestionId] = useState<string | null>(null);
  const [showHidden, setShowHidden] = useState(false);

  const { documents, setDocuments } = useWorkspaceDocuments();

  const fetchDocs = useCallback(async () => {
    try {
      if (workspacePath) {
        // `stage` is TEXT in SQLite, so Rust hands it back as a plain string.
        // Narrowing to the Stage union is an assertion this boundary owns.
        const data = (await invoke('get_documents')) as DocumentMeta[];
        setDocuments(data || []);
        return data || [];
      }
    } catch { /* ignore */ }
    return [];
  }, [workspacePath, setDocuments]);

  const refreshDirectoryTree = useCallback(async () => {
    try {
      if (workspacePath) {
        const tree = await invoke('get_directory_tree', { workspacePath, showHidden });
        setDirectoryTree(tree);
      }
    } catch { /* ignore */ }
  }, [workspacePath, showHidden]);

  const toggleShowHidden = useCallback(() => {
    setShowHidden(prev => !prev);
  }, []);

  const openDocument = useCallback((id: string) => {
    setOpenTabs(prev => prev.includes(id) ? prev : [...prev, id]);
    setCurrentDocumentId(id);
    setActiveVersionId(null);
  }, []);

  const opsRef = useRef<any>(null);

  const closeDocument = useCallback((id: string) => {
    setOpenTabs(prev => {
      const next = prev.filter(d => d !== id);
      return next;
    });
    setCurrentDocumentId(prev => {
      if (prev !== id) return prev;
      const remaining = openTabs.filter(d => d !== id);
      return remaining.length > 0 ? remaining[remaining.length - 1] : null;
    });
    setActiveVersionId(null);
  }, [openTabs]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.metaKey && e.shiftKey && e.key === '.') {
        e.preventDefault();
        toggleShowHidden();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [toggleShowHidden]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    listen('workspace-reconciled', () => {
      fetchDocs();
      refreshDirectoryTree();
    }).then(fn => { unlisten = fn; });
    return () => { if (unlisten) unlisten(); };
  }, [fetchDocs, refreshDirectoryTree]);

  useWorkspaceInit({ setWorkspacePath, setIsInitializing, fetchDocs, openDocument });

  const ops = useWorkspaceOperations(
    { user: null, isAuthor: true, isRepoContext, perms, workspacePath, currentDocumentId, documents, openTabs },
    { setWorkspacePath, setDocuments, fetchDocs, refreshDirectoryTree, openDocument, closeDocument },
  );
  opsRef.current = ops;

  useWorkspaceTabRestore({
    workspacePath, documents, setOpenTabs, setCurrentDocumentId,
    refreshDocuments: fetchDocs, refreshDirectoryTree,
  });

  useEffect(() => {
    const onNavigateSource = (e: Event) => {
      const detail = (e as CustomEvent).detail as { documentPath?: string; startLine?: number } | undefined;
      const targetPath = detail?.documentPath?.trim();
      if (!targetPath) return;
      const lineIdx = Math.max(0, (detail?.startLine ?? 1) - 1);

      const norm = (p: string) => p.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
      const targetNorm = norm(targetPath);

      // Virtual cloud doc format `__cloud__/<docId>.md`
      const cloudMatch = targetNorm.match(/^__cloud__\/(.+)\.md$/);
      if (cloudMatch) {
        const targetId = cloudMatch[1];
        if (targetId === currentDocumentId) {
          window.dispatchEvent(new CustomEvent('editor-scroll-to-line', { detail: { lineIndex: lineIdx } }));
        } else {
          (window as any).__pendingScrollLine = lineIdx;
          openDocument(targetId);
        }
        return;
      }

      const matchedDoc = documents.find((d: any) => {
        const fp = d?.file_path ? norm(String(d.file_path)) : '';
        if (!fp) return false;
        return fp === targetNorm || fp.endsWith(`/${targetNorm}`) || targetNorm.endsWith(`/${fp}`);
      });

      if (matchedDoc && matchedDoc.id === currentDocumentId) {
        window.dispatchEvent(new CustomEvent('editor-scroll-to-line', { detail: { lineIndex: lineIdx } }));
        return;
      }

      (window as any).__pendingScrollLine = lineIdx;
      if (matchedDoc) {
        openDocument(matchedDoc.id);
        return;
      }

      if (workspacePath && opsRef.current?.handleOpenFileFromPath) {
        const absPath = targetPath.startsWith('/')
          ? targetPath
          : `${workspacePath.replace(/\/+$/, '')}/${targetPath.replace(/^\/+/, '')}`;
        void opsRef.current.handleOpenFileFromPath(absPath);
      }
    };

    window.addEventListener('workspace-navigate-to-source', onNavigateSource);
    return () => window.removeEventListener('workspace-navigate-to-source', onNavigateSource);
  }, [currentDocumentId, documents, workspacePath, openDocument]);

  useWorkspacePersistence({ workspacePath, openTabs, currentDocumentId });

  useFileChangeListener(workspacePath);
  useManualSave(currentDocumentId);
  useCloseHandler({ currentDocumentId, documents, workspacePath });

  const overlay = useMenuEvents({
    workspacePath, currentDocumentId, openExternalDocument: ops.handleOpenExternalDocument,
    openWorkspace: ops.handleOpenWorkspace, openFileFromPath: ops.handleOpenFileFromPath,
    createDocument: ops.handleCreateDocument, refreshDirectoryTree,
  });

  // Built inline this object was fresh on every render, so all nine consumers
  // re-rendered whenever any single piece of workspace state changed.
  const value = useShallowMemo<WorkspaceContextType>({
    documents, openTabs, currentDocumentId, workspacePath,
    isInitializing, directoryTree, refreshDirectoryTree, refreshDocuments: fetchDocs,
    openWorkspace: ops.handleOpenWorkspace,
    openDocument, closeDocument, createDocument: ops.handleCreateDocument,
    createBlankDocument: ops.handleCreateBlankDocument,
    openExternalDocument: ops.handleOpenExternalDocument, deleteDocument: ops.handleDeleteDocument,
    openFileFromPath: ops.handleOpenFileFromPath, createFileInWorkspace: ops.handleCreateFileInWorkspace,
    createFolderInWorkspace: ops.handleCreateFolderInWorkspace,
    deleteFileOrFolderFromWorkspace: ops.handleDeleteFileOrFolder,
    activeHeading, setActiveHeading, activeVersionId, setActiveVersionId,
    activeAnnotationId, setActiveAnnotationId, activeSuggestionId, setActiveSuggestionId,
    showHidden, toggleShowHidden,
  });

  return (
    <WorkspaceContext.Provider value={value}>
      {children}
      {overlay}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace(): WorkspaceContextType {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error('useWorkspace must be used within a WorkspaceProvider');
  }
  return ctx;
}
