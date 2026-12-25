import { useEffect } from 'react';
import { matchesCombo, SHORTCUTS_BY_ID } from './shortcuts';
import { useDrawingStore } from '../drawing/drawingStore';
import { useSettingsStore } from '../settings/settingsStore';
import { withActiveEditor } from '../editor/activeEditor';
import { applyImage } from '../editor/formatting/commands';
import { dispatchStepIssue } from '../review/lintSelectionStore';
import { useChromeStore } from '../layout/chromeStore';

let _currentDocId: string | null = null;
export function setCurrentDocId(id: string | null) {
  _currentDocId = id;
}

const GLOBAL_ACTIONS: Record<string, () => void> = {
  'toggle-focus-mode': () => window.dispatchEvent(new CustomEvent('toggle-focus-mode')),
  'open-whiteboard': () => {
    if (_currentDocId) {
      useDrawingStore.getState().open({
        mode: 'new-drawing',
        documentId: _currentDocId,
        onSave: (url: string) => {
          withActiveEditor((view) => applyImage(view, url));
        },
      });
    }
  },
  'open-preferences': () => useSettingsStore.getState().openSettings(),
  'new-document': () => window.dispatchEvent(new CustomEvent('new-document')),
  'next-issue': () => dispatchStepIssue(1),
  'prev-issue': () => dispatchStepIssue(-1),
};

export function useGlobalShortcuts() {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // Escape key exits focus mode if currently active
      if (e.key === 'Escape' && document.body.getAttribute('data-focus-mode') === 'true') {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('toggle-focus-mode'));
        return;
      }

      // Cmd/Ctrl+` toggles the integrated terminal even when focused inside xterm's textarea.
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && (e.key === '`' || e.code === 'Backquote')) {
        e.preventDefault();
        useChromeStore.getState().toggleTerminal();
        return;
      }

      const target = e.target as HTMLElement;
      const isPlainInput = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA';
      if (isPlainInput) return;

      const isContentEditable = target.isContentEditable;

      for (const [id, action] of Object.entries(GLOBAL_ACTIONS)) {
        const shortcut = SHORTCUTS_BY_ID[id];
        if (shortcut && matchesCombo(e, shortcut.combo)) {
          // If typing in contentEditable, only execute modifier shortcuts (with Cmd or Ctrl)
          if (isContentEditable && !shortcut.combo.meta && !shortcut.combo.ctrl && !shortcut.combo.alt) {
            continue;
          }
          e.preventDefault();
          action();
          return;
        }
      }
    };
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, []);
}
