import { keymap, EditorView } from '@codemirror/view';
import { referencePickerField, setReferencePickerStateEffect, dismissPicker } from './referencePickerCore';
import { selectItem } from './referencePickerSearch';
import { referenceContextField } from './referenceContext';
import type { ObjectSearchResult } from '../../types';
import { SCOPES, applyScope } from './referencePickerTooltip';

/** The result the keys act on, or nothing when the picker has none. */
function selected(view: EditorView): ObjectSearchResult | null {
  const state = view.state.field(referencePickerField);
  if (!state.active || state.items.length === 0) return null;
  return state.items[Math.min(state.selectedIndex, state.items.length - 1)] ?? null;
}

/** Arrow keys walk results, so Tab is what is left to move between scopes. */
function cycleScope(view: EditorView, step: number): boolean {
  const { scope } = view.state.field(referenceContextField);
  const index = SCOPES.findIndex((s) => s.key === scope);
  const next = SCOPES[(index + step + SCOPES.length) % SCOPES.length];
  applyScope(view, next.key);
  return true;
}

export const referencePickerKeymap = keymap.of([
  {
    key: 'ArrowDown',
    run(view) {
      const s = view.state.field(referencePickerField);
      if (!s.active || s.items.length === 0) return false;
      view.dispatch({
        effects: setReferencePickerStateEffect.of({
          selectedIndex: (s.selectedIndex + 1) % s.items.length,
        }),
      });
      return true;
    },
  },
  {
    key: 'ArrowUp',
    run(view) {
      const s = view.state.field(referencePickerField);
      if (!s.active || s.items.length === 0) return false;
      view.dispatch({
        effects: setReferencePickerStateEffect.of({
          selectedIndex: (s.selectedIndex - 1 + s.items.length) % s.items.length,
        }),
      });
      return true;
    },
  },
  {
    key: 'Tab',
    run(view) {
      return view.state.field(referencePickerField).active ? cycleScope(view, 1) : false;
    },
  },
  {
    key: 'Shift-Tab',
    run(view) {
      return view.state.field(referencePickerField).active ? cycleScope(view, -1) : false;
    },
  },
  {
    key: 'Enter',
    run(view) {
      const highlighted = selected(view);
      if (!highlighted) return false;
      selectItem(view, highlighted, 'ref');
      return true;
    },
  },
  {
    // Running used to be a second row per block, which doubled the length of
    // the list for a choice that is better made when committing.
    key: 'Mod-Enter',
    run(view) {
      const highlighted = selected(view);
      if (!highlighted) return false;
      // Only code runs. Swallow the key regardless, so it never falls through
      // to the editor and inserts a newline behind the open picker.
      if (highlighted.object_type === 'CodeBlock') {
        selectItem(view, highlighted, 'exec');
      }
      return true;
    },
  },
  {
    key: 'Escape',
    run(view) {
      if (!view.state.field(referencePickerField).active) return false;
      dismissPicker(view);
      return true;
    },
  },
]);

export const referencePickerTheme = EditorView.theme({
  // CodeMirror's own tooltip chrome would double up on the design system's
  // menu surface, which already carries the border, radius and shadow.
  '.cm-tooltip:has(.cm-reference-picker)': {
    border: 'none !important',
    boxShadow: 'none !important',
    background: 'transparent !important',
    zIndex: '99999 !important',
  },

  '.cm-reference-picker': {
    minWidth: '290px',
    maxWidth: 'min(380px, calc(100vw - 24px))',
    fontFamily: 'var(--ds-font)',
  },

  '.cm-reference-picker__list': {
    maxHeight: 'min(280px, calc(100vh - 140px))',
    overflowY: 'auto',
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
  },

  // One line per result: the ref on the left, its language and file pushed
  // right by `ds-menu__shortcut`.
  '.cm-reference-picker__option': {
    display: 'flex',
    alignItems: 'baseline',
    gap: 'var(--ds-space-3)',
    cursor: 'pointer',
    textAlign: 'left',
  },

  '.cm-reference-picker__footer': {
    display: 'flex',
    gap: 'var(--ds-space-3)',
    padding: 'var(--ds-space-2) var(--ds-space-3) var(--ds-space-1)',
    marginTop: 'var(--ds-space-1)',
    borderTop: '1px solid var(--ds-border-soft)',
    fontSize: 'var(--ds-text-xs)',
    color: 'var(--ds-fg-meta)',
    whiteSpace: 'pre',
  },

  '.cm-reference-picker__name': {
    fontSize: 'var(--ds-text-sm)',
    fontWeight: '500',
    color: 'var(--ds-fg)',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },

  '.cm-reference-picker__meta': {
    flex: 'none',
    fontSize: 'var(--ds-text-xs)',
    color: 'var(--ds-fg-meta)',
  },
});
