import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useSettingsStore } from '../settings/settingsStore';
import { useWorkspace } from '../workspace/WorkspaceProvider';
import { registry } from '../yjs/DocumentRegistry';
import { KeyboardShortcutsModal } from './KeyboardShortcutsModal';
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

const APP_NAME = 'Frontmatter';
const isMac =
  typeof navigator !== 'undefined' &&
  /Mac|iPod|iPhone|iPad/.test(navigator.platform);

function UserAvatarMenu() {
  const { openSettings } = useSettingsStore();
  const [isOpen, setIsOpen] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: globalThis.MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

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

  const handlePreferences = useCallback(() => {
    setIsOpen(false);
    openSettings('general');
  }, [openSettings]);

  const handleActivityMonitor = useCallback(() => {
    setIsOpen(false);
    window.dispatchEvent(new CustomEvent('open-activity-monitor'));
  }, []);

  const handleKeyboardShortcuts = useCallback(() => {
    setIsOpen(false);
    setShowShortcuts(true);
  }, []);

  return (
    <>
      <div className="relative" ref={menuRef}>
        <button
          onClick={() => setIsOpen((v) => !v)}
          className="w-7 h-7 rounded-full border hover:border-black/20 bg-black/5 hover:bg-black/10 flex items-center justify-center shadow-sm transition-all active:scale-90 duration-150 cursor-pointer overflow-hidden flex-shrink-0"
          style={{ borderColor: 'rgba(0,0,0,0.10)' }}
          aria-label="Settings menu"
          aria-expanded={isOpen}
        >
          <div className="w-full h-full flex items-center justify-center text-[var(--editor-text-color)] opacity-70 hover:opacity-100 select-none">
            <Settings className="w-3.5 h-3.5" />
          </div>
        </button>

        {isOpen && (
          <div
            className="absolute right-0 mt-2 w-52 rounded-xl border border-black/10 bg-white dark:bg-zinc-900 shadow-xl z-50 text-sm animate-in fade-in zoom-in-95 duration-100"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-1">
              <button
                onClick={handlePreferences}
                className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 text-gray-700 dark:text-gray-200 text-xs flex items-center gap-2 transition cursor-pointer"
              >
                <Settings className="w-3.5 h-3.5" /> Preferences
              </button>
              <button
                onClick={handleActivityMonitor}
                className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 text-gray-700 dark:text-gray-200 text-xs flex items-center gap-2 transition cursor-pointer"
              >
                <Activity className="w-3.5 h-3.5 text-emerald-500" /> Activity Monitor
              </button>
              <button
                onClick={handleKeyboardShortcuts}
                className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 text-gray-700 dark:text-gray-200 text-xs flex items-center justify-between gap-2 transition cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Keyboard className="w-3.5 h-3.5" /> Keyboard Shortcuts
                </span>
                <span className="flex items-center gap-0.5 opacity-50">
                  <kbd className="text-[9px] font-semibold px-1 py-0.5 rounded border border-current leading-none">⌘</kbd>
                  <kbd className="text-[9px] font-semibold px-1 py-0.5 rounded border border-current leading-none">⇧</kbd>
                  <kbd className="text-[9px] font-semibold px-1 py-0.5 rounded border border-current leading-none">K</kbd>
                </span>
              </button>
              <button
                className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 text-gray-700 dark:text-gray-200 text-xs flex items-center gap-2 transition cursor-pointer"
              >
                <CheckCircle className="w-3.5 h-3.5" /> Check for Updates
              </button>
            </div>
          </div>
        )}
      </div>

      <KeyboardShortcutsModal
        isOpen={showShortcuts}
        onClose={() => setShowShortcuts(false)}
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
  const { openSettings, settings } = useSettingsStore();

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
      {/* Center: Document title — absolutely positioned so it stays centered */}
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

      </div>

      {/* Right side controls */}
      <div className="flex items-center gap-1 relative flex-shrink-0 ml-auto">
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

