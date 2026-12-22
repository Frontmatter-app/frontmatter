import { describe, expect, it } from 'vitest';
import { ChangeSet, EditorState, Transaction } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import * as Y from 'yjs';
import {
  decodeSpans,
  encodeSpans,
  extractRelativeSpans,
  mapSpansThroughChanges,
  normalizeSpans,
} from './provenanceCore';
import {
  clearProvenance,
  pasteProvenanceAnnotation,
  PROVENANCE_CLIPBOARD_MIME,
  provenanceExtension,
  setProvenanceVisibleEffect,
} from './provenanceExtension';

function mountEditor(ytext?: Y.Text, initialDoc = '') {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({
    state: EditorState.create({
      doc: ytext ? ytext.toString() : initialDoc,
      extensions: [provenanceExtension(ytext)],
    }),
    parent,
  });
  return {
    view,
    cleanup: () => {
      view.destroy();
      parent.remove();
    },
  };
}

function provenanceTexts(view: EditorView): string[] {
  const els = view.contentDOM.querySelectorAll('.cm-provenance-external');
  return Array.from(els).map((el) => el.textContent ?? '');
}

function pasteExternal(view: EditorView, text: string, from = view.state.selection.main.from, to = view.state.selection.main.to) {
  view.dispatch({
    changes: { from, to, insert: text },
    selection: { anchor: from + text.length },
    annotations: [
      Transaction.userEvent.of('input.paste'),
      pasteProvenanceAnnotation.of({ kind: 'external' }),
    ],
  });
}

describe('provenanceCore', () => {
  it('normalizes overlapping, adjacent, empty, and out-of-bounds spans', () => {
    expect(
      normalizeSpans(
        [
          { from: 5, to: 10 },
          { from: 2, to: 6 },
          { from: 10, to: 12 },
          { from: 8, to: 8 },
          { from: -3, to: 1 },
          { from: 15, to: 20 },
        ],
        14,
      ),
    ).toEqual([
      { from: 0, to: 1 },
      { from: 2, to: 12 },
    ]);
  });

  it('maps "i love writing" edited to "i hate writing too"', () => {
    let spans = [{ from: 0, to: 'i love writing'.length }];

    // Replace "love" [2, 6) with "hate" [2, 6)
    const replaceLove = ChangeSet.of(
      [{ from: 2, to: 6, insert: 'hate' }],
      'i love writing'.length,
    );
    spans = mapSpansThroughChanges(spans, replaceLove);
    expect(spans).toEqual([
      { from: 0, to: 2 },
      { from: 6, to: 14 },
    ]);

    // Insert " too" at end [14, 14)
    const appendToo = ChangeSet.of(
      [{ from: 14, to: 14, insert: ' too' }],
      'i hate writing'.length,
    );
    spans = mapSpansThroughChanges(spans, appendToo);
    expect(spans).toEqual([
      { from: 0, to: 2 },
      { from: 6, to: 14 },
    ]);
  });

  it('shifts spans right when typing before pasted text', () => {
    const changes = ChangeSet.of([{ from: 0, to: 0, insert: 'really ' }], 14);
    expect(mapSpansThroughChanges([{ from: 0, to: 14 }], changes)).toEqual([
      { from: 7, to: 21 },
    ]);
  });

  it('merges adjacent pasted halves when deleted middle text joins them', () => {
    const changes = ChangeSet.of([{ from: 2, to: 7, insert: '' }], 14);
    expect(mapSpansThroughChanges([{ from: 0, to: 14 }], changes)).toEqual([
      { from: 0, to: 9 },
    ]);
  });

  it('handles multiple simultaneous edits in a single transaction', () => {
    const doc = 'i love writing';
    const changes = ChangeSet.of(
      [
        { from: 2, to: 6, insert: 'hate' },
        { from: 14, to: 14, insert: ' too' },
      ],
      doc.length,
    );
    expect(mapSpansThroughChanges([{ from: 0, to: doc.length }], changes)).toEqual([
      { from: 0, to: 2 },
      { from: 6, to: 14 },
    ]);
  });

  it('encodes and decodes spans compactly and rejects bad payloads', () => {
    const spans = [
      { from: 0, to: 2 },
      { from: 6, to: 14 },
    ];
    expect(decodeSpans(encodeSpans(spans))).toEqual(spans);
    expect(decodeSpans('')).toEqual([]);
    expect(decodeSpans('not-json')).toEqual([]);
    expect(decodeSpans('{"a":1}')).toEqual([]);
  });

  it('extracts relative spans for internal copies', () => {
    const spans = [
      { from: 0, to: 2 },
      { from: 6, to: 14 },
    ];
    expect(extractRelativeSpans(spans, 1, 10)).toEqual([
      { from: 0, to: 1 },
      { from: 5, to: 9 },
    ]);
  });
});

describe('provenanceExtension', () => {
  it('highlights externally pasted text and returns edited words to default color', () => {
    const { view, cleanup } = mountEditor();
    try {
      // Paste "i love writing" externally
      pasteExternal(view, 'i love writing');
      expect(provenanceTexts(view)).toEqual(['i love writing']);

      // Replace "love" with "hate"
      view.dispatch({
        changes: { from: 2, to: 6, insert: 'hate' },
        annotations: Transaction.userEvent.of('input.type'),
      });
      // Append " too"
      view.dispatch({
        changes: { from: 14, to: 14, insert: ' too' },
        annotations: Transaction.userEvent.of('input.type'),
      });

      expect(view.state.doc.toString()).toBe('i hate writing too');
      // Only "i " and " writing" remain highlighted; "hate" and " too" are default text color.
      expect(provenanceTexts(view)).toEqual(['i ', ' writing']);
    } finally {
      cleanup();
    }
  });

  it('does not highlight normal typed text', () => {
    const { view, cleanup } = mountEditor();
    try {
      view.dispatch({
        changes: { from: 0, to: 0, insert: 'my own words' },
        annotations: Transaction.userEvent.of('input.type'),
      });
      expect(provenanceTexts(view)).toEqual([]);
    } finally {
      cleanup();
    }
  });

  it('preserves per-character provenance on internal clipboard copy/paste', () => {
    const { view, cleanup } = mountEditor();
    try {
      // Create "i hate writing" where "i " and " writing" are external, "hate" is typed
      pasteExternal(view, 'i love writing');
      view.dispatch({
        changes: { from: 2, to: 6, insert: 'hate' },
        annotations: Transaction.userEvent.of('input.type'),
      });

      // Select all and copy via DOM event
      view.dispatch({ selection: { anchor: 0, head: 14 } });
      const store = new Map<string, string>();
      const copyEvent = new Event('copy', { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(copyEvent, 'clipboardData', {
        value: {
          setData: (type: string, val: string) => store.set(type, val),
          getData: (type: string) => store.get(type) ?? '',
        },
      });
      view.contentDOM.dispatchEvent(copyEvent);
      expect(store.has(PROVENANCE_CLIPBOARD_MIME)).toBe(true);

      // Paste at end of document
      view.dispatch({
        changes: { from: 14, to: 14, insert: ' | ' },
        selection: { anchor: 17 },
      });
      const pasteEvent = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(pasteEvent, 'clipboardData', {
        value: {
          getData: (type: string) =>
            type === 'text/plain' ? 'i hate writing' : (store.get(type) ?? ''),
        },
      });
      view.contentDOM.dispatchEvent(pasteEvent);

      expect(view.state.doc.toString()).toBe('i hate writing | i hate writing');
      expect(provenanceTexts(view)).toEqual(['i ', ' writing', 'i ', ' writing']);
    } finally {
      cleanup();
    }
  });

  it('persists and restores provenance spans through Y.Doc', () => {
    const doc1 = new Y.Doc();
    const ytext1 = doc1.getText('markdown');
    const first = mountEditor(ytext1);
    try {
      ytext1.insert(0, 'i love writing');
      first.view.dispatch({
        changes: { from: 0, to: 0, insert: 'i love writing' },
        annotations: [
          Transaction.userEvent.of('input.paste'),
          pasteProvenanceAnnotation.of({ kind: 'external' }),
        ],
      });
      first.view.dispatch({
        changes: { from: 2, to: 6, insert: 'hate' },
      });
      expect(provenanceTexts(first.view)).toEqual(['i ', ' writing']);
    } finally {
      first.cleanup();
    }

    // Sync doc1 -> doc2 (simulating save & reopen from SQLite)
    const doc2 = new Y.Doc();
    Y.applyUpdate(doc2, Y.encodeStateAsUpdate(doc1));
    const ytext2 = doc2.getText('markdown');
    // Match the edited text in ytext2 (normally kept in sync by yCollab)
    ytext2.delete(0, ytext2.length);
    ytext2.insert(0, 'i hate writing');

    const second = mountEditor(ytext2);
    try {
      expect(provenanceTexts(second.view)).toEqual(['i ', ' writing']);
    } finally {
      second.cleanup();
    }
  });

  it('hides and restores highlights via setProvenanceVisibleEffect without losing spans', () => {
    const { view, cleanup } = mountEditor();
    try {
      pasteExternal(view, 'pasted text');
      expect(provenanceTexts(view)).toEqual(['pasted text']);

      view.dispatch({ effects: setProvenanceVisibleEffect.of(false) });
      expect(provenanceTexts(view)).toEqual([]);

      view.dispatch({ effects: setProvenanceVisibleEffect.of(true) });
      expect(provenanceTexts(view)).toEqual(['pasted text']);

      clearProvenance(view);
      expect(provenanceTexts(view)).toEqual([]);
    } finally {
      cleanup();
    }
  });
});
