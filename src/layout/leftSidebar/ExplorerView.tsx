import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronsDownUp, FilePlus, FolderOpen, FolderPlus, Search, X } from 'lucide-react';
import { cn } from '../../lib/utils';
import type { ExplorerNode as Node } from './explorerModel';
import { filterTree, walkTree } from './explorerModel';
import type { ExplorerSource } from './explorerSource';
import { ExplorerNode, EXPLORER_DRAG_TYPE, type DragPayload } from './ExplorerNode';
import { useExplorerExpansion } from './explorerExpansion';
import { InlineNodeInput } from './InlineFolderInput';
import { SidebarSection } from './SidebarSection';

export interface InlineCreateTarget {
  kind: 'file' | 'folder';
  sourceId: string;
  parentKey: string | null;
  parentNode: Node | null;
}

interface ExplorerViewProps {
  sources: ExplorerSource[];
  activeKey: string | null;
  onContextMenu: (x: number, y: number, node: Node | null, source: ExplorerSource) => void;
  inlineCreate?: InlineCreateTarget | null;
  onStartInlineCreate?: (kind: 'file' | 'folder', parentNode: Node | null, source: ExplorerSource) => void;
  onCommitInlineCreate?: (name: string) => Promise<void>;
  onCancelInlineCreate?: () => void;
  inlineRenameKey?: string | null;
  onStartRename?: (node: Node, source: ExplorerSource) => void;
  onCommitRename?: (node: Node, source: ExplorerSource, newName: string) => Promise<void>;
  onCancelRename?: () => void;
}

/**
 * Renders one collapsible section per source.
 */
export function ExplorerView({
  sources,
  activeKey,
  onContextMenu,
  inlineCreate,
  onStartInlineCreate,
  onCommitInlineCreate,
  onCancelInlineCreate,
  inlineRenameKey,
  onStartRename,
  onCommitRename,
  onCancelRename,
}: ExplorerViewProps) {
  const { t } = useTranslation();
  const visible = sources.filter(source => source.tree || source.unavailableMessage);

  // One index over all trees so a drop can resolve both dragged and target
  // nodes (including dropping onto a file, which routes to its parent folder).
  const { nodesByKey, parentByKey } = useMemo(() => {
    const nodes = new Map<string, { node: Node; source: ExplorerSource }>();
    const parents = new Map<string, Node | null>();
    for (const source of sources) {
      if (!source.tree) continue;
      walkTree(source.tree, node => {
        nodes.set(node.key, { node, source });
        for (const child of node.children ?? []) {
          parents.set(child.key, node === source.tree ? null : node);
        }
      });
    }
    return { nodesByKey: nodes, parentByKey: parents };
  }, [sources]);

  const handleDropNode = React.useCallback(
    (payload: DragPayload, targetNode: Node | null, targetSource: ExplorerSource) => {
      const dragged = nodesByKey.get(payload.key);
      if (!dragged) return;

      // Dropping onto a file routes the move to that file's parent folder.
      const targetFolder = targetNode
        ? (targetNode.isDir ? targetNode : (parentByKey.get(targetNode.key) ?? null))
        : null;

      if (dragged.node.key === targetFolder?.key) return;
      if (dragged.node.source !== targetSource.id) return;
      void targetSource.move(dragged.node, targetFolder);
    },
    [nodesByKey, parentByKey],
  );

  const handleOpen = React.useCallback((node: Node, source: ExplorerSource) => {
    void source.open(node);
  }, []);

  if (visible.length === 0) {
    return (
      <div className="text-xs theme-text-meta p-2 text-center select-none theme-bg-subtle rounded-lg border border-dashed theme-border-soft">
        {t('explorer.nothingToShow')}
      </div>
    );
  }

  return (
    <>
      {visible.map(source => (
        <ExplorerSection
          key={source.id}
          source={source}
          activeKey={activeKey}
          onContextMenu={onContextMenu}
          onDropNode={handleDropNode}
          onOpen={handleOpen}
          inlineCreate={inlineCreate}
          onStartInlineCreate={onStartInlineCreate}
          onCommitInlineCreate={onCommitInlineCreate}
          onCancelInlineCreate={onCancelInlineCreate}
          inlineRenameKey={inlineRenameKey}
          onStartRename={onStartRename}
          onCommitRename={onCommitRename}
          onCancelRename={onCancelRename}
        />
      ))}
    </>
  );
}

interface ExplorerSectionProps {
  source: ExplorerSource;
  activeKey: string | null;
  onOpen: (node: Node, source: ExplorerSource) => void;
  onContextMenu: (x: number, y: number, node: Node | null, source: ExplorerSource) => void;
  onDropNode: (payload: DragPayload, targetNode: Node | null, targetSource: ExplorerSource) => void;
  inlineCreate?: InlineCreateTarget | null;
  onStartInlineCreate?: (kind: 'file' | 'folder', parentNode: Node | null, source: ExplorerSource) => void;
  onCommitInlineCreate?: (name: string) => Promise<void>;
  onCancelInlineCreate?: () => void;
  inlineRenameKey?: string | null;
  onStartRename?: (node: Node, source: ExplorerSource) => void;
  onCommitRename?: (node: Node, source: ExplorerSource, newName: string) => Promise<void>;
  onCancelRename?: () => void;
}

function ExplorerSection({
  source,
  activeKey,
  onOpen,
  onContextMenu,
  onDropNode,
  inlineCreate,
  onStartInlineCreate,
  onCommitInlineCreate,
  onCancelInlineCreate,
  inlineRenameKey,
  onStartRename,
  onCommitRename,
  onCancelRename,
}: ExplorerSectionProps) {
  const { t } = useTranslation();
  const [isDropTarget, setIsDropTarget] = useState(false);
  const [showFilter, setShowFilter] = useState(false);
  const [filterQuery, setFilterQuery] = useState('');
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const filterInputRef = useRef<HTMLInputElement>(null);
  const expand = useExplorerExpansion(state => state.expand);
  const collapseAll = useExplorerExpansion(state => state.collapseAll);

  const isFiltering = filterQuery.trim().length > 0;
  const displayedTree = useMemo(
    () => (source.tree ? filterTree(source.tree, filterQuery) : null),
    [source.tree, filterQuery],
  );

  const rootChildren = displayedTree?.children ?? [];
  const isEmpty = rootChildren.length === 0;

  // Compute all directory keys in this source for collapse-all.
  const folderKeys = useMemo(() => {
    const keys: string[] = [];
    if (source.tree) {
      walkTree(source.tree, node => {
        if (node.isDir && node !== source.tree) keys.push(node.key);
      });
    }
    return keys;
  }, [source.tree]);

  const hasExpandedFolder = useExplorerExpansion(state =>
    folderKeys.some(key => state.expanded.has(key)),
  );

  useEffect(() => {
    if (showFilter) filterInputRef.current?.focus();
  }, [showFilter]);

  // Keep roving tabindex valid: prefer explicit focus, then active file, then first visible row.
  const effectiveFocusedKey = useMemo(() => {
    const visibleKeys = new Set<string>();
    if (displayedTree) {
      for (const child of displayedTree.children ?? []) {
        walkTree(child, n => visibleKeys.add(n.key));
      }
    }
    if (focusedKey && visibleKeys.has(focusedKey)) return focusedKey;
    if (activeKey && visibleKeys.has(activeKey)) return activeKey;
    return rootChildren[0]?.key ?? null;
  }, [displayedTree, focusedKey, activeKey, rootChildren]);

  const handleRootDragOver = (event: React.DragEvent) => {
    if (!event.dataTransfer.types.includes(EXPLORER_DRAG_TYPE)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (!isDropTarget) setIsDropTarget(true);
  };

  const handleRootDrop = (event: React.DragEvent) => {
    const raw = event.dataTransfer.getData(EXPLORER_DRAG_TYPE);
    if (!raw) return;
    event.preventDefault();
    setIsDropTarget(false);
    try {
      onDropNode(JSON.parse(raw) as DragPayload, null, source);
    } catch {
      /* malformed payload — nothing sensible to do */
    }
  };

  const handleRootContextMenu = (event: React.MouseEvent) => {
    if (!source.tree) return;
    event.preventDefault();
    onContextMenu(event.clientX, event.clientY, null, source);
  };

  const clearFilter = () => {
    setFilterQuery('');
    setShowFilter(false);
  };

  const showRootInlineCreate =
    inlineCreate?.sourceId === source.id &&
    inlineCreate?.parentKey === null &&
    onCommitInlineCreate &&
    onCancelInlineCreate;

  return (
    <SidebarSection
      label={source.label}
      actions={
        <>
          {source.tree && (
            <button
              onClick={() => {
                if (showFilter) clearFilter();
                else setShowFilter(true);
              }}
              title={t('explorer.filterFiles')}
              aria-label={t('explorer.filterFiles')}
              className={cn(
                'theme-text-meta theme-hover-text p-1 theme-hover-bg-subtle rounded cursor-pointer',
                showFilter && 'theme-text theme-bg-subtle',
              )}
            >
              <Search className="w-3.5 h-3.5" />
            </button>
          )}
          {hasExpandedFolder && (
            <button
              onClick={() => collapseAll(folderKeys)}
              title={t('explorer.collapseFolders')}
              aria-label={t('explorer.collapseFolders')}
              className="theme-text-meta theme-hover-text p-1 theme-hover-bg-subtle rounded cursor-pointer"
            >
              <ChevronsDownUp className="w-3.5 h-3.5" />
            </button>
          )}
          {source.headerAction && (
            <button
              onClick={source.headerAction.run}
              title={source.headerAction.label}
              aria-label={source.headerAction.label}
              className="theme-text-meta theme-hover-text p-1 theme-hover-bg-subtle rounded cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" />
            </button>
          )}
          {source.capabilities.createFile && (
            <button
              onClick={() => {
                if (source.tree) expand(source.tree.key);
                onStartInlineCreate?.('file', null, source);
              }}
              title={t('explorer.newFileIn', { label: source.label })}
              aria-label={t('explorer.newFileIn', { label: source.label })}
              className="theme-text-meta theme-hover-text p-1 theme-hover-bg-subtle rounded cursor-pointer"
            >
              <FilePlus className="w-3.5 h-3.5" />
            </button>
          )}
          {source.capabilities.createFolder && (
            <button
              onClick={() => {
                if (source.tree) expand(source.tree.key);
                onStartInlineCreate?.('folder', null, source);
              }}
              title={t('explorer.newFolderIn', { label: source.label })}
              aria-label={t('explorer.newFolderIn', { label: source.label })}
              className="theme-text-meta theme-hover-text p-1 theme-hover-bg-subtle rounded cursor-pointer"
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </button>
          )}
        </>
      }
      bodyProps={{
        onDragOver: handleRootDragOver,
        onDragLeave: () => setIsDropTarget(false),
        onDrop: handleRootDrop,
        onContextMenu: handleRootContextMenu,
        className: cn(
          'flex flex-col gap-0.5 rounded-md transition min-h-[2rem]',
          isDropTarget && 'ring-1 theme-ring-focus theme-bg-tint',
        ),
        role: 'tree',
        'aria-label': source.label,
      } as React.HTMLAttributes<HTMLDivElement>}
    >
      {source.tree ? (
        <>
          {showFilter && (
            <div className="flex items-center gap-1.5 px-2 py-1 mb-1 rounded-md theme-bg-subtle border theme-border-soft focus-within:ring-1 theme-ring-focus">
              <Search className="w-3 h-3 theme-text-meta flex-shrink-0" />
              <input
                ref={filterInputRef}
                type="text"
                value={filterQuery}
                onChange={(e) => setFilterQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    clearFilter();
                  }
                }}
                placeholder={t('explorer.filterPlaceholder')}
                aria-label={t('explorer.filterFiles')}
                className="flex-1 min-w-0 bg-transparent text-xs theme-text outline-none border-none p-0 m-0 theme-placeholder"
              />
              <button
                type="button"
                onClick={clearFilter}
                aria-label={t('explorer.clearFilter')}
                className="theme-text-meta theme-hover-text cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}
          {showRootInlineCreate && (
            <InlineNodeInput
              kind={inlineCreate.kind}
              level={1}
              onCommit={onCommitInlineCreate}
              onCancel={onCancelInlineCreate}
            />
          )}
          {rootChildren.map(child => (
            <ExplorerNode
              key={child.key}
              node={child}
              source={source}
              level={1}
              activeKey={activeKey}
              focusedKey={effectiveFocusedKey}
              onFocusNode={setFocusedKey}
              onOpen={onOpen}
              onContextMenu={onContextMenu}
              onDropNode={onDropNode}
              inlineCreate={inlineCreate}
              onCommitInlineCreate={onCommitInlineCreate}
              onCancelInlineCreate={onCancelInlineCreate}
              inlineRenameKey={inlineRenameKey}
              onStartRename={onStartRename}
              onCommitRename={onCommitRename}
              onCancelRename={onCancelRename}
              forceExpand={isFiltering}
            />
          ))}
          {isEmpty && !showRootInlineCreate && (
            <div className="text-xs italic theme-text-meta px-2 py-2">
              {isFiltering ? t('explorer.noMatchingFiles') : source.emptyMessage}
            </div>
          )}
        </>
      ) : (
        <div className="text-xs theme-text-meta p-2 text-center select-none theme-bg-subtle rounded-lg border border-dashed theme-border-soft">
          <p>{source.unavailableMessage}</p>
          {source.onActivate && (
            <button
              onClick={source.onActivate}
              className="mt-2 text-xs font-semibold theme-text-primary theme-hover-text-primary cursor-pointer"
            >
              {source.activateLabel ?? t('common.open')}
            </button>
          )}
        </div>
      )}
    </SidebarSection>
  );
}
