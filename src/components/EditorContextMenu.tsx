import React, { useEffect, useRef } from 'react';
import { syntaxTree } from '@codemirror/language';
import { Transaction } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import {
  showNativeContextMenu,
  type NativeContextMenuEntry,
} from '../menu/nativeContextMenu';
import { osSpellCheckWord, osSpellLearnWord, wordAt } from '../review/osSpell';
import {
  boldCommand,
  codeCommand,
  insertMarkdownBlock,
  italicCommand,
  linkCommand,
  setHeadingLevel,
  strikethroughCommand,
  toggleLinePrefix,
} from '../editor/formatting/commands';
import { editorContextMenuFacet, type EditorContextHit } from '../editor/contextMenuFacet';
import { normalizeMarkdownUrl, parseMarkdownLinkToken } from '../editor/extensions/inlinePreview/markdown';
import { ingestImage, resolveImageUrl } from '../images/imageService';
import type { ImageContext } from '../images/imageTypes';
import { showToast } from '../lib/toast';
import { t } from '../i18n';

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

export interface OpenEditorContextMenuOptions {
  onAddNote?: (note: string, range: { from: number; to: number }) => void | Promise<void>;
  imageContext?: ImageContext | null;
  /** Enables "Insert -> Reference (@)…" when the `@` reference picker is active in this stage. */
  allowReferenceInsert?: boolean;
  /** Hides Markdown Format / Insert submenus (e.g. in read-only version diff preview). */
  hideFormatting?: boolean;
  /** Stage-specific items placed near the top of the menu (e.g. diff revert actions). */
  extraTopEntries?: (hit: EditorContextHit) => NativeContextMenuEntry[];
  onBeforeOpen?: () => void;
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

async function openExternalUrl(rawUrl: string): Promise<void> {
  const clean = normalizeMarkdownUrl(rawUrl);
  if (!clean) return;
  const resolved = resolveImageUrl(clean);
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('open_browser_url', { url: resolved });
  } catch {
    window.open(resolved, '_blank', 'noopener,noreferrer');
  }
}

function findLinkUrlAt(
  view: EditorView,
  pos: number,
  range: { from: number; to: number },
): string | null {
  const doc = view.state.doc;
  const searchFrom = Math.min(pos, range.from);
  const searchTo = Math.max(pos, range.to);
  const overlaps = (nodeFrom: number, nodeTo: number) =>
    (pos >= nodeFrom && pos <= nodeTo) ||
    (searchFrom < searchTo && nodeFrom < searchTo && nodeTo > searchFrom);

  let foundUrl: string | null = null;
  syntaxTree(view.state).iterate({
    from: Math.max(0, searchFrom - 1),
    to: Math.min(doc.length, searchTo + 1),
    enter(node) {
      if (foundUrl) return false;
      if (node.name === 'Link' && overlaps(node.from, node.to)) {
        const parsed = parseMarkdownLinkToken(doc.sliceString(node.from, node.to));
        if (parsed?.url && normalizeMarkdownUrl(parsed.url)) {
          foundUrl = parsed.url;
          return false;
        }
      }
      if ((node.name === 'URL' || node.name === 'Autolink') && overlaps(node.from, node.to)) {
        const raw = doc.sliceString(node.from, node.to).replace(/^<|>$/g, '');
        if (normalizeMarkdownUrl(raw)) {
          foundUrl = raw;
          return false;
        }
      }
    },
  });
  return foundUrl;
}

function resolveClickOffset(view: EditorView, clientX: number, clientY: number): number {
  const rect = view.contentDOM.getBoundingClientRect();
  // Keyboard ContextMenu / Shift+F10 events fire at (0, 0), and unmeasured
  // headless layouts report 0x0 bounds where posAtCoords collapses to 0.
  if ((clientX === 0 && clientY === 0) || (rect.width === 0 && rect.height === 0)) {
    return view.state.selection.main.head;
  }

  const direct = view.posAtCoords({ x: clientX, y: clientY });
  if (direct !== null) return direct;

  if (rect.height > 0) {
    if (clientY < rect.top) return 0;
    if (clientY > rect.bottom) return view.state.doc.length;
    if (rect.width > 0) {
      const clampedX = Math.max(rect.left + 8, Math.min(clientX, rect.right - 8));
      const horizontalHit = view.posAtCoords({ x: clampedX, y: clientY });
      if (horizontalHit !== null) return horizontalHit;
    }
  }
  return view.state.selection.main.head;
}

function generateReferenceId(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let suffix = '';
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    for (let i = 0; i < bytes.length; i++) {
      suffix += alphabet[bytes[i] % alphabet.length];
    }
  } else {
    for (let i = 0; i < 6; i++) {
      suffix += alphabet[Math.floor(Math.random() * alphabet.length)];
    }
  }
  return `ref-${suffix}`;
}

function insertReferenceSyntax(view: EditorView): void {
  if (view.state.readOnly) return;
  const refId = generateReferenceId();
  const openPrefix = '{ref="';
  const snippet = `${openPrefix}${refId}"}`;
  const pos = view.state.selection.main.head;
  const line = view.state.doc.lineAt(pos);
  const needsLeadingNewline = line.text.trim().length > 0;
  const prefix = needsLeadingNewline ? '\n' : '';
  const insertAt = needsLeadingNewline ? line.to : pos;
  const idStart = insertAt + prefix.length + openPrefix.length;

  view.dispatch({
    changes: { from: insertAt, to: insertAt, insert: `${prefix}${snippet}` },
    selection: { anchor: idStart, head: idStart + refId.length },
    scrollIntoView: true,
    annotations: Transaction.userEvent.of('input'),
  });
  view.focus();
}

function dispatchEditorChange(
  view: EditorView,
  from: number,
  to: number,
  insert: string,
  userEvent: string,
  cursorAt = from + insert.length,
): void {
  if (view.state.readOnly) return;
  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: cursorAt },
    annotations: Transaction.userEvent.of(userEvent),
  });
  view.focus();
}

async function pasteIntoEditor(
  view: EditorView,
  range: { from: number; to: number },
  imageContext?: ImageContext | null,
): Promise<void> {
  if (view.state.readOnly) return;
  try {
    if (imageContext && navigator.clipboard?.read) {
      try {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          const imgType = item.types.find((t) => t.startsWith('image/'));
          if (imgType) {
            const blob = await item.getType(imgType);
            const ext = imgType.split('/')[1] || 'png';
            const result = await ingestImage(blob, imageContext, `pasted.${ext}`);
            const md = `![image](${result.url})`;
            dispatchEditorChange(view, range.from, range.to, md, 'input.paste');
            return;
          }
        }
      } catch {
        // Fall back to plain text clipboard read when ClipboardItem API isn't permitted
      }
    }
    const text = await navigator.clipboard.readText();
    dispatchEditorChange(view, range.from, range.to, text, 'input.paste');
  } catch {
    showToast(t('editorContextMenu.couldNotReadClipboard'));
  }
}

/**
 * Opens the context menu directly from a right-click event anywhere on an
 * editor or its surrounding page container, eliminating React state/effect
 * cancellation races and dead zones below the last line.
 */
export async function openEditorContextMenu(
  view: EditorView,
  event: React.MouseEvent | MouseEvent,
  options: OpenEditorContextMenuOptions = {},
): Promise<void> {
  if (event.defaultPrevented) return;
  event.preventDefault();
  event.stopPropagation();

  options.onBeforeOpen?.();

  const clientX = event.clientX;
  const clientY = event.clientY;
  const clickPos = resolveClickOffset(view, clientX, clientY);
  const currentSel = view.state.selection.main;
  const clickedInsideSelection =
    !currentSel.empty && clickPos >= currentSel.from && clickPos <= currentSel.to;

  // Move the caret to the right-clicked location when clicking outside an
  // existing selection so Paste, Insert, and Format act where the user clicked.
  if (!clickedInsideSelection && !view.state.readOnly) {
    view.dispatch({ selection: { anchor: clickPos } });
  }

  const activeSel = clickedInsideSelection
    ? { from: currentSel.from, to: currentSel.to }
    : { from: clickPos, to: clickPos };
  const hasSelection = activeSel.from !== activeSel.to;
  const readOnly = view.state.readOnly;
  const docText = view.state.doc.toString();

  const hit: EditorContextHit = {
    view,
    pos: clickPos,
    clientX,
    clientY,
    readOnly,
    hasSelection,
    selectionFrom: activeSel.from,
    selectionTo: activeSel.to,
  };

  const entries: NativeContextMenuEntry[] = [];

  // 1. OS Spelling Suggestions
  if (!readOnly && !hasSelection) {
    const wordHit = wordAt(docText, clickPos);
    if (wordHit) {
      const spell = await checkWordFast(wordHit.word);
      if (spell?.misspelled) {
        for (const suggestion of spell.suggestions) {
          entries.push({
            id: `cm_spell_${suggestion}`,
            label: suggestion,
            onSelect: () => {
              if (view.state.doc.sliceString(wordHit.from, wordHit.to) !== wordHit.word) return;
              dispatchEditorChange(view, wordHit.from, wordHit.to, suggestion, 'input.replace');
            },
          });
        }
        if (spell.suggestions.length === 0) {
          entries.push({
            id: 'cm_spell_none',
            label: t('editorContextMenu.noSpellingSuggestions'),
            enabled: false,
          });
        }
        entries.push({
          id: 'cm_spell_learn',
          label: t('editorContextMenu.learnWord', { word: wordHit.word }),
          onSelect: () => {
            spellResultCache.delete(wordHit.word.toLowerCase());
            void osSpellLearnWord(wordHit.word);
          },
        });
        entries.push({ divider: true });
      }
    }
  }

  // 2. Stage-specific top entries (e.g. diff revert actions in VersionPreviewView)
  if (options.extraTopEntries) {
    const extra = options.extraTopEntries(hit);
    if (extra.length > 0) {
      entries.push(...extra, { divider: true });
    }
  }

  // 3. Link actions when right-clicking a Markdown link or URL
  const linkUrl = findLinkUrlAt(view, clickPos, activeSel);
  if (linkUrl) {
    entries.push(
      {
        id: 'cm_link_open',
        label: t('editorContextMenu.openLink'),
        onSelect: () => void openExternalUrl(linkUrl),
      },
      {
        id: 'cm_link_copy',
        label: t('editorContextMenu.copyLinkAddress'),
        onSelect: () => {
          void navigator.clipboard.writeText(linkUrl).catch(() => {
            showToast(t('editorContextMenu.couldNotCopyLink'));
          });
        },
      },
      { divider: true },
    );
  }

  // 4. Feature-contributed actions (such as References: Sync, Open Source, Assign Reference ID…)
  const contributors = view.state.facet(editorContextMenuFacet);
  for (const contributor of contributors) {
    try {
      const contributed = await contributor(hit);
      if (contributed.length > 0) {
        entries.push(...contributed, { divider: true });
      }
    } catch (err) {
      console.warn('[EditorContextMenu] Feature contributor failed:', err);
    }
  }

  // 5. Standard Clipboard & Selection Group
  entries.push(
    {
      id: 'cm_editor_cut',
      label: t('common.cut'),
      accelerator: isMac ? 'Cmd+X' : 'Ctrl+X',
      enabled: !readOnly && hasSelection,
      onSelect: async () => {
        try {
          await navigator.clipboard.writeText(view.state.sliceDoc(activeSel.from, activeSel.to));
          dispatchEditorChange(view, activeSel.from, activeSel.to, '', 'delete', activeSel.from);
        } catch {
          showToast(t('editorContextMenu.couldNotCut'));
        }
      },
    },
    {
      id: 'cm_editor_copy',
      label: t('common.copy'),
      accelerator: isMac ? 'Cmd+C' : 'Ctrl+C',
      enabled: hasSelection,
      onSelect: () => {
        void navigator.clipboard
          .writeText(view.state.sliceDoc(activeSel.from, activeSel.to))
          .catch(() => showToast(t('editorContextMenu.couldNotCopy')));
      },
    },
    !readOnly
      ? {
          id: 'cm_editor_paste',
          label: t('common.paste'),
          accelerator: isMac ? 'Cmd+V' : 'Ctrl+V',
          enabled: true,
          onSelect: () => pasteIntoEditor(view, activeSel, options.imageContext),
        }
      : null,
    !readOnly
      ? {
          id: 'cm_editor_delete',
          label: t('common.delete'),
          enabled: hasSelection,
          danger: true,
          onSelect: () => {
            if (!hasSelection) return;
            dispatchEditorChange(view, activeSel.from, activeSel.to, '', 'delete', activeSel.from);
          },
        }
      : null,
    { divider: true },
    {
      id: 'cm_editor_select_all',
      label: t('common.selectAll'),
      accelerator: isMac ? 'Cmd+A' : 'Ctrl+A',
      enabled: view.state.doc.length > 0,
      onSelect: () => {
        view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
        view.focus();
      },
    },
  );

  // 6. Notes, Format & Insert Submenus
  if (!readOnly && !options.hideFormatting) {
    entries.push({ divider: true });

    if (options.onAddNote) {
      const addNote = options.onAddNote;
      entries.push({
        id: 'cm_editor_add_note',
        label: t('editorContextMenu.addNoteMenu'),
        enabled: hasSelection,
        onSelect: async () => {
          const { showPromptDialog } = await import('../lib/tauriDialog');
          const note = await showPromptDialog(t('editorContextMenu.addNoteTitle'), t('editorContextMenu.addNotePrompt'));
          if (note?.trim()) {
            await addNote(note.trim(), activeSel);
          }
        },
      });
    }

    entries.push(
      {
        id: 'cm_editor_format_sub',
        label: t('editorContextMenu.format'),
        subitems: [
          {
            id: 'cm_fmt_bold',
            label: t('editorContextMenu.bold'),
            accelerator: isMac ? 'Cmd+B' : 'Ctrl+B',
            onSelect: () => boldCommand.apply(view),
          },
          {
            id: 'cm_fmt_italic',
            label: t('editorContextMenu.italic'),
            accelerator: isMac ? 'Cmd+I' : 'Ctrl+I',
            onSelect: () => italicCommand.apply(view),
          },
          {
            id: 'cm_fmt_strike',
            label: t('editorContextMenu.strikethrough'),
            onSelect: () => strikethroughCommand.apply(view),
          },
          {
            id: 'cm_fmt_code',
            label: t('editorContextMenu.inlineCode'),
            accelerator: isMac ? 'Cmd+E' : 'Ctrl+E',
            onSelect: () => codeCommand.apply(view),
          },
          { divider: true },
          {
            id: 'cm_fmt_h1',
            label: t('editorContextMenu.heading1'),
            onSelect: () => setHeadingLevel(view, 1),
          },
          {
            id: 'cm_fmt_h2',
            label: t('editorContextMenu.heading2'),
            onSelect: () => setHeadingLevel(view, 2),
          },
          {
            id: 'cm_fmt_h3',
            label: t('editorContextMenu.heading3'),
            onSelect: () => setHeadingLevel(view, 3),
          },
          { divider: true },
          {
            id: 'cm_fmt_quote',
            label: t('editorContextMenu.blockquote'),
            onSelect: () => toggleLinePrefix(view, '> ', /^\s{0,3}>\s?/),
          },
          {
            id: 'cm_fmt_bullet',
            label: t('editorContextMenu.bulletList'),
            onSelect: () => toggleLinePrefix(view, '- ', /^\s*[-*+]\s+/),
          },
          {
            id: 'cm_fmt_task',
            label: t('editorContextMenu.taskList'),
            onSelect: () => toggleLinePrefix(view, '- [ ] ', /^\s*[-*+]\s+\[[ xX]\]\s+/),
          },
        ],
      },
      {
        id: 'cm_editor_insert_sub',
        label: t('editorContextMenu.insert'),
        subitems: [
          {
            id: 'cm_ins_link',
            label: t('editorContextMenu.linkEllipsis'),
            accelerator: isMac ? 'Cmd+K' : 'Ctrl+K',
            onSelect: () => linkCommand.apply(view),
          },
          options.allowReferenceInsert
            ? {
                id: 'cm_ins_ref',
                label: t('editorContextMenu.reference'),
                onSelect: () => insertReferenceSyntax(view),
              }
            : null,
          { divider: true },
          {
            id: 'cm_ins_table',
            label: t('editorContextMenu.table'),
            onSelect: () =>
              insertMarkdownBlock(
                view,
                '| Column 1 | Column 2 |\n| :--- | :--- |\n|  |  |',
                2,
              ),
          },
          {
            id: 'cm_ins_math',
            label: t('editorContextMenu.mathBlock'),
            onSelect: () => insertMarkdownBlock(view, '$$\n\n$$', 3),
          },
          {
            id: 'cm_ins_mermaid',
            label: t('editorContextMenu.mermaidDiagram'),
            onSelect: () =>
              insertMarkdownBlock(view, '```mermaid\ngraph LR\n  A --> B\n```', 11),
          },
          {
            id: 'cm_ins_codeblock',
            label: t('editorContextMenu.codeBlock'),
            onSelect: () => insertMarkdownBlock(view, '```\n\n```', 4),
          },
        ],
      },
    );
  }

  await showNativeContextMenu(entries, { x: clientX, y: clientY });
}

/**
 * Legacy component wrapper retained for callers passing explicit callbacks.
 */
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
    const pos = position;
    const snapshot = latestRef.current;
    snapshot.onClose();

    const open = async () => {
      const {
        hasSelection: sel,
        onCopy: copy,
        onCut: cut,
        onPaste: paste,
        onAddNote: addNote,
        onInsertLink: insertLink,
        onDelete: del,
        spellWord: word,
        onReplaceWord: replaceWord,
      } = snapshot;

      const entries: NativeContextMenuEntry[] = [];

      if (word && replaceWord) {
        const spell = await checkWordFast(word);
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
              label: t('editorContextMenu.noSpellingSuggestions'),
              enabled: false,
            });
          }
          entries.push({
            id: 'cm_spell_learn',
            label: t('editorContextMenu.learnWord', { word }),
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
          label: t('common.cut'),
          accelerator: isMac ? 'Cmd+X' : 'Ctrl+X',
          enabled: sel,
          onSelect: () => cut(),
        },
        {
          id: 'cm_editor_copy',
          label: t('common.copy'),
          accelerator: isMac ? 'Cmd+C' : 'Ctrl+C',
          enabled: sel,
          onSelect: () => copy(),
        },
        {
          id: 'cm_editor_paste',
          label: t('common.paste'),
          accelerator: isMac ? 'Cmd+V' : 'Ctrl+V',
          enabled: true,
          onSelect: () => paste(),
        },
        { divider: true },
      );

      if (addNote) {
        entries.push({
          id: 'cm_editor_add_note',
          label: t('editorContextMenu.addNoteMenu'),
          enabled: sel,
          onSelect: async () => {
            const { showPromptDialog } = await import('../lib/tauriDialog');
            const note = await showPromptDialog(t('editorContextMenu.addNoteTitle'), t('editorContextMenu.addNotePrompt'));
            if (note?.trim()) {
              addNote(note.trim());
            }
          },
        });
      }

      entries.push(
        {
          id: 'cm_editor_insert_link',
          label: t('editorContextMenu.insertLinkMenu'),
          accelerator: isMac ? 'Cmd+K' : 'Ctrl+K',
          onSelect: () => insertLink(),
        },
        { divider: true },
        {
          id: 'cm_editor_delete',
          label: t('common.delete'),
          enabled: sel,
          danger: true,
          onSelect: () => del(),
        },
      );

      await showNativeContextMenu(entries, pos);
    };

    void open();
  }, [position]);

  return null;
}
