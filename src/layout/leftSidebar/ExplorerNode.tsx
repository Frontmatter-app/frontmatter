import React, { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronRight, Folder, FolderOpen } from 'lucide-react';
import { cn } from '../../lib/utils';
import type { ExplorerNode as Node, ExplorerSourceId } from './explorerModel';
import type { ExplorerSource } from './explorerSource';
import { useExplorerExpansion } from './explorerExpansion';
import { getFileIcon } from './fileIcons';
import { InlineNodeInput } from './InlineFolderInput';

export const EXPLORER_DRAG_TYPE = 'application/x-explorer-node';

export interface DragPayload {
  source: ExplorerSourceId;
  key: string;
}

export interface InlineCreateState {
  kind: 'file' | 'folder';
  sourceId: string;
  parentKey: string | null;
}

interface ExplorerNodeProps {
  node: Node;
  source: ExplorerSource;
  level: number;
  activeKey: string | null;
  focusedKey: string | null;
  onFocusNode: (key: string) => void;
  onOpen: (node: Node, source: ExplorerSource) => void;
  onContextMenu: (x: number, y: number, node: Node, source: ExplorerSource) => void;
  onDropNode: (payload: DragPayload, targetNode: Node | null, targetSource: ExplorerSource) => void;
  inlineCreate?: InlineCreateState | null;
  onCommitInlineCreate?: (name: string) => void | Promise<void>;
  onCancelInlineCreate?: () => void;
  inlineRenameKey?: string | null;
  onStartRename?: (node: Node, source: ExplorerSource) => void;
  onCommitRename?: (node: Node, source: ExplorerSource, newName: string) => void | Promise<void>;
  onCancelRename?: () => void;
  forceExpand?: boolean;
}

function focusAdjacentTreeItem(current: HTMLElement, delta: 1 | -1) {
  const tree = current.closest('[role="tree"]');
  if (!tree) return;
  const items = Array.from(tree.querySelectorAll<HTMLElement>('[role="treeitem"]'));
  const idx = items.indexOf(current);
  if (idx === -1) return;
  const next = items[idx + delta];
  next?.focus();
}

function focusParentTreeItem(current: HTMLElement) {
  const group = current.closest('[role="group"]');
  if (!group) return;
  const parentItem = group.previousElementSibling as HTMLElement | null;
  if (parentItem?.getAttribute('role') === 'treeitem') {
    parentItem.focus();
  }
}

export function ExplorerNode({
  node,
  source,
  level,
  activeKey,
  focusedKey,
  onFocusNode,
  onOpen,
  onContextMenu,
  onDropNode,
  inlineCreate,
  onCommitInlineCreate,
  onCancelInlineCreate,
  inlineRenameKey,
  onStartRename,
  onCommitRename,
  onCancelRename,
  forceExpand = false,
}: ExplorerNodeProps) {
  const { t } = useTranslation();
  const isStoredExpanded = useExplorerExpansion(state => state.expanded.has(node.key));
  const toggle = useExplorerExpansion(state => state.toggle);
  const [isDropTarget, setIsDropTarget] = React.useState(false);
  const rowRef = useRef<HTMLDivElement>(null);

  const isExpanded = forceExpand || isStoredExpanded;
  const isActive = activeKey === node.key;
  const isFocused = focusedKey === node.key;
  const isRenaming = inlineRenameKey === node.key;
  const canDrag = !!source.capabilities.move && !isRenaming;
  const canRename = node.isDir ? source.capabilities.renameFolder : source.capabilities.renameFile;
  const canDelete = node.isDir ? source.capabilities.deleteFolder : source.capabilities.deleteFile;

  useEffect(() => {
    if (isActive && rowRef.current) {
      rowRef.current.scrollIntoView({ block: 'nearest' });
    }
  }, [isActive]);

  const activate = () => {
    if (node.isDir) toggle(node.key);
    else onOpen(node, source);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (isRenaming) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      activate();
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      focusAdjacentTreeItem(event.currentTarget, 1);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      focusAdjacentTreeItem(event.currentTarget, -1);
      return;
    }
    if (event.key === 'ArrowRight') {
      if (!node.isDir) return;
      event.preventDefault();
      if (!isExpanded) {
        toggle(node.key);
      } else {
        focusAdjacentTreeItem(event.currentTarget, 1);
      }
      return;
    }
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      if (node.isDir && isExpanded) {
        toggle(node.key);
      } else {
        focusParentTreeItem(event.currentTarget);
      }
      return;
    }
    if (event.key === 'F2' && canRename && onStartRename) {
      event.preventDefault();
      event.stopPropagation();
      onStartRename(node, source);
      return;
    }
    if ((event.key === 'Delete' || event.key === 'Backspace') && canDelete) {
      event.preventDefault();
      event.stopPropagation();
      void source.remove(node);
    }
  };

  const handleDragStart = (event: React.DragEvent) => {
    if (!canDrag) return;
    event.stopPropagation();
    const payload: DragPayload = { source: node.source, key: node.key };
    event.dataTransfer.setData(EXPLORER_DRAG_TYPE, JSON.stringify(payload));
    // Some drop targets (and the OS) only negotiate on text/plain.
    event.dataTransfer.setData('text/plain', node.path);
    event.dataTransfer.effectAllowed = 'copyMove';
  };

  const handleDragOver = (event: React.DragEvent) => {
    if (!event.dataTransfer.types.includes(EXPLORER_DRAG_TYPE)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    if (!isDropTarget) setIsDropTarget(true);
  };

  const handleDragLeave = () => setIsDropTarget(false);

  const handleDrop = (event: React.DragEvent) => {
    const raw = event.dataTransfer.getData(EXPLORER_DRAG_TYPE);
    if (!raw) return;
    event.preventDefault();
    event.stopPropagation();
    setIsDropTarget(false);
    try {
      onDropNode(JSON.parse(raw) as DragPayload, node, source);
    } catch {
      /* malformed payload — nothing sensible to do */
    }
  };

  if (isRenaming && onCommitRename && onCancelRename) {
    return (
      <div className="select-none flex flex-col gap-0.5">
        <InlineNodeInput
          kind={node.isDir ? 'folder' : 'file'}
          level={level}
          initialValue={node.name}
          onCommit={(newName) => {
            if (newName === node.name) {
              onCancelRename();
              return;
            }
            return onCommitRename(node, source, newName);
          }}
          onCancel={onCancelRename}
        />
      </div>
    );
  }

  const showInlineCreate =
    inlineCreate?.sourceId === source.id &&
    inlineCreate?.parentKey === node.key &&
    onCommitInlineCreate &&
    onCancelInlineCreate;

  return (
    <div className="select-none flex flex-col gap-0.5">
      <div
        ref={rowRef}
        role="treeitem"
        tabIndex={isFocused ? 0 : -1}
        aria-expanded={node.isDir ? isExpanded : undefined}
        aria-selected={isActive}
        aria-label={node.name}
        onClick={activate}
        onFocus={() => onFocusNode(node.key)}
        onKeyDown={handleKeyDown}
        onContextMenu={event => {
          event.preventDefault();
          event.stopPropagation();
          onContextMenu(event.clientX, event.clientY, node, source);
        }}
        draggable={canDrag}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        style={{ paddingLeft: `${level * 10 + 6}px` }}
        className={cn(
          'group flex items-center justify-between py-1 px-2 rounded-md cursor-pointer text-sm font-medium transition',
          'focus:outline-none focus-visible:ring-2 theme-focus-ring',
          isActive ? 'theme-bg-warm' : 'theme-hover-bg-subtle',
          isDropTarget && 'ring-1 theme-ring-focus theme-bg-tint',
        )}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {node.isDir ? (
            <>
              {isExpanded
                ? <ChevronDown className="w-3.5 h-3.5 theme-text-meta flex-shrink-0" />
                : <ChevronRight className="w-3.5 h-3.5 theme-text-meta flex-shrink-0" />
              }
              {isExpanded ? (
                <FolderOpen className="w-4 h-4 theme-text-warning theme-fill-warning-soft flex-shrink-0" />
              ) : (
                <Folder className="w-4 h-4 theme-text-warning theme-fill-warning-soft flex-shrink-0" />
              )}
            </>
          ) : (
            <>
              <div className="w-3.5 h-3.5 flex-shrink-0" />
              <div className="relative flex-shrink-0">{getFileIcon(node.name)}</div>
            </>
          )}

          <span className={cn(
            'truncate flex-1 text-xs',
            isActive ? 'theme-text font-semibold' : 'theme-text-muted',
          )}>
            {node.name}
          </span>
        </div>
      </div>

      {node.isDir && isExpanded && (
        <div role="group" className="flex flex-col gap-0.5">
          {showInlineCreate && (
            <InlineNodeInput
              kind={inlineCreate.kind}
              level={level + 1}
              onCommit={onCommitInlineCreate}
              onCancel={onCancelInlineCreate}
            />
          )}
          {(node.children ?? []).map(child => (
            <ExplorerNode
              key={child.key}
              node={child}
              source={source}
              level={level + 1}
              activeKey={activeKey}
              focusedKey={focusedKey}
              onFocusNode={onFocusNode}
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
              forceExpand={forceExpand}
            />
          ))}
          {(node.children ?? []).length === 0 && !showInlineCreate && (
            <div
              style={{ paddingLeft: `${(level + 1) * 10 + 6}px` }}
              className="text-xs italic theme-text-meta py-1 px-2"
            >
              {t('explorer.emptyFolder')}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
