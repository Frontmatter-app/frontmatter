import { syntaxTree } from '@codemirror/language';
import { EditorState, StateField, StateEffect } from '@codemirror/state';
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

/** Characters immediately preceding `@` that indicate an email or identifier (`user@domain.com`). */
const EMAIL_OR_IDENT_BEFORE_AT = /[\p{L}\p{N}._%+-]/u;

function isInsideInlineBackticks(lineText: string, col: number): boolean {
  let inCode = false;
  let fenceLen = 0;
  let i = 0;
  while (i < col) {
    if (lineText[i] === '\\') {
      i += 2;
      continue;
    }
    if (lineText[i] === '`') {
      let ticks = 1;
      while (i + ticks < lineText.length && lineText[i + ticks] === '`') ticks++;
      if (!inCode) {
        inCode = true;
        fenceLen = ticks;
      } else if (ticks === fenceLen) {
        inCode = false;
        fenceLen = 0;
      }
      i += ticks;
      continue;
    }
    i++;
  }
  return inCode;
}

function isInsideHtmlCommentOnLine(lineText: string, col: number): boolean {
  const lastOpen = lineText.lastIndexOf('<!--', col);
  if (lastOpen < 0) return false;
  const lastClose = lineText.lastIndexOf('-->', col);
  return lastOpen > lastClose;
}

function isInsideCodeOrCommentNode(state: EditorState, pos: number): boolean {
  let node: ReturnType<ReturnType<typeof syntaxTree>['resolveInner']> | null =
    syntaxTree(state).resolveInner(pos, -1);
  while (node) {
    if (
      node.name === 'FencedCode' ||
      node.name === 'CodeBlock' ||
      node.name === 'InlineCode' ||
      node.name === 'CommentBlock' ||
      node.name === 'Comment'
    ) {
      return true;
    }
    node = node.parent;
  }
  return false;
}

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

    // Do not trigger on email addresses (`name@domain.com`), inline code, HTML
    // comments, or fenced code blocks.
    if (atIndex > 0 && EMAIL_OR_IDENT_BEFORE_AT.test(line.text[atIndex - 1])) {
      return close();
    }
    if (
      isInsideInlineBackticks(line.text, atIndex) ||
      isInsideHtmlCommentOnLine(line.text, atIndex)
    ) {
      return close();
    }

    const from = line.from + atIndex;
    if (isInsideCodeOrCommentNode(tr.state, from)) {
      return close();
    }

    const query = line.text.slice(atIndex + 1, cursorCol);
    if (query.includes(' ') || query.length > MAX_QUERY_LENGTH) return close();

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
