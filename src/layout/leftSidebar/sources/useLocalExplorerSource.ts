/**
 * The disk-backed explorer source.
 *
 * Everything here operates on absolute paths under the open workspace folder.
 * Cloud concerns do not appear: a node reaching these methods is guaranteed by
 * the type to be a local one.
 */

import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { invoke } from '../../../filesystem/tauriCommands';
import { showAlertDialog, showConfirmDialog } from '../../../lib/tauriDialog';
import { guardRepoAuth, guardRepoPermission } from '../../../permissions/permissionGuards';
import type { EffectiveRepoPermissions } from '../../../permissions/useRepoPermissions';
import { buildLocalTree, isDescendantPath, type ExplorerNode } from '../explorerModel';
import { classifyExplorerFile } from '../explorerFileKind';
import { openImageLightbox } from '../../../editor/extensions/inlinePreview/imageLightbox';
import type { ExplorerCapabilities, ExplorerSource } from '../explorerSource';
import type { FileNode } from '../../../workspace/workspaceTypes';

interface LocalSourceOptions {
  workspacePath: string | null;
  directoryTree: FileNode | null;
  isRepoContext: boolean;
  user: { id: string } | null;
  perms: EffectiveRepoPermissions;
  openFileFromPath: (path: string) => Promise<void>;
  createFileInWorkspace: (parentDir: string, name: string) => Promise<void>;
  createFolderInWorkspace: (parentDir: string, name: string) => Promise<void>;
  deleteFileOrFolderFromWorkspace: (path: string) => Promise<void>;
  refreshDirectoryTree: () => Promise<void>;
  openWorkspace: () => void;
  /** Pulls a cloud document down to disk. Used for cloud-to-local drops. */
}

const parentDirOf = (path: string) => {
  const parts = path.split('/');
  parts.pop();
  return parts.join('/');
};

export function useLocalExplorerSource(opts: LocalSourceOptions): ExplorerSource {
  const { t } = useTranslation();
  const {
    workspacePath, directoryTree, isRepoContext, user, perms,
    openFileFromPath, createFileInWorkspace, createFolderInWorkspace,
    deleteFileOrFolderFromWorkspace, refreshDirectoryTree, openWorkspace,
  } = opts;

  const tree = useMemo(
    () => buildLocalTree(directoryTree),
    [directoryTree],
  );

  const capabilities = useMemo<ExplorerCapabilities>(() => {
    // Outside a team every local action is the user's own business. Inside one,
    // the local folder is still personal scratch space, so only the team's
    // "open local files" permission gates it.
    const allowed = !isRepoContext || perms.isAdmin || perms.openLocalFiles;
    return {
      createFile: allowed && !!workspacePath,
      createFolder: allowed && !!workspacePath,
      renameFile: allowed,
      renameFolder: allowed,
      deleteFile: allowed,
      deleteFolder: allowed,
      move: allowed,
      revealInFinder: true,
    };
  }, [isRepoContext, perms, workspacePath]);

  return useMemo<ExplorerSource>(() => {
    const guard = async (action: string, permitted: boolean) => {
      if (!(await guardRepoAuth(isRepoContext, user, action))) return false;
      return guardRepoPermission(permitted, action);
    };

    const targetDir = (folder: ExplorerNode | null) => folder?.path ?? workspacePath ?? '';

    return {
      id: 'local',
      label: t('explorer.filesLabel'),
      tree,
      capabilities,
      emptyMessage: t('explorer.folderEmptyMessage'),
      unavailableMessage: workspacePath ? undefined : t('explorer.noFolderOpen'),
      onActivate: workspacePath ? undefined : openWorkspace,
      activateLabel: t('explorer.openFolder'),
      headerAction: { label: t('explorer.openDifferentFolder'), run: openWorkspace },

      open: async (node) => {
        if (node.isDir) return;
        const kind = classifyExplorerFile(node.name);
        if (kind === 'image') {
          openImageLightbox(node.path, node.name);
          return;
        }
        if (kind === 'unsupported') {
          const reveal = await showConfirmDialog(
            t('explorer.dialogs.unsupportedFileTitle'),
            t('explorer.dialogs.unsupportedFileMessage', { name: node.name }),
          );
          if (reveal) {
            try {
              await invoke('reveal_in_folder', { path: node.path });
            } catch (e) {
              await showAlertDialog(t('common.error'), t('explorer.dialogs.revealFailed', { error: String(e) }));
            }
          }
          return;
        }
        await openFileFromPath(node.path);
      },

      createFile: async (parent, name) => {
        if (!(await guard('create files', capabilities.createFile))) return;
        const dir = targetDir(parent);
        if (!dir) return;
        try {
          await createFileInWorkspace(dir, name);
        } catch (e) {
          await showAlertDialog(
            t('explorer.dialogs.createFileFailedTitle'),
            t('explorer.dialogs.createFileFailedMessage', { error: String(e) }),
          );
        }
      },

      createFolder: async (parent, name) => {
        if (!(await guard('create folders', capabilities.createFolder))) return;
        const dir = targetDir(parent);
        if (!dir) return;
        try {
          await createFolderInWorkspace(dir, name);
        } catch (e) {
          await showAlertDialog(
            t('explorer.dialogs.createFolderFailedTitle'),
            t('explorer.dialogs.createFolderFailedMessage', { error: String(e) }),
          );
        }
      },

      rename: async (node, newName) => {
        if (!(await guard('rename files', capabilities.renameFile))) return;
        const destination = `${parentDirOf(node.path)}/${newName}`;
        if (destination === node.path) return;
        try {
          await invoke('move_or_rename_on_disk', { oldPath: node.path, newPath: destination });
          await refreshDirectoryTree();
        } catch (e) {
          await showAlertDialog(
            t('explorer.dialogs.renameFailedTitle'),
            t('explorer.dialogs.renameFailedMessage', { error: String(e) }),
          );
        }
      },

      remove: async (node) => {
        if (!(await guard('delete files', capabilities.deleteFile))) return;
        const confirmed = await showConfirmDialog(
          node.isDir ? t('explorer.dialogs.deleteFolderTitle') : t('explorer.dialogs.deleteFileTitle'),
          t('explorer.dialogs.deleteConfirmMessage', { name: node.name }),
        );
        if (!confirmed) return;
        await deleteFileOrFolderFromWorkspace(node.path);
      },

      move: async (node, folder) => {
        if (!(await guard('move files', capabilities.move))) return;
        const dir = targetDir(folder);
        if (!dir) return;

        // Dropping a folder inside itself would move the tree out from under
        // the drop target; `fs::rename` reports this as a generic OS error.
        if (node.isDir && isDescendantPath(node.path, dir)) {
          await showAlertDialog(t('explorer.dialogs.moveFailedTitle'), t('explorer.dialogs.moveIntoSelfMessage'));
          return;
        }

        const destination = `${dir}/${node.name}`;
        if (destination === node.path) return;
        try {
          await invoke('move_or_rename_on_disk', { oldPath: node.path, newPath: destination });
          await refreshDirectoryTree();
        } catch (e) {
          await showAlertDialog(
            t('explorer.dialogs.moveFailedTitle'),
            t('explorer.dialogs.moveFailedMessage', { error: String(e) }),
          );
        }
      },

      revealInFinder: async (node) => {
        try {
          await invoke('reveal_in_folder', { path: node.path });
        } catch (e) {
          await showAlertDialog(t('common.error'), t('explorer.dialogs.revealInFinderFailed', { error: String(e) }));
        }
      },
    };
  }, [
    t, tree, capabilities, workspacePath, isRepoContext, user, openWorkspace,
    openFileFromPath, createFileInWorkspace, createFolderInWorkspace,
    deleteFileOrFolderFromWorkspace, refreshDirectoryTree,
  ]);
}
