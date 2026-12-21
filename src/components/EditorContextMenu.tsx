import React, { useEffect, useRef } from 'react';
import { showNativeContextMenu, type NativeContextMenuEntry } from '../menu/nativeContextMenu';
import { osSpellCheckWord, osSpellLearnWord } from '../review/osSpell';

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
  /** Word under the click, so the OS dictionary can offer replacements. */
  spellWord?: string | null;
  onReplaceWord?: (replacement: string) => void;
}

const SPELL_TIMEOUT_MS = 120;
const spellResultCache = new Map<string, { misspelled: boolean; suggestions: string[] }>();

async function checkWordFast(word: string): Promise<{ misspelled: boolean; suggestions: string[] } | null> {
  const key = word.toLowerCase();
  const cached = spellResultCache.get(key);
  if (cached) return cached;
  try {
    const result = await Promise.race([
      osSpellCheckWord(word),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), SPELL_TIMEOUT_MS)),
    ]);
    if (result) {
      if (spellResultCache.size > 200) {
        const oldest = spellResultCache.keys().next().value;
        if (oldest !== undefined) spellResultCache.delete(oldest);
      }
      spellResultCache.set(key, result);
    }
    return result;
  } catch {
    return null;
  }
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
  spellWord,
  onReplaceWord,
}: EditorContextMenuProps) {
  const latestRef = useRef({
    hasSelection,
    onClose,
    onCopy,
    onCut,
    onPaste,
    onAddNote,
    onInsertLink,
    onDelete,
    spellWord,
    onReplaceWord,
  });
  latestRef.current = {
    hasSelection,
    onClose,
    onCopy,
    onCut,
    onPaste,
    onAddNote,
    onInsertLink,
    onDelete,
    spellWord,
    onReplaceWord,
  };

  useEffect(() => {
    if (!position) return;
    let cancelled = false;
    const pos = position;

    const open = async () => {
      const {
        hasSelection: sel,
        onClose: close,
        onCopy: copy,
        onCut: cut,
        onPaste: paste,
        onAddNote: addNote,
        onInsertLink: insertLink,
        onDelete: del,
        spellWord: word,
        onReplaceWord: replaceWord,
      } = latestRef.current;

      const entries: NativeContextMenuEntry[] = [];

      if (word && replaceWord) {
        const spell = await checkWordFast(word);
        if (cancelled) return;
        if (spell?.misspelled) {
          for (const suggestion of spell.suggestions) {
            entries.push({
              id: `cm_spell_${suggestion}`,
              label: suggestion,
              onSelect: () => replaceWord(suggestion),
            });
          }
          if (spell.suggestions.length === 0) {
            entries.push({
              id: 'cm_spell_none',
              label: 'No spelling suggestions',
              enabled: false,
            });
          }
          entries.push({
            id: 'cm_spell_learn',
            label: `Learn “${word}”`,
            onSelect: () => {
              spellResultCache.delete(word.toLowerCase());
              void osSpellLearnWord(word);
            },
          });
          entries.push({ divider: true });
        }
      }

      entries.push(
        {
          id: 'cm_editor_cut',
          label: 'Cut',
          accelerator: isMac ? 'Cmd+X' : 'Ctrl+X',
          enabled: sel,
          onSelect: () => cut(),
        },
        {
          id: 'cm_editor_copy',
          label: 'Copy',
          accelerator: isMac ? 'Cmd+C' : 'Ctrl+C',
          enabled: sel,
          onSelect: () => copy(),
        },
        {
          id: 'cm_editor_paste',
          label: 'Paste',
          accelerator: isMac ? 'Cmd+V' : 'Ctrl+V',
          enabled: true,
          onSelect: () => paste(),
        },
        { divider: true },
      );

      if (addNote) {
        entries.push({
          id: 'cm_editor_add_note',
          label: 'Add Note',
          enabled: sel,
          onSelect: async () => {
            const { showPromptDialog } = await import('../lib/tauriDialog');
            const note = await showPromptDialog('Add Note', 'Enter note:');
            if (note?.trim()) {
              addNote(note.trim());
            }
          },
        });
      }

      entries.push(
        {
          id: 'cm_editor_insert_link',
          label: 'Insert Link',
          accelerator: isMac ? 'Cmd+K' : 'Ctrl+K',
          onSelect: () => insertLink(),
        },
        { divider: true },
        {
          id: 'cm_editor_delete',
          label: 'Delete',
          enabled: sel,
          danger: true,
          onSelect: () => del(),
        },
      );

      if (!cancelled) {
        void showNativeContextMenu(entries, pos);
        close();
      }
    };

    void open();
    return () => {
      cancelled = true;
    };
  }, [position]);

  return null;
}
