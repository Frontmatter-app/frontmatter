import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import type { ExplorerNode } from './explorerModel';
import { classifyExplorerFile, formatMarkdownImageLink } from './explorerFileKind';
import type { ExplorerSource } from './explorerSource';
import { useExplorerExpansion } from './explorerExpansion';
import { showNativeContextMenu, type NativeContextMenuEntry } from '../../menu/nativeContextMenu';

const isMac = typeof navigator !== 'undefined' && /Mac|iPod|iPhone|iPad/.test(navigator.platform);

export interface ExplorerContextTarget {
  x: number;
  y: number;
  /** `null` when right-clicking empty space inside a section root. */
  node: ExplorerNode | null;
  source: ExplorerSource;
}

interface ContextMenuActionsProps {
  target: ExplorerContextTarget | null;
  workspacePath?: string | null;
  onClose: () => void;
  onStartInlineCreate: (kind: 'file' | 'folder', parentNode: ExplorerNode | null, source: ExplorerSource) => void;
  onStartInlineRename: (node: ExplorerNode, source: ExplorerSource) => void;
}

/**
 * Builds and displays a genuine OS-level popup menu for an explorer node
 * (or the section root when `target.node` is `null`).
 */
export function ContextMenuActions({
  target,
  workspacePath = null,
  onClose,
  onStartInlineCreate,
  onStartInlineRename,
}: ContextMenuActionsProps) {
  const { t } = useTranslation();
  const expand = useExplorerExpansion(state => state.expand);

  useEffect(() => {
    if (!target) return;
    const { node, source, x, y } = target;
    const caps = source.capabilities;
    const entries: NativeContextMenuEntry[] = [];

    if (!node) {
      if (caps.createFile) {
        entries.push({
          id: 'cm_explorer_root_new_file',
          label: t('explorer.contextMenu.newFile'),
          onSelect: () => {
            if (source.tree) expand(source.tree.key);
            onStartInlineCreate('file', null, source);
          },
        });
      }
      if (caps.createFolder) {
        entries.push({
          id: 'cm_explorer_root_new_folder',
          label: t('explorer.contextMenu.newFolder'),
          onSelect: () => {
            if (source.tree) expand(source.tree.key);
            onStartInlineCreate('folder', null, source);
          },
        });
      }
      if (entries.length > 0) {
        void showNativeContextMenu(entries, { x, y });
      }
      onClose();
      return;
    }

    if (node.isDir) {
      if (caps.createFile) {
        entries.push({
          id: 'cm_explorer_new_file',
          label: t('explorer.contextMenu.newFile'),
          onSelect: () => {
            expand(node.key);
            onStartInlineCreate('file', node, source);
          },
        });
      }
      if (caps.createFolder) {
        entries.push({
          id: 'cm_explorer_new_folder',
          label: t('explorer.contextMenu.newFolder'),
          onSelect: () => {
            expand(node.key);
            onStartInlineCreate('folder', node, source);
          },
        });
      }
    } else {
      const kind = classifyExplorerFile(node.name);
      if (kind === 'image') {
        entries.push({
          id: 'cm_explorer_preview_image',
          label: t('explorer.contextMenu.previewImage'),
          onSelect: () => {
            void source.open(node);
          },
        });
        if (node.path) {
          entries.push({
            id: 'cm_explorer_copy_md_image',
            label: t('explorer.contextMenu.copyMarkdownLink'),
            onSelect: () => {
              void navigator.clipboard?.writeText(formatMarkdownImageLink(node.path, workspacePath));
            },
          });
        }
      } else if (kind !== 'unsupported') {
        entries.push({
          id: 'cm_explorer_open',
          label: t('explorer.contextMenu.open'),
          onSelect: () => {
            void source.open(node);
          },
        });
      }
    }

    const canRename = node.isDir ? caps.renameFolder : caps.renameFile;
    if (canRename) {
      entries.push({
        id: 'cm_explorer_rename',
        label: t('explorer.contextMenu.rename'),
        onSelect: () => {
          onStartInlineRename(node, source);
        },
      });
    }

    if (node.path) {
      entries.push({
        id: 'cm_explorer_copy_path',
        label: t('explorer.contextMenu.copyPath'),
        onSelect: () => {
          void navigator.clipboard?.writeText(node.path);
        },
      });
    }

    if (caps.revealInFinder && source.revealInFinder) {
      entries.push({
        id: 'cm_explorer_reveal',
        label: isMac ? t('explorer.contextMenu.revealInFinder') : t('explorer.contextMenu.revealInFileExplorer'),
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
        label: t('explorer.contextMenu.delete'),
        danger: true,
        onSelect: () => {
          void source.remove(node);
        },
      });
    }

    void showNativeContextMenu(entries, { x, y });
    onClose();
  }, [target, workspacePath, onClose, expand, onStartInlineCreate, onStartInlineRename, t]);

  return null;
}
