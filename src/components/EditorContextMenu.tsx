import React, { useEffect } from 'react';
import { showNativeContextMenu, type NativeContextMenuEntry } from '../menu/nativeContextMenu';

const isMac = typeof navigator !== 'undefined' && /Mac|iPod|iPhone|iPad/.test(navigator.platform);

export interface EditorContextMenuProps {
  position: { x: number; y: number } | null;
  hasSelection: boolean;
  onClose: () => void;
  onCopy: () => void;
  onCut: () => void;
  onPaste: () => void;
  onAddNote?: (note: string) => void;
  onInsertLink: () => void;
  onDelete: () => void;
}

export function EditorContextMenu({
  position,
  hasSelection,
  onClose,
  onCopy,
  onCut,
  onPaste,
  onAddNote,
  onInsertLink,
  onDelete,
}: EditorContextMenuProps) {
  useEffect(() => {
    if (!position) return;

    const entries: NativeContextMenuEntry[] = [
      {
        id: 'cm_editor_cut',
        label: 'Cut',
        accelerator: isMac ? 'Cmd+X' : 'Ctrl+X',
        enabled: hasSelection,
        onSelect: () => {
          onCut();
        },
      },
      {
        id: 'cm_editor_copy',
        label: 'Copy',
        accelerator: isMac ? 'Cmd+C' : 'Ctrl+C',
        enabled: hasSelection,
        onSelect: () => {
          onCopy();
        },
      },
      {
        id: 'cm_editor_paste',
        label: 'Paste',
        accelerator: isMac ? 'Cmd+V' : 'Ctrl+V',
        enabled: true,
        onSelect: () => {
          onPaste();
        },
      },
      { divider: true },
    ];

    if (onAddNote) {
      entries.push({
        id: 'cm_editor_add_note',
        label: 'Add Note',
        enabled: hasSelection,
        onSelect: async () => {
          const { showPromptDialog } = await import('../lib/tauriDialog');
          const note = await showPromptDialog('Add Note', 'Enter note:');
          if (note?.trim()) {
            onAddNote(note.trim());
          }
        },
      });
    }

    entries.push(
      {
        id: 'cm_editor_insert_link',
        label: 'Insert Link',
        accelerator: isMac ? 'Cmd+K' : 'Ctrl+K',
        onSelect: () => {
          onInsertLink();
        },
      },
      { divider: true },
      {
        id: 'cm_editor_delete',
        label: 'Delete',
        enabled: hasSelection,
        danger: true,
        onSelect: () => {
          onDelete();
        },
      },
    );

    void showNativeContextMenu(entries, position);
    onClose();
  }, [position, hasSelection, onClose, onCopy, onCut, onPaste, onAddNote, onInsertLink, onDelete]);

  return null;
}
