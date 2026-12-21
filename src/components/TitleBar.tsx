import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useSettingsStore } from '../settings/settingsStore';
import { useWorkspace } from '../workspace/WorkspaceProvider';
import { useDirtyDocsStore, useSaveStatusStore } from '../yjs/DocumentRegistry';
import { KeyboardShortcutsModal } from './KeyboardShortcutsModal';
import { ActivityMonitorModal } from './ActivityMonitorModal';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Effect, EffectState } from '@tauri-apps/api/window';
import {
  Minimize,
  Maximize,
  Square,
  X,
  Settings,
  Keyboard,
  CheckCircle,
  Activity,
  Sparkles,
} from 'lucide-react';
import { cn } from '../lib/utils';
import { useChromeTheme } from '../design/useChromeTheme';
import { useGitStore } from '../git/gitStore';
import { refreshGit, sync as gitSync } from '../git/gitController';
import { showAlertDialog } from '../lib/tauriDialog';

const APP_NAME = 'Frontmatter';
const isMac =
  typeof navigator !== 'undefined' &&
  /Mac|iPod|iPhone|iPad/.test(navigator.platform);

import { showNativeContextMenu } from '../menu/nativeContextMenu';

function UserAvatarMenu() {
  const { openSettings } = useSettingsStore();
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showActivityMonitor, setShowActivityMonitor] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);

  // Global shortcut: Cmd/Ctrl+Shift+K to open shortcuts modal
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        setShowShortcuts((v) => !v);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  // Listen for event-driven open from other parts of the app
  useEffect(() => {
    const handler = () => setShowShortcuts(true);
    window.addEventListener('open-keyboard-shortcuts', handler);
    return () => window.removeEventListener('open-keyboard-shortcuts', handler);
  }, []);

  useEffect(() => {
    const handler = () => setShowActivityMonitor(true);
    window.addEventListener('open-activity-monitor', handler);
    return () => window.removeEventListener('open-activity-monitor', handler);
  }, []);

  const openNativeMenu = useCallback((e?: React.MouseEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    const rect = buttonRef.current?.getBoundingClientRect();
    const pos = rect ? { x: rect.left, y: rect.bottom + 4 } : undefined;

    void showNativeContextMenu([
      {
        id: 'settings_preferences',
        label: 'Preferences...',
        accelerator: isMac ? 'Cmd+,' : 'Ctrl+,',
        onSelect: () => openSettings('general'),
      },
      {
        id: 'settings_activity_monitor',
        label: 'Activity Monitor',
        onSelect: () => setShowActivityMonitor(true),
      },
      {
        id: 'settings_keyboard_shortcuts',
        label: 'Keyboard Shortcuts',
        accelerator: isMac ? 'Cmd+Shift+K' : 'Ctrl+Shift+K',
        onSelect: () => setShowShortcuts(true),
      },
    ], pos);
  }, [openSettings]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={openNativeMenu}
        onContextMenu={openNativeMenu}
        className="w-7 h-7 rounded-[var(--ds-radius-md)] flex items-center justify-center transition-all cursor-pointer overflow-hidden flex-shrink-0 text-[var(--ds-fg-secondary)] hover:text-[var(--ds-fg)] hover:bg-[var(--ds-tint)]"
        aria-label="Settings menu"
      >
        <Settings className="w-3.5 h-3.5" />
      </button>

      <KeyboardShortcutsModal
        isOpen={showShortcuts}
        onClose={() => setShowShortcuts(false)}
      />

      <ActivityMonitorModal
        isOpen={showActivityMonitor}
        onClose={() => setShowActivityMonitor(false)}
      />
    </>
  );
}

function WindowControls({
  isMaximized,
  onClose,
  onMaximize,
  onMinimize,
}: {
  isMaximized: boolean;
  onClose: () => void;
  onMaximize: () => void;
  onMinimize: () => void;
}) {
  return (
    <div className="flex items-center" style={{ marginLeft: '4px' }}>
      <button
        onClick={onMinimize}
        className="w-11 h-8 flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 transition cursor-pointer"
        aria-label="Minimize"
      >
        <Minimize className="w-4 h-4 text-gray-600 dark:text-gray-300" />
      </button>
      <button
        onClick={onMaximize}
        className="w-11 h-8 flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 transition cursor-pointer"
        aria-label={isMaximized ? 'Restore' : 'Maximize'}
      >
        {isMaximized ? (
          <Square className="w-3.5 h-3.5 text-gray-600 dark:text-gray-300" />
        ) : (
          <Maximize className="w-4 h-4 text-gray-600 dark:text-gray-300" />
        )}
      </button>
      <button
        onClick={onClose}
        className="w-11 h-8 flex items-center justify-center hover:bg-red-500 hover:text-white transition cursor-pointer group"
        aria-label="Close"
      >
        <X className="w-4 h-4 text-gray-600 dark:text-gray-300 group-hover:text-white" />
      </button>
    </div>
  );
}

export function TitleBar() {
  const { currentDocumentId, documents } = useWorkspace();
  const { settings } = useSettingsStore();
  const gitStatus = useGitStore((s) => s.status);
  const gitRepo = useGitStore((s) => s.repoStatus);
  const isDirty = useDirtyDocsStore((s) =>
    currentDocumentId ? s.dirtyDocs.has(currentDocumentId) : false,
  );
  const saveStatus = useSaveStatusStore((s) =>
    currentDocumentId ? (s.statusByDoc[currentDocumentId] ?? 'idle') : 'idle',
  );
  const saveError = useSaveStatusStore((s) =>
    currentDocumentId ? s.errorByDoc[currentDocumentId] : undefined,
  );

  useChromeTheme();

  const [isMaximized, setIsMaximized] = useState(false);

  const currentDoc = documents.find((d) => d.id === currentDocumentId);

  const docTitle = currentDoc?.title || 'Untitled Document';
  const menuTitle = currentDocumentId ? `${docTitle} - ${APP_NAME}` : APP_NAME;

  useEffect(() => {
    let active = true;
    invoke<boolean>('get_window_state')
      .then((state) => {
        if (active) setIsMaximized(state);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (isMac) {
      getCurrentWindow()
        .setEffects({
          effects: [Effect.Titlebar],
          state: EffectState.FollowsWindowActiveState,
          radius: 0,
        })
        .catch(() => {});
    }
  }, [isMac]);

  const handleClose = useCallback(async () => {
    await invoke('close_window');
  }, []);

  const handleMaximize = useCallback(async () => {
    const state = await invoke<boolean>('get_window_state');
    if (state) {
      await invoke('restore_window');
      setIsMaximized(false);
    } else {
      await invoke('maximize_window');
      setIsMaximized(true);
    }
  }, []);

  const handleMinimize = useCallback(async () => {
    await invoke('minimize_window');
  }, []);

  const handleDoubleClick = useCallback(() => {
    if (!isMac) {
      handleMaximize();
    }
  }, [isMac, handleMaximize]);

  const handleContextMenu = useCallback(
    (e: React.MouseEvent) => {
      if (!isMac) {
        e.preventDefault();
      }
    },
    [isMac],
  );

  return (
    <div
      role="banner"
      className="h-10 flex items-center justify-between select-none border-b border-black/5 dark:border-white/5 flex-shrink-0 bg-[var(--editor-secondary-bg)]"
      style={{
        transition: 'background-color 0.3s ease',
        paddingLeft: isMac ? '80px' : '12px',
        paddingRight: isMac ? '12px' : '0px',
      }}
      data-tauri-drag-region
      onDoubleClick={handleDoubleClick}
      onContextMenu={handleContextMenu}
    >
      {/* Center: Document title + active document save state */}
      <div
        className="absolute left-1/2 -translate-x-1/2 flex items-center min-w-0 max-w-[40vw] gap-2 relative"
        data-tauri-drag-region
      >
        <span
          className="text-sm font-medium truncate text-[var(--editor-text-color)] opacity-90 animate-in fade-in duration-200"
          title={menuTitle}
        >
          {menuTitle}
        </span>
        {currentDocumentId && saveStatus === 'error' && (
          <span
            className="text-[11px] font-medium text-red-500 whitespace-nowrap"
            title={saveError || 'Failed to save to disk'}
          >
            Save failed
          </span>
        )}
        {currentDocumentId && saveStatus === 'saving' && (
          <span className="text-[11px] opacity-50 whitespace-nowrap">
            Saving…
          </span>
        )}
        {currentDocumentId && saveStatus !== 'error' && saveStatus !== 'saving' && isDirty && (
          <span
            className="w-1.5 h-1.5 rounded-full bg-[var(--editor-text-color)] opacity-50 flex-shrink-0"
            title="Unsaved changes"
            aria-label="Unsaved changes"
          />
        )}
      </div>

      {/* Right side controls */}
      <div className="flex items-center gap-2 relative flex-shrink-0 ml-auto">
        {gitRepo === 'repo' && gitStatus && (() => {
          const conflictedFiles = gitStatus.entries
            .filter((entry) => entry.status.includes('U'))
            .map((entry) => entry.path);
          const uniqueConflicts = Array.from(new Set(conflictedFiles));
          const hasConflict = uniqueConflicts.length > 0;
          const showGitState = hasConflict || gitStatus.dirty || gitStatus.ahead > 0 || gitStatus.behind > 0;
          if (!showGitState) return null;
          const hasRemote = useGitStore.getState().remoteExists;
          const handleClick = () => {
            if (hasConflict) {
              void showAlertDialog(
                'Merge Conflicts',
                `Resolve conflicts in:\n${uniqueConflicts.join('\n')}`,
              );
              return;
            }
            if (hasRemote && (gitStatus.ahead > 0 || gitStatus.behind > 0)) {
              void gitSync();
              return;
            }
            void refreshGit({ light: true, force: true });
          };
          return (
            <button
              type="button"
              onClick={handleClick}
              className="flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] whitespace-nowrap cursor-pointer border transition-colors"
              style={{
                backgroundColor: hasConflict ? 'var(--ds-surface)' : 'transparent',
                borderColor: hasConflict ? 'var(--ds-danger)' : 'transparent',
                color: hasConflict ? 'var(--ds-danger)' : 'var(--ds-fg-meta)',
              }}
              title={
                hasConflict
                  ? 'Click to view conflicted files'
                  : hasRemote && (gitStatus.ahead > 0 || gitStatus.behind > 0)
                    ? 'Click to sync with remote'
                    : 'Click to refresh git status'
              }
            >
              <span
                className="w-1.5 h-1.5 rounded-full flex-shrink-0"
                style={{
                  backgroundColor: hasConflict
                    ? 'var(--ds-danger)'
                    : gitStatus.dirty
                      ? 'var(--ds-warning)'
                      : 'var(--ds-accent)',
                }}
              />
              <span>
                {hasConflict
                  ? 'Conflict'
                  : gitStatus.dirty
                    ? 'Uncommitted'
                    : ''}
                {gitStatus.ahead > 0 ? `${hasConflict || gitStatus.dirty ? ' · ' : ''}↑${gitStatus.ahead}` : ''}
                {gitStatus.behind > 0 ? `${hasConflict || gitStatus.dirty || gitStatus.ahead > 0 ? ' · ' : ''}↓${gitStatus.behind}` : ''}
              </span>
            </button>
          );
        })()}
        {!isMac && (
          <WindowControls
            isMaximized={isMaximized}
            onClose={handleClose}
            onMaximize={handleMaximize}
            onMinimize={handleMinimize}
          />
        )}

        <UserAvatarMenu />


      </div>
    </div>
  );
}

