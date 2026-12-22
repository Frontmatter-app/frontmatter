import React, { useCallback } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { invoke } from '../filesystem/tauriCommands';
import { showAlertDialog } from '../lib/tauriDialog';
import { registry } from '../yjs/DocumentRegistry';
import { generateDraftFromMarkdown } from '../yjs/draftUtils';
import type { DocumentMeta } from '../types';
import type { EffectiveRepoPermissions } from '../permissions/useRepoPermissions';
import { canCreateInCurrentContext, canOpenLocalInCurrentContext } from './workspacePermissionGuards';
import { isPathInside } from './workspaceTypes';

interface OpsCtx {
  user: { id: string } | null;
  isAuthor: boolean;
  isRepoContext: boolean;
  perms: EffectiveRepoPermissions;
  workspacePath: string | null;
  currentDocumentId: string | null;
  documents: DocumentMeta[];
  openTabs: string[];
}

export function useWorkspaceOperations(
  ctx: OpsCtx,
  setters: {
    setWorkspacePath: (p: string | null) => void;
    setDocuments: React.Dispatch<React.SetStateAction<DocumentMeta[]>>;
    fetchDocs: () => Promise<unknown>;
    refreshDirectoryTree: () => Promise<void>;
    openDocument: (id: string) => void;
    closeDocument: (id: string) => void;
  },
) {
  const { user, isAuthor, isRepoContext, perms, workspacePath, currentDocumentId, documents, openTabs } = ctx;

  const handleCreateDocument = useCallback(async (title?: string) => {
    if (!(await canCreateInCurrentContext(isRepoContext, user, perms))) return;
    const newId = uuidv4();
    let fp: string | null = null;
    try { fp = await invoke<string | null>('pick_save_path', { suggestedTitle: 'Untitled Document' }); } catch {}
    await invoke('create_document', { id: newId, title: 'Untitled Document', content: '', filePath: fp });
    if (fp && workspacePath && currentDocumentId) {
      await invoke('open_file_in_new_window_command', { workspacePath, filePath: fp });
    } else {
      await setters.fetchDocs();
      if (fp) await setters.refreshDirectoryTree();
      setters.openDocument(newId);
    }
  }, [isRepoContext, user, perms, workspacePath, currentDocumentId, setters]);

  const handleCreateBlankDocument = useCallback(async (title?: string) => {
    if (!(await canCreateInCurrentContext(isRepoContext, user, perms))) return null;
    const newId = uuidv4();
    await invoke('create_document', { id: newId, title: title || 'Untitled Document', content: '', filePath: null });
    await setters.fetchDocs();
    setters.openDocument(newId);
    return newId;
  }, [isRepoContext, user, perms, setters]);

  const handleOpenExternalDocument = useCallback(async () => {
    if (!(await canOpenLocalInCurrentContext(isRepoContext, user, perms))) return;
    try {
      const file = await invoke<[string, string, string] | null>('open_external_file');
      if (file) setters.openDocument(file[0]);
    } catch (e) { console.error(e); }
  }, [isRepoContext, user, perms, setters]);

  const handleDeleteDocument = useCallback(async (id: string) => {
    try {
      await invoke('delete_document', { id });
      setters.closeDocument(id);
      await setters.fetchDocs();
    } catch (e) { console.error('Delete doc failed:', e); }
  }, [setters]);

  const handleOpenFileFromPath = useCallback(async (filePath: string) => {
    if (!(await canOpenLocalInCurrentContext(isRepoContext, user, perms))) return;
    try {
      if (workspacePath && isPathInside(workspacePath, filePath)) {
        if (currentDocumentId) await registry.saveDocument(currentDocumentId);
        const doc = await invoke<DocumentMeta>('open_or_import_file', { filePath });
        await setters.fetchDocs();
        setters.openDocument(doc.id);
      } else {
        if (currentDocumentId && workspacePath) {
          await invoke('open_file_in_new_window_command', { workspacePath, filePath });
        } else {
          const doc = await invoke<DocumentMeta>('open_or_import_file', { filePath });
          await setters.fetchDocs();
          setters.openDocument(doc.id);
          const ydoc = await registry.acquire(doc.id);
          const mk = ydoc.getText('markdown');
          const orig = mk.toString();
          const ol = generateDraftFromMarkdown(orig, false);
          ydoc.transact(() => {
            mk.delete(0, mk.length);
            if (ol) { ydoc.getText('draft').delete(0, ydoc.getText('draft').length); ydoc.getText('draft').insert(0, ol); }
            ydoc.getMap('meta').set('stage', 'draft');
          }, 'external-outline-only');
        }
      }
    } catch (e) {
      console.error('Open file failed:', e);
      await showAlertDialog('Cannot Open File', String(e));
    }
  }, [isRepoContext, user, perms, workspacePath, currentDocumentId, setters]);

  const handleCreateFileInWorkspace = useCallback(async (parentDir: string, name: string) => {
    try {
      const fp = await invoke<string>('create_file_on_disk', { parentDir, name });
      await setters.refreshDirectoryTree();
      await handleOpenFileFromPath(fp);
    } catch (e) { console.error('Create file failed:', e); throw e; }
  }, [setters, handleOpenFileFromPath]);

  const handleCreateFolderInWorkspace = useCallback(async (parentDir: string, name: string) => {
    try {
      await invoke('create_directory_on_disk', { parentDir, name });
      await setters.refreshDirectoryTree();
    } catch (e) { console.error('Create dir failed:', e); throw e; }
  }, [setters]);

  const handleDeleteFileOrFolder = useCallback(async (filePath: string) => {
    try {
      await invoke('delete_file_or_dir_on_disk', { path: filePath });
      for (const d of documents.filter(d => d.file_path && isPathInside(filePath, d.file_path))) {
        setters.closeDocument(d.id);
        await invoke('delete_document', { id: d.id });
      }
      await setters.fetchDocs();
      await setters.refreshDirectoryTree();
    } catch (e) { console.error('Delete failed:', e); }
  }, [documents, setters]);

  const handleOpenWorkspace = useCallback(async () => {
    if (!(await canOpenLocalInCurrentContext(isRepoContext, user, perms))) return;
    const result = await invoke<{ path: string; is_valid: boolean } | null>('open_workspace');
    if (result?.is_valid) setters.setWorkspacePath(result.path);
  }, [isRepoContext, user, perms, setters]);

  return {
    handleCreateDocument, handleCreateBlankDocument, handleOpenExternalDocument, handleDeleteDocument,
    handleOpenFileFromPath, handleCreateFileInWorkspace, handleCreateFolderInWorkspace,
    handleDeleteFileOrFolder, handleOpenWorkspace,
  };
}
