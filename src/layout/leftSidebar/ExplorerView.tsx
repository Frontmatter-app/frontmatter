import React from 'react';
import { FilePlus, FolderOpen, FolderPlus } from 'lucide-react';
import { cn } from '../../lib/utils';
import { showPromptDialog } from '../../lib/tauriDialog';
import type { ExplorerNode as Node } from './explorerModel';
import { walkTree } from './explorerModel';
import type { ExplorerSource } from './explorerSource';
import { ExplorerNode, EXPLORER_DRAG_TYPE, type DragPayload } from './ExplorerNode';
import { useExplorerExpansion } from './explorerExpansion';
import { InlineFolderInput } from './InlineFolderInput';
import { SidebarSection } from './SidebarSection';

export interface InlineCreateFolderTarget {
  sourceId: string;
  parentKey: string | null;
  parentNode: Node | null;
}

interface ExplorerViewProps {
  sources: ExplorerSource[];
  activeKey: string | null;
  openKeys: Set<string>;
  onContextMenu: (x: number, y: number, node: Node, source: ExplorerSource) => void;
  inlineCreate?: InlineCreateFolderTarget | null;
  onStartInlineCreateFolder?: (parentNode: Node | null, source: ExplorerSource) => void;
  onCommitInlineCreateFolder?: (name: string) => Promise<void>;
  onCancelInlineCreateFolder?: () => void;
}

/**
 * Renders one collapsible section per source.
 *
 * Local files and cloud documents used to be spliced into a single tree, which
 * made a row's meaning depend on a path prefix and left cross-source drags
 * undefined. Keeping the sections apart means a drop within a section is a
 * move and a drop across sections is a conversion, and each section can state
 * its own empty case honestly.
 */
export function ExplorerView({
  sources,
  activeKey,
  openKeys,
  onContextMenu,
  inlineCreate,
  onStartInlineCreateFolder,
  onCommitInlineCreateFolder,
  onCancelInlineCreateFolder,
}: ExplorerViewProps) {
  const visible = sources.filter(source => source.tree || source.unavailableMessage);

  // One index over both trees so a drop can resolve the dragged key back to a
  // node without the payload having to carry the node itself.
  const nodesByKey = React.useMemo(() => {
    const index = new Map<string, { node: Node; source: ExplorerSource }>();
    for (const source of sources) {
      if (source.tree) walkTree(source.tree, node => index.set(node.key, { node, source }));
    }
    return index;
  }, [sources]);

  const handleDropNode = React.useCallback(
    (payload: DragPayload, targetFolder: Node | null, targetSource: ExplorerSource) => {
      const dragged = nodesByKey.get(payload.key);
      if (!dragged) return;
      if (dragged.node.key === targetFolder?.key) return;

      // Same-source only, now that there is one source. A cross-source drop
      // was a conversion rather than a move — local to cloud published a copy,
      // cloud to local pulled one down — and both ends of that went with the
      // cloud source.
      if (dragged.node.source !== targetSource.id) return;
      void targetSource.move(dragged.node, targetFolder);
    },
    [nodesByKey],
  );

  const handleOpen = React.useCallback((node: Node, source: ExplorerSource) => {
    void source.open(node);
  }, []);

  if (visible.length === 0) {
    return (
      <div className="text-xs theme-text-meta p-2 text-center select-none theme-bg-subtle rounded-lg border border-dashed theme-border-soft">
        Nothing to show yet.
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
          openKeys={openKeys}
          onContextMenu={onContextMenu}
          onDropNode={handleDropNode}
          onOpen={handleOpen}
          inlineCreate={inlineCreate}
          onStartInlineCreateFolder={onStartInlineCreateFolder}
          onCommitInlineCreateFolder={onCommitInlineCreateFolder}
          onCancelInlineCreateFolder={onCancelInlineCreateFolder}
        />
      ))}
    </>
  );
}

interface ExplorerSectionProps {
  source: ExplorerSource;
  activeKey: string | null;
  openKeys: Set<string>;
  onOpen: (node: Node, source: ExplorerSource) => void;
  onContextMenu: (x: number, y: number, node: Node, source: ExplorerSource) => void;
  onDropNode: (payload: DragPayload, targetFolder: Node | null, targetSource: ExplorerSource) => void;
  inlineCreate?: InlineCreateFolderTarget | null;
  onStartInlineCreateFolder?: (parentNode: Node | null, source: ExplorerSource) => void;
  onCommitInlineCreateFolder?: (name: string) => Promise<void>;
  onCancelInlineCreateFolder?: () => void;
}

function ExplorerSection({
  source, activeKey, openKeys, onOpen, onContextMenu, onDropNode,
  inlineCreate, onStartInlineCreateFolder, onCommitInlineCreateFolder, onCancelInlineCreateFolder,
}: ExplorerSectionProps) {
  const [isDropTarget, setIsDropTarget] = React.useState(false);
  const expand = useExplorerExpansion(state => state.expand);

  const rootChildren = source.tree?.children ?? [];
  const isEmpty = rootChildren.length === 0;

  const promptCreateFile = async () => {
    const name = await showPromptDialog(
      'New File',
      'Enter a name for the new file:',
    );
    if (!name?.trim()) return;
    if (source.tree) expand(source.tree.key);
    await source.createFile(null, name.trim());
  };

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

  return (
    <SidebarSection
      label={source.label}
      actions={
        <>
          {source.headerAction && (
            <button
              onClick={source.headerAction.run}
              title={source.headerAction.label}
              className="theme-text-meta theme-hover-text p-1 theme-hover-bg-subtle rounded cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" />
            </button>
          )}
          {source.capabilities.createFile && (
            <button
              onClick={promptCreateFile}
              title={`New file in ${source.label}`}
              className="theme-text-meta theme-hover-text p-1 theme-hover-bg-subtle rounded cursor-pointer"
            >
              <FilePlus className="w-3.5 h-3.5" />
            </button>
          )}
          {source.capabilities.createFolder && (
            <button
              onClick={() => {
                if (source.tree) expand(source.tree.key);
                onStartInlineCreateFolder?.(null, source);
              }}
              title={`New folder in ${source.label}`}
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
        className: cn(
          'flex flex-col gap-0.5 rounded-md transition',
          isDropTarget && 'ring-1 theme-ring-focus theme-bg-tint',
        ),
        role: 'tree',
        'aria-label': source.label,
      } as React.HTMLAttributes<HTMLDivElement>}
    >
      {source.tree ? (
        <>
          {inlineCreate?.sourceId === source.id && inlineCreate?.parentKey === null && onCommitInlineCreateFolder && onCancelInlineCreateFolder && (
            <InlineFolderInput
              level={1}
              onCommit={onCommitInlineCreateFolder}
              onCancel={onCancelInlineCreateFolder}
            />
          )}
          {rootChildren.map(child => (
            <ExplorerNode
              key={child.key}
              node={child}
              source={source}
              level={1}
              activeKey={activeKey}
              openKeys={openKeys}
              onOpen={onOpen}
              onContextMenu={onContextMenu}
              onDropNode={onDropNode}
              inlineCreate={inlineCreate}
              onCommitInlineCreate={onCommitInlineCreateFolder}
              onCancelInlineCreate={onCancelInlineCreateFolder}
            />
          ))}
          {isEmpty && !(inlineCreate?.sourceId === source.id && inlineCreate?.parentKey === null) && (
            <div className="text-xs italic theme-text-meta px-2 py-2">{source.emptyMessage}</div>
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
              {source.activateLabel ?? 'Open'}
            </button>
          )}
        </div>
      )}
    </SidebarSection>
  );
}
