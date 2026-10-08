import { StateField, StateEffect } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import type { ReferencePickerState } from './referencePickerTypes';

export const setReferencePickerStateEffect = StateEffect.define<Partial<ReferencePickerState>>();

const CLOSED: ReferencePickerState = {
  active: false,
  loading: false,
  query: '',
  from: 0,
  to: 0,
  items: [],
  selectedIndex: 0,
  error: null,
};

/** Longest `@query` worth searching for before assuming it is ordinary prose. */
const MAX_QUERY_LENGTH = 50;

export const referencePickerField = StateField.define<ReferencePickerState>({
  create() {
    return CLOSED;
  },

  update(state, tr) {
    let next = state;

    for (const effect of tr.effects) {
      if (effect.is(setReferencePickerStateEffect)) {
        next = { ...next, ...effect.value };
      }
    }

    if (!tr.docChanged && tr.selection === undefined) return next;

    const close = () => ({ ...next, active: false, loading: false, query: '', items: [], error: null });

    const sel = tr.state.selection.main;
    if (!sel.empty) return close();

    const line = tr.state.doc.lineAt(sel.head);
    const cursorCol = sel.head - line.from;
    const atIndex = line.text.lastIndexOf('@', cursorCol - 1);

    if (atIndex < 0) return close();

    const query = line.text.slice(atIndex + 1, cursorCol);
    if (query.includes(' ') || query.length > MAX_QUERY_LENGTH) return close();

    const from = line.from + atIndex;
    const to = sel.head;

    const queryChanged = !next.active || next.from !== from || next.query !== query;
    if (queryChanged) {
      return { ...next, active: true, loading: true, query, from, to, items: [], selectedIndex: 0, error: null };
    }

    return { ...next, to };
  },
});

export function dismissPicker(view: EditorView) {
  view.dispatch({
    effects: setReferencePickerStateEffect.of({
      active: false,
      loading: false,
      query: '',
      items: [],
      error: null,
    }),
  });
}
