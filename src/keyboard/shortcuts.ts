import { t } from '../i18n';

export const isMac = typeof navigator !== 'undefined' && /Mac|iPod|iPhone|iPad/.test(navigator.platform);
export const mod = isMac ? '⌘' : 'Ctrl';
const shift = '⇧';
const alt = isMac ? '⌥' : 'Alt';

export interface ShortcutGroup {
  title: string;
  shortcuts: { keys: string[]; description: string }[];
}

export interface KeyCombo {
  key: string;
  meta?: boolean;
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
}

export interface ShortcutDef {
  id: string;
  keys: string[];
  description: string;
  descriptionKey:
    | 'shortcuts.items.newDocument'
    | 'shortcuts.items.saveDocument'
    | 'shortcuts.items.openPreferences'
    | 'shortcuts.items.undo'
    | 'shortcuts.items.redo'
    | 'shortcuts.items.find'
    | 'shortcuts.items.bold'
    | 'shortcuts.items.italic'
    | 'shortcuts.items.code'
    | 'shortcuts.items.insertLink'
    | 'shortcuts.items.openWhiteboard'
    | 'shortcuts.items.toggleFocusMode'
    | 'shortcuts.items.switchWrite'
    | 'shortcuts.items.switchRevise'
    | 'shortcuts.items.switchDraft'
    | 'shortcuts.items.openKeyboardShortcuts'
    | 'shortcuts.items.moveSectionUp'
    | 'shortcuts.items.moveSectionDown'
    | 'shortcuts.items.nextIssue'
    | 'shortcuts.items.prevIssue';
  combo: KeyCombo;
  category: string;
  categoryKey:
    | 'shortcuts.categories.document'
    | 'shortcuts.categories.editor'
    | 'shortcuts.categories.formatting'
    | 'shortcuts.categories.workflow'
    | 'shortcuts.categories.navigation';
}

const SHORTCUTS: ShortcutDef[] = [
  { id: 'new-document', keys: [mod, 'N'], description: 'New document', descriptionKey: 'shortcuts.items.newDocument', combo: { key: 'n', meta: true }, category: 'Document', categoryKey: 'shortcuts.categories.document' },
  { id: 'save-document', keys: [mod, 'S'], description: 'Save document', descriptionKey: 'shortcuts.items.saveDocument', combo: { key: 's', meta: true }, category: 'Document', categoryKey: 'shortcuts.categories.document' },
  { id: 'open-preferences', keys: [mod, ','], description: 'Open preferences', descriptionKey: 'shortcuts.items.openPreferences', combo: { key: ',', meta: true }, category: 'Document', categoryKey: 'shortcuts.categories.document' },
  { id: 'undo', keys: [mod, 'Z'], description: 'Undo', descriptionKey: 'shortcuts.items.undo', combo: { key: 'z', meta: true }, category: 'Editor', categoryKey: 'shortcuts.categories.editor' },
  { id: 'redo', keys: [mod, shift, 'Z'], description: 'Redo', descriptionKey: 'shortcuts.items.redo', combo: { key: 'z', meta: true, shift: true }, category: 'Editor', categoryKey: 'shortcuts.categories.editor' },
  { id: 'find', keys: [mod, 'F'], description: 'Find in document', descriptionKey: 'shortcuts.items.find', combo: { key: 'f', meta: true }, category: 'Editor', categoryKey: 'shortcuts.categories.editor' },
  { id: 'bold', keys: [mod, 'B'], description: 'Bold', descriptionKey: 'shortcuts.items.bold', combo: { key: 'b', meta: true }, category: 'Formatting', categoryKey: 'shortcuts.categories.formatting' },
  { id: 'italic', keys: [mod, 'I'], description: 'Italic', descriptionKey: 'shortcuts.items.italic', combo: { key: 'i', meta: true }, category: 'Formatting', categoryKey: 'shortcuts.categories.formatting' },
  { id: 'code', keys: [mod, 'E'], description: 'Inline Code', descriptionKey: 'shortcuts.items.code', combo: { key: 'e', meta: true }, category: 'Formatting', categoryKey: 'shortcuts.categories.formatting' },
  { id: 'insert-link', keys: [mod, 'K'], description: 'Insert Link', descriptionKey: 'shortcuts.items.insertLink', combo: { key: 'k', meta: true }, category: 'Formatting', categoryKey: 'shortcuts.categories.formatting' },
  { id: 'open-whiteboard', keys: [mod, shift, 'E'], description: 'Open Whiteboard', descriptionKey: 'shortcuts.items.openWhiteboard', combo: { key: 'e', meta: true, shift: true }, category: 'Formatting', categoryKey: 'shortcuts.categories.formatting' },
  { id: 'toggle-focus-mode', keys: [mod, shift, 'F'], description: 'Toggle focus mode', descriptionKey: 'shortcuts.items.toggleFocusMode', combo: { key: 'f', meta: true, shift: true }, category: 'Workflow', categoryKey: 'shortcuts.categories.workflow' },
  { id: 'switch-write', keys: [mod, shift, '1'], description: 'Switch to Write', descriptionKey: 'shortcuts.items.switchWrite', combo: { key: '1', meta: true, shift: true }, category: 'Workflow', categoryKey: 'shortcuts.categories.workflow' },
  { id: 'switch-revise', keys: [mod, shift, '2'], description: 'Switch to Revise', descriptionKey: 'shortcuts.items.switchRevise', combo: { key: '2', meta: true, shift: true }, category: 'Workflow', categoryKey: 'shortcuts.categories.workflow' },
  { id: 'switch-draft', keys: [mod, shift, '3'], description: 'Switch to Draft', descriptionKey: 'shortcuts.items.switchDraft', combo: { key: '3', meta: true, shift: true }, category: 'Workflow', categoryKey: 'shortcuts.categories.workflow' },
  { id: 'open-keyboard-shortcuts', keys: [mod, shift, 'K'], description: 'Open keyboard shortcuts', descriptionKey: 'shortcuts.items.openKeyboardShortcuts', combo: { key: 'k', meta: true, shift: true }, category: 'Navigation', categoryKey: 'shortcuts.categories.navigation' },
  { id: 'move-section-up', keys: [alt, '↑'], description: 'Move to previous section', descriptionKey: 'shortcuts.items.moveSectionUp', combo: { key: 'ArrowUp', alt: true }, category: 'Navigation', categoryKey: 'shortcuts.categories.navigation' },
  { id: 'move-section-down', keys: [alt, '↓'], description: 'Move to next section', descriptionKey: 'shortcuts.items.moveSectionDown', combo: { key: 'ArrowDown', alt: true }, category: 'Navigation', categoryKey: 'shortcuts.categories.navigation' },
  { id: 'next-issue', keys: [alt, ']'], description: 'Next revise issue', descriptionKey: 'shortcuts.items.nextIssue', combo: { key: ']', alt: true }, category: 'Navigation', categoryKey: 'shortcuts.categories.navigation' },
  { id: 'prev-issue', keys: [alt, '['], description: 'Previous revise issue', descriptionKey: 'shortcuts.items.prevIssue', combo: { key: '[', alt: true }, category: 'Navigation', categoryKey: 'shortcuts.categories.navigation' },
];

export function getShortcutGroups(): ShortcutGroup[] {
  const map = new Map<string, { keys: string[]; description: string }[]>();
  for (const s of SHORTCUTS) {
    const title = t(s.categoryKey);
    if (!map.has(title)) map.set(title, []);
    map.get(title)!.push({ keys: s.keys, description: t(s.descriptionKey) });
  }
  return Array.from(map.entries()).map(([title, shortcuts]) => ({ title, shortcuts }));
}

export const SHORTCUTS_BY_ID = Object.fromEntries(SHORTCUTS.map(s => [s.id, s])) as Record<string, ShortcutDef>;
export const SHORTCUT_IDS = SHORTCUTS.map(s => s.id);

export function matchesCombo(e: KeyboardEvent, combo: KeyCombo): boolean {
  const key = e.key.toLowerCase();
  if (key === 'meta' || key === 'control' || key === 'shift' || key === 'alt') return false;
  const metaMatch = combo.meta ? (e.metaKey || e.ctrlKey) : (!e.metaKey && !e.ctrlKey);
  const shiftMatch = combo.shift ? e.shiftKey : !e.shiftKey;
  const altMatch = combo.alt ? e.altKey : !e.altKey;
  return key === combo.key.toLowerCase() && metaMatch && shiftMatch && altMatch;
}
