import React from 'react';
import { Edit2, ExternalLink, FolderOpen, FolderPlus, Plus, Trash2 } from 'lucide-react';
import { SidebarContextMenu, type ContextMenuEntry } from '../../components/SidebarContextMenu';
import { showPromptDialog } from '../../lib/tauriDialog';
import type { ExplorerNode } from './explorerModel';
import type { ExplorerSource } from './explorerSource';
import { useExplorerExpansion } from './explorerExpansion';

export interface ExplorerContextTarget {
  x: number;
  y: number;
  node: ExplorerNode;
  source: ExplorerSource;
}

interface ContextMenuActionsProps {
  target: ExplorerContextTarget | null;
  onClose: () => void;
}

const icon = (color: string) => ({ width: 14, height: 14, opacity: 0.75, color });

/**
 * Builds the menu for a node from its source's capabilities.
 *
 * The previous version recomputed a bespoke boolean expression per item at the
 * call site — which is how "Delete" ended up permanently hidden for cloud
 * folders and "Rename" ended up offered on nodes that refused it.
 */
export function ContextMenuActions({ target, onClose }: ContextMenuActionsProps) {
  const expand = useExplorerExpansion(state => state.expand);

  const items = React.useMemo<ContextMenuEntry[]>(() => {
    if (!target) return [];
    const { node, source } = target;
    const caps = source.capabilities;
    const entries: ContextMenuEntry[] = [];

    if (node.isDir) {
      if (caps.createFile) {
        entries.push({
          id: 'new-file',
          label: 'New File',
          icon: <Plus style={icon('currentColor')} />,
          onSelect: async () => {
            const name = await showPromptDialog('New File', 'Enter file name (e.g. notes.md):');
            if (!name?.trim()) return;
            expand(node.key);
            await source.createFile(node, name.trim());
          },
        });
      }
      if (caps.createFolder) {
        entries.push({
          id: 'new-folder',
          label: 'New Folder',
          icon: <FolderPlus style={icon('currentColor')} />,
          onSelect: async () => {
            const name = await showPromptDialog('New Folder', 'Enter folder name:');
            if (!name?.trim()) return;
            expand(node.key);
            await source.createFolder(node, name.trim());
          },
        });
      }
    } else {
      entries.push({
        id: 'open',
        label: 'Open',
        icon: <ExternalLink style={icon('currentColor')} />,
        onSelect: () => { void source.open(node); },
      });
    }

    const canRename = node.isDir ? caps.renameFolder : caps.renameFile;
    if (canRename) {
      entries.push({
        id: 'rename',
        label: 'Rename',
        icon: <Edit2 style={icon('currentColor')} />,
        onSelect: async () => {
          const newName = await showPromptDialog('Rename', 'Enter new name:', node.name);
          if (!newName?.trim() || newName.trim() === node.name) return;
          await source.rename(node, newName.trim());
        },
      });
    }

    if (caps.revealInFinder && source.revealInFinder) {
      entries.push({
        id: 'reveal',
        label: 'Reveal in Finder',
        icon: <FolderOpen style={icon('currentColor')} />,
        onSelect: () => { void source.revealInFinder!(node); },
      });
    }

    const canDelete = node.isDir ? caps.deleteFolder : caps.deleteFile;
    if (canDelete) {
      entries.push({ id: 'divider-delete', divider: true });
      entries.push({
        id: 'delete',
        label: 'Delete',
        icon: <Trash2 style={{ width: 14, height: 14, opacity: 0.8 }} />,
        danger: true,
        onSelect: () => { void source.remove(node); },
      });
    }

    return entries;
  }, [target, expand]);

  return (
    <SidebarContextMenu
      position={target ? { x: target.x, y: target.y } : null}
      items={items}
      onClose={onClose}
    />
  );
}
