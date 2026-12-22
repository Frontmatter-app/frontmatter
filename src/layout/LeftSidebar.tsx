import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as Y from 'yjs';
import { useWorkspace } from '../workspace/WorkspaceProvider';
import { cn } from '../lib/utils';
import { registry } from '../yjs/DocumentRegistry';
import { useOutline } from '../hooks/useOutline';
import { useSidebarContext } from './SidebarContext';
import { localNodeKey, type ExplorerNode } from './leftSidebar/explorerModel';
import type { ExplorerSource } from './leftSidebar/explorerSource';
import { localAncestorKeys, useExplorerExpansion } from './leftSidebar/explorerExpansion';
import { useLocalExplorerSource } from './leftSidebar/sources/useLocalExplorerSource';
import { ExplorerView, type InlineCreateTarget } from './leftSidebar/ExplorerView';
import { OutlineView } from './leftSidebar/OutlineView';
import { ContextMenuActions, type ExplorerContextTarget } from './leftSidebar/ContextMenuActions';

export function LeftSidebar({ className, style }: { className?: string; style?: React.CSSProperties }) {
  const {
    documents, currentDocumentId, workspacePath, directoryTree,
    refreshDirectoryTree, openWorkspace,
    openFileFromPath, createFileInWorkspace, createFolderInWorkspace,
    deleteFileOrFolderFromWorkspace,
  } = useWorkspace();

  const { user, isRepoContext, perms } = useSidebarContext();

  const [ydoc, setYdoc] = useState<Y.Doc | null>(null);
  const [contextTarget, setContextTarget] = useState<ExplorerContextTarget | null>(null);
  const [inlineCreateTarget, setInlineCreateTarget] = useState<InlineCreateTarget | null>(null);
  const [inlineRenameKey, setInlineRenameKey] = useState<string | null>(null);
  const expandAll = useExplorerExpansion(state => state.expandAll);
  const resetExpansion = useExplorerExpansion(state => state.reset);

  const localSource = useLocalExplorerSource({
    workspacePath, directoryTree, isRepoContext, user, perms,
    openFileFromPath, createFileInWorkspace, createFolderInWorkspace,
    deleteFileOrFolderFromWorkspace, refreshDirectoryTree, openWorkspace,
  });

  const sources = useMemo(() => [localSource], [localSource]);

  const currentDocument = useMemo(
    () => documents.find(d => d.id === currentDocumentId) ?? null,
    [documents, currentDocumentId],
  );

  const activeKey = useMemo(
    () => (currentDocument?.file_path ? localNodeKey(currentDocument.file_path) : null),
    [currentDocument],
  );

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

  const handleStartInlineCreate = useCallback(
    (kind: 'file' | 'folder', parentNode: ExplorerNode | null, source: ExplorerSource) => {
      setInlineRenameKey(null);
      setInlineCreateTarget({
        kind,
        sourceId: source.id,
        parentKey: parentNode ? parentNode.key : null,
        parentNode,
      });
    },
    [],
  );

  const handleCommitInlineCreate = useCallback(async (name: string) => {
    if (!inlineCreateTarget) return;
    const source = sources.find(s => s.id === inlineCreateTarget.sourceId);
    const { kind, parentNode } = inlineCreateTarget;
    setInlineCreateTarget(null);
    if (!source) return;
    if (kind === 'folder') {
      await source.createFolder(parentNode, name);
    } else {
      await source.createFile(parentNode, name);
    }
  }, [inlineCreateTarget, sources]);

  const handleCancelInlineCreate = useCallback(() => {
    setInlineCreateTarget(null);
  }, []);

  const handleStartRename = useCallback((node: ExplorerNode, _source: ExplorerSource) => {
    setInlineCreateTarget(null);
    setInlineRenameKey(node.key);
  }, []);

  const handleCommitRename = useCallback(async (node: ExplorerNode, source: ExplorerSource, newName: string) => {
    setInlineRenameKey(null);
    await source.rename(node, newName);
  }, []);

  const handleCancelRename = useCallback(() => {
    setInlineRenameKey(null);
  }, []);

  const markdownOutline = useOutline(ydoc ? ydoc.getText('markdown') : null);

  const handleContextMenu = useCallback<
    (x: number, y: number, node: ExplorerNode | null, source: ExplorerSource) => void
  >((x, y, node, source) => setContextTarget({ x, y, node, source }), []);

  return (
    <div className={cn('px-4 py-6 flex flex-col h-full overflow-hidden', className)} style={style}>
      <div className="flex-1 overflow-y-auto min-h-0 pr-1 flex flex-col gap-3">
        <ExplorerView
          sources={sources}
          activeKey={activeKey}
          onContextMenu={handleContextMenu}
          inlineCreate={inlineCreateTarget}
          onStartInlineCreate={handleStartInlineCreate}
          onCommitInlineCreate={handleCommitInlineCreate}
          onCancelInlineCreate={handleCancelInlineCreate}
          inlineRenameKey={inlineRenameKey}
          onStartRename={handleStartRename}
          onCommitRename={handleCommitRename}
          onCancelRename={handleCancelRename}
        />
        <OutlineView outline={markdownOutline} hasDocument={!!currentDocumentId} />
      </div>

      <ContextMenuActions
        target={contextTarget}
        workspacePath={workspacePath}
        onClose={() => setContextTarget(null)}
        onStartInlineCreate={handleStartInlineCreate}
        onStartInlineRename={handleStartRename}
      />
    </div>
  );
}
