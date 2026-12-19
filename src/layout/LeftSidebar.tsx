import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as Y from 'yjs';
import { useWorkspace } from '../workspace/WorkspaceProvider';
import { cn } from '../lib/utils';
import { registry } from '../yjs/DocumentRegistry';
import { useOutline } from '../hooks/useOutline';
import { useSidebarContext } from './SidebarContext';
import { invoke } from '../filesystem/tauriCommands';
import { localNodeKey } from './leftSidebar/explorerModel';
import { localAncestorKeys, useExplorerExpansion } from './leftSidebar/explorerExpansion';
import { useLocalExplorerSource } from './leftSidebar/sources/useLocalExplorerSource';
import { ExplorerView, type InlineCreateFolderTarget } from './leftSidebar/ExplorerView';
import { OutlineView } from './leftSidebar/OutlineView';
import { VersionControlPanel } from './leftSidebar/VersionControlPanel';
import { ContextMenuActions, type ExplorerContextTarget } from './leftSidebar/ContextMenuActions';

export function LeftSidebar({ className, style }: { className?: string; style?: React.CSSProperties }) {
  const {
    documents, openTabs, currentDocumentId, workspacePath, directoryTree,
    refreshDirectoryTree, openWorkspace, openDocument, closeDocument, refreshDocuments,
    openFileFromPath, createFileInWorkspace, createFolderInWorkspace,
    deleteFileOrFolderFromWorkspace,
  } = useWorkspace();

  const { user, isRepoContext, perms } = useSidebarContext();

  const [ydoc, setYdoc] = useState<Y.Doc | null>(null);
  const [contextTarget, setContextTarget] = useState<ExplorerContextTarget | null>(null);
  const expandAll = useExplorerExpansion(state => state.expandAll);
  const resetExpansion = useExplorerExpansion(state => state.reset);

  const localSource = useLocalExplorerSource({
    workspacePath, directoryTree, isRepoContext, user, perms,
    openFileFromPath, createFileInWorkspace, createFolderInWorkspace,
    deleteFileOrFolderFromWorkspace, refreshDirectoryTree, openWorkspace,
  });

  /**
   * One source, since the cloud one went.
   *
   * `ExplorerView` still takes a list, and the context menu still asks for the
   * *other* source when offering to move a node between panes. Both stay: a
   * repository-backed second pane is the shape that replaces the Firestore one,
   * and reducing the list to a single value now would have to be undone then.
   */
  const sources = useMemo(() => [localSource], [localSource]);

  const currentDocument = useMemo(
    () => documents.find(d => d.id === currentDocumentId) ?? null,
    [documents, currentDocumentId],
  );

  // A document with no `file_path` has no row in the tree to highlight — the
  // tree is a directory listing. It used to get a `cloud:doc:` key, which named
  // a node in the pane that is gone.
  const nodeKeyForDocument = useCallback((id: string) => {
    const document = documents.find(d => d.id === id);
    return document?.file_path ? localNodeKey(document.file_path) : null;
  }, [documents]);

  const activeKey = useMemo(
    () => (currentDocumentId ? nodeKeyForDocument(currentDocumentId) : null),
    [currentDocumentId, nodeKeyForDocument],
  );

  const openKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const id of openTabs) {
      const key = nodeKeyForDocument(id);
      if (key) keys.add(key);
    }
    return keys;
  }, [openTabs, nodeKeyForDocument]);

  // Reveal the active document by expanding its ancestors. Expansion is
  // additive, so this never collapses anything the user opened by hand.
  useEffect(() => {
    if (!currentDocument) return;
    if (currentDocument.file_path && workspacePath) {
      expandAll(localAncestorKeys(workspacePath, currentDocument.file_path));
    }
  }, [currentDocument, workspacePath, expandAll]);

  // Expansion keys are workspace-scoped paths; carrying them into a different
  // workspace would leave stale entries accumulating for the session.
  useEffect(() => { resetExpansion(); }, [workspacePath, resetExpansion]);

  useEffect(() => {
    if (!currentDocumentId) {
      setYdoc(null);
      return;
    }
    let active = true;
    registry.acquire(currentDocumentId).then(doc => {
      if (!active) { registry.release(currentDocumentId); return; }
      setYdoc(doc);
    });
    return () => {
      active = false;
      registry.release(currentDocumentId);
    };
  }, [currentDocumentId]);

  const [inlineCreateTarget, setInlineCreateTarget] = useState<InlineCreateFolderTarget | null>(null);

  const handleStartInlineCreateFolder = useCallback((parentNode: ExplorerContextTarget['node'] | null, source: ExplorerContextTarget['source']) => {
    setInlineCreateTarget({
      sourceId: source.id,
      parentKey: parentNode ? parentNode.key : null,
      parentNode,
    });
  }, []);

  const handleCommitInlineCreateFolder = useCallback(async (name: string) => {
    if (!inlineCreateTarget) return;
    const source = sources.find(s => s.id === inlineCreateTarget.sourceId);
    if (source) {
      await source.createFolder(inlineCreateTarget.parentNode, name);
    }
    setInlineCreateTarget(null);
  }, [inlineCreateTarget, sources]);

  const handleCancelInlineCreateFolder = useCallback(() => {
    setInlineCreateTarget(null);
  }, []);

  const markdownOutline = useOutline(ydoc ? ydoc.getText('markdown') : null);

  const handleContextMenu = useCallback<
    (x: number, y: number, node: ExplorerContextTarget['node'], source: ExplorerContextTarget['source']) => void
  >((x, y, node, source) => setContextTarget({ x, y, node, source }), []);

  return (
    <div className={cn('px-4 py-6 flex flex-col h-full overflow-hidden', className)} style={style}>
      <div className="flex-1 overflow-y-auto min-h-0 pr-1 flex flex-col gap-3">
        <ExplorerView
          sources={sources}
          activeKey={activeKey}
          openKeys={openKeys}
          onContextMenu={handleContextMenu}
          inlineCreate={inlineCreateTarget}
          onStartInlineCreateFolder={handleStartInlineCreateFolder}
          onCommitInlineCreateFolder={handleCommitInlineCreateFolder}
          onCancelInlineCreateFolder={handleCancelInlineCreateFolder}
        />
        <OutlineView outline={markdownOutline} hasDocument={!!currentDocumentId} />
      </div>

      <VersionControlPanel ydoc={ydoc} currentDocumentId={currentDocumentId} />

      <ContextMenuActions
        target={contextTarget}
        onClose={() => setContextTarget(null)}
        onStartInlineCreateFolder={handleStartInlineCreateFolder}
      />
    </div>
  );
}
