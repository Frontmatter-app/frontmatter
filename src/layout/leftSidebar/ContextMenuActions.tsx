import React, { useEffect } from 'react';
import type { ExplorerNode } from './explorerModel';
import type { ExplorerSource } from './explorerSource';
import { useExplorerExpansion } from './explorerExpansion';
import { showNativeContextMenu, type NativeContextMenuEntry } from '../../menu/nativeContextMenu';

const isMac = typeof navigator !== 'undefined' && /Mac|iPod|iPhone|iPad/.test(navigator.platform);

export interface ExplorerContextTarget {
  x: number;
  y: number;
  node: ExplorerNode;
  source: ExplorerSource;
}

interface ContextMenuActionsProps {
  target: ExplorerContextTarget | null;
  onClose: () => void;
  onStartInlineCreateFolder: (parentNode: ExplorerNode | null, source: ExplorerSource) => void;
}

/**
 * Builds and displays a genuine OS-level popup menu for an explorer node.
 */
export function ContextMenuActions({ target, onClose, onStartInlineCreateFolder }: ContextMenuActionsProps) {
  const expand = useExplorerExpansion(state => state.expand);

  useEffect(() => {
    if (!target) return;
    const { node, source, x, y } = target;
    const caps = source.capabilities;
    const entries: NativeContextMenuEntry[] = [];

    if (node.isDir) {
      if (caps.createFile) {
        entries.push({
          id: 'cm_explorer_new_file',
          label: 'New File',
          onSelect: async () => {
            const { showPromptDialog } = await import('../../lib/tauriDialog');
            const name = await showPromptDialog('New File', 'Enter file name (e.g. notes.md):');
            if (!name?.trim()) return;
            expand(node.key);
            await source.createFile(node, name.trim());
          },
        });
      }
      if (caps.createFolder) {
        entries.push({
          id: 'cm_explorer_new_folder',
          label: 'New Folder',
          onSelect: () => {
            expand(node.key);
            onStartInlineCreateFolder(node, source);
          },
        });
      }
    } else {
      entries.push({
        id: 'cm_explorer_open',
        label: 'Open',
        onSelect: () => {
          void source.open(node);
        },
      });
    }

    const canRename = node.isDir ? caps.renameFolder : caps.renameFile;
    if (canRename) {
      entries.push({
        id: 'cm_explorer_rename',
        label: 'Rename',
        onSelect: async () => {
          const { showPromptDialog } = await import('../../lib/tauriDialog');
          const newName = await showPromptDialog('Rename', 'Enter new name:', node.name);
          if (!newName?.trim() || newName.trim() === node.name) return;
          await source.rename(node, newName.trim());
        },
      });
    }

    if (caps.revealInFinder && source.revealInFinder) {
      entries.push({
        id: 'cm_explorer_reveal',
        label: isMac ? 'Reveal in Finder' : 'Reveal in File Explorer',
        onSelect: () => {
          void source.revealInFinder!(node);
        },
      });
    }

    const canDelete = node.isDir ? caps.deleteFolder : caps.deleteFile;
    if (canDelete) {
      entries.push({ divider: true });
      entries.push({
        id: 'cm_explorer_delete',
        label: 'Delete',
        danger: true,
        onSelect: () => {
          void source.remove(node);
        },
      });
    }

    void showNativeContextMenu(entries, { x, y });
    onClose();
  }, [target, onClose, expand, onStartInlineCreateFolder]);

  return null;
}
