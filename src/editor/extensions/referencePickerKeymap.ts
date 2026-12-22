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
    key: 'Escape',
    run(view) {
      if (!view.state.field(referencePickerField).active) return false;
      dismissPicker(view);
      return true;
    },
  },
]);

export const referencePickerTheme = EditorView.theme({
  // Clear CodeMirror's default tooltip chrome so the kami paper menu surface
  // carries the border, radius, shadow and background cleanly.
  '.cm-tooltip--reference-picker, .cm-tooltip:has(.cm-reference-picker)': {
    border: 'none !important',
    boxShadow: 'none !important',
    background: 'transparent !important',
    padding: '0 !important',
    zIndex: '99999 !important',
  },

  '.cm-reference-picker': {
    minWidth: '340px',
    maxWidth: 'min(460px, calc(100vw - 24px))',
    fontFamily: 'var(--ds-font)',
    background: 'var(--ds-surface)',
    borderRadius: 'var(--ds-radius-md)',
    boxShadow: 'var(--ds-ring), var(--ds-shadow-raised)',
    padding: 'var(--ds-space-1)',
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    animation: 'ds-rise var(--ds-motion-fast) var(--ds-ease)',
    userSelect: 'none',
  },

  '.cm-reference-picker__header': {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 'var(--ds-space-2)',
    padding: 'var(--ds-space-2) var(--ds-space-2)',
    borderBottom: '1px solid var(--ds-border-soft)',
    marginBottom: '2px',
  },

  '.cm-reference-picker__title': {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    fontFamily: 'var(--ds-font)',
    fontSize: 'var(--ds-text-xs)',
    fontWeight: '500',
    color: 'var(--ds-fg-meta)',
    textTransform: 'uppercase',
    letterSpacing: 'var(--ds-tracking-eyebrow)',
  },

  '.cm-reference-picker__title svg': {
    opacity: '0.7',
    color: 'var(--ds-primary)',
  },

  '.cm-reference-picker__scopes': {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '2px',
    background: 'var(--ds-surface-sunken)',
    padding: '2px',
    borderRadius: 'var(--ds-radius-pill)',
    border: '1px solid var(--ds-border-soft)',
  },

  '.cm-reference-picker__scope-btn': {
    border: 'none',
    background: 'transparent',
    cursor: 'pointer',
    fontFamily: 'var(--ds-font)',
    fontSize: '10px',
    fontWeight: '500',
    color: 'var(--ds-fg-muted)',
    padding: '2px 8px',
    borderRadius: 'var(--ds-radius-pill)',
    lineHeight: '1.2',
    transition: 'all var(--ds-motion-fast) var(--ds-ease)',
  },

  '.cm-reference-picker__scope-btn:hover': {
    color: 'var(--ds-fg)',
  },

  '.cm-reference-picker__scope-btn--active': {
    background: 'var(--ds-surface)',
    color: 'var(--ds-primary)',
    fontWeight: '600',
    boxShadow: 'var(--ds-ring)',
  },

  '.cm-reference-picker__count': {
    fontFamily: 'var(--ds-font-mono)',
    fontSize: '10px',
    color: 'var(--ds-fg-meta)',
    background: 'var(--ds-tint)',
    padding: '1px 6px',
    borderRadius: 'var(--ds-radius-pill)',
  },

  '.cm-reference-picker__status': {
    padding: 'var(--ds-space-4) var(--ds-space-3)',
    fontFamily: 'var(--ds-font)',
    fontSize: 'var(--ds-text-sm)',
    color: 'var(--ds-fg-muted)',
    lineHeight: 'var(--ds-leading)',
    textAlign: 'center',
  },

  '.cm-reference-picker__status--error': {
    color: 'var(--ds-danger)',
  },

  '.cm-reference-picker__empty': {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 'var(--ds-space-4) var(--ds-space-3)',
    textAlign: 'center',
    gap: 'var(--ds-space-1)',
  },

  '.cm-reference-picker__empty-icon': {
    color: 'var(--ds-fg-meta)',
    opacity: '0.6',
    marginBottom: 'var(--ds-space-1)',
  },

  '.cm-reference-picker__empty-title': {
    fontFamily: 'var(--ds-font)',
    fontSize: 'var(--ds-text-sm)',
    fontWeight: '500',
    color: 'var(--ds-fg)',
  },

  '.cm-reference-picker__empty-hint': {
    fontFamily: 'var(--ds-font)',
    fontSize: 'var(--ds-text-xs)',
    color: 'var(--ds-fg-muted)',
    lineHeight: 'var(--ds-leading)',
    maxWidth: '260px',
  },

  '.cm-reference-picker__empty-hint code': {
    fontFamily: 'var(--ds-font-mono)',
    fontSize: '10px',
    padding: '1px 5px',
    borderRadius: 'var(--ds-radius-sm)',
    background: 'var(--ds-tint)',
    color: 'var(--ds-primary)',
  },

  '.cm-reference-picker__list': {
    maxHeight: 'min(280px, calc(100vh - 140px))',
    overflowY: 'auto',
    display: 'flex',
    flexDirection: 'column',
    gap: '1px',
    scrollbarWidth: 'thin',
    scrollbarColor: 'var(--ds-border) transparent',
  },

  '.cm-reference-picker__list::-webkit-scrollbar': {
    width: '4px',
  },
  '.cm-reference-picker__list::-webkit-scrollbar-track': {
    background: 'transparent',
  },
  '.cm-reference-picker__list::-webkit-scrollbar-thumb': {
    backgroundColor: 'var(--ds-border)',
    borderRadius: 'var(--ds-radius-pill)',
  },

  '.cm-reference-picker__option': {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 'var(--ds-space-3)',
    padding: 'var(--ds-space-2) var(--ds-space-3)',
    borderRadius: 'var(--ds-radius-sm)',
    cursor: 'pointer',
    textAlign: 'left',
    color: 'var(--ds-fg-secondary)',
    transition:
      'background var(--ds-motion-fast) var(--ds-ease), color var(--ds-motion-fast) var(--ds-ease)',
  },

  '.cm-reference-picker__icon-box': {
    flex: '0 0 24px',
    width: '24px',
    height: '24px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 'var(--ds-radius-sm)',
    background: 'var(--ds-tint)',
    color: 'var(--ds-primary)',
    transition: 'all var(--ds-motion-fast) var(--ds-ease)',
  },

  '.cm-reference-picker__body': {
    flex: '1 1 auto',
    minWidth: '0',
    display: 'flex',
    flexDirection: 'column',
    gap: '1px',
    overflow: 'hidden',
  },

  '.cm-reference-picker__name': {
    fontFamily: 'var(--ds-font-mono)',
    fontSize: 'var(--ds-text-sm)',
    fontWeight: '500',
    color: 'inherit',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    lineHeight: '1.3',
  },

  '.cm-reference-picker__sub': {
    fontFamily: 'var(--ds-font)',
    fontSize: 'var(--ds-text-xs)',
    color: 'var(--ds-fg-muted)',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    lineHeight: '1.2',
  },

  '.cm-reference-picker__meta': {
    flex: '0 0 auto',
    display: 'inline-flex',
    alignItems: 'center',
    gap: 'var(--ds-space-2)',
    fontFamily: 'var(--ds-font-mono)',
    fontSize: 'var(--ds-text-xs)',
    color: 'var(--ds-fg-meta)',
    letterSpacing: 'var(--ds-tracking-label)',
    transition: 'color var(--ds-motion-fast) var(--ds-ease)',
  },

  '.cm-reference-picker__badge': {
    display: 'inline-flex',
    alignItems: 'center',
    padding: '1px 6px',
    borderRadius: 'var(--ds-radius-sm)',
    background: 'var(--ds-tint)',
    color: 'var(--ds-primary)',
    fontSize: '10px',
    fontWeight: '500',
    lineHeight: '1.4',
    textTransform: 'lowercase',
    transition:
      'background var(--ds-motion-fast) var(--ds-ease), color var(--ds-motion-fast) var(--ds-ease)',
  },

  '.cm-reference-picker__file': {
    color: 'inherit',
    opacity: '0.85',
    maxWidth: '120px',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },

  // Hover states (solid ink tint)
  '.ds-menu__item:hover:not(:disabled)': {
    background: 'var(--ds-tint-strong)',
    color: 'var(--ds-primary)',
  },
  '.ds-menu__item:hover:not(:disabled) .cm-reference-picker__icon-box': {
    background: 'var(--ds-surface-warm)',
    color: 'var(--ds-primary)',
  },
  '.ds-menu__item:hover:not(:disabled) .cm-reference-picker__sub': {
    color: 'var(--ds-fg-secondary)',
  },
  '.ds-menu__item:hover:not(:disabled) .cm-reference-picker__meta': {
    color: 'var(--ds-primary)',
  },
  '.ds-menu__item:hover:not(:disabled) .cm-reference-picker__badge': {
    background: 'var(--ds-surface-warm)',
    color: 'var(--ds-primary)',
  },

  // Active / selected state (ink-blue accent fill)
  '.ds-menu__item[data-active="true"]': {
    background: 'var(--ds-primary)',
    color: 'var(--ds-primary-contrast)',
  },
  '.ds-menu__item[data-active="true"] .cm-reference-picker__icon-box': {
    background: 'color-mix(in srgb, var(--ds-primary-contrast) 20%, transparent)',
    color: 'var(--ds-primary-contrast)',
  },
  '.ds-menu__item[data-active="true"] .cm-reference-picker__sub': {
    color: 'color-mix(in srgb, var(--ds-primary-contrast) 75%, transparent)',
  },
  '.ds-menu__item[data-active="true"] .cm-reference-picker__meta': {
    color: 'var(--ds-primary-contrast)',
  },
  '.ds-menu__item[data-active="true"] .cm-reference-picker__badge': {
    background: 'color-mix(in srgb, var(--ds-primary-contrast) 20%, transparent)',
    color: 'var(--ds-primary-contrast)',
  },

  '.cm-reference-picker__footer': {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 'var(--ds-space-3)',
    padding: 'var(--ds-space-2) var(--ds-space-3) var(--ds-space-1)',
    marginTop: 'var(--ds-space-1)',
    borderTop: '1px solid var(--ds-border-soft)',
    fontSize: 'var(--ds-text-xs)',
    color: 'var(--ds-fg-meta)',
  },

  '.cm-reference-picker__hint': {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 'var(--ds-space-1)',
  },

  '.cm-reference-picker__kbd': {
    fontFamily: 'var(--ds-font-mono)',
    fontSize: '10px',
    lineHeight: '1',
    padding: '2px 4px',
    borderRadius: 'var(--ds-radius-sm)',
    background: 'var(--ds-surface-warm)',
    boxShadow: 'var(--ds-ring)',
    color: 'var(--ds-fg-secondary)',
  },

  '.cm-reference-picker__hint-label': {
    fontFamily: 'var(--ds-font)',
    fontSize: 'var(--ds-text-xs)',
    color: 'var(--ds-fg-meta)',
    letterSpacing: 'var(--ds-tracking-label)',
  },
});
