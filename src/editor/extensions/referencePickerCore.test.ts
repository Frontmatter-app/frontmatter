import { describe, expect, it } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { referencePickerField, setReferencePickerStateEffect } from './referencePickerCore';

/**
 * The `@` detector is a pure `StateField`, so it can be driven with
 * transactions alone — no view, no DOM, no Tauri.
 */
function stateWith(doc: string) {
  return EditorState.create({ doc, extensions: [referencePickerField] });
}

/** Types `text` at the end of the document, one transaction. */
function type(state: EditorState, text: string) {
  const at = state.doc.length;
  return state.update({
    changes: { from: at, insert: text },
    selection: EditorSelection.cursor(at + text.length),
  }).state;
}

function picker(state: EditorState) {
  return state.field(referencePickerField);
}

describe('reference picker activation', () => {
  it('starts closed', () => {
    expect(picker(stateWith('')).active).toBe(false);
  });

  it('opens on a bare @ with an empty query', () => {
    const state = type(stateWith('write '), '@');
    const p = picker(state);

    expect(p.active).toBe(true);
    expect(p.loading).toBe(true);
    expect(p.query).toBe('');
  });

  it('tracks the query as it is typed', () => {
    const state = type(type(stateWith('write '), '@'), 'load');

    expect(picker(state).query).toBe('load');
    expect(picker(state).active).toBe(true);
  });

  it('anchors `from` at the @ and `to` at the caret', () => {
    const state = type(type(stateWith('abc '), '@'), 'xy');
    const p = picker(state);

    expect(state.doc.sliceString(p.from, p.to)).toBe('@xy');
  });

  it('closes once the query contains a space', () => {
    const state = type(type(stateWith(''), '@load'), ' csv');

    expect(picker(state).active).toBe(false);
  });

  it('closes when the query grows past the length worth searching', () => {
    const state = type(type(stateWith(''), '@'), 'x'.repeat(51));

    expect(picker(state).active).toBe(false);
  });

  it('stays open at exactly the maximum query length', () => {
    const state = type(type(stateWith(''), '@'), 'x'.repeat(50));

    expect(picker(state).active).toBe(true);
  });

  it('closes when the selection is no longer empty', () => {
    const open = type(stateWith('hello '), '@ref');
    expect(picker(open).active).toBe(true);

    const selected = open.update({ selection: EditorSelection.range(0, 5) }).state;

    expect(picker(selected).active).toBe(false);
  });

  it('closes when the caret moves off the query', () => {
    const open = type(stateWith('hello '), '@ref');
    const moved = open.update({ selection: EditorSelection.cursor(2) }).state;

    expect(picker(moved).active).toBe(false);
  });

  it('re-opens for a second @ later in the line', () => {
    const state = type(type(type(stateWith(''), '@one'), ' and '), '@two');
    const p = picker(state);

    expect(p.active).toBe(true);
    expect(p.query).toBe('two');
  });

  it('clears results and error state when the query changes', () => {
    const opened = type(stateWith(''), '@a');
    const loaded = opened.update({
      effects: setReferencePickerStateEffect.of({
        loading: false,
        error: 'boom',
        items: [{} as any],
      }),
    }).state;
    expect(picker(loaded).error).toBe('boom');

    const retyped = type(loaded, 'b');

    expect(picker(retyped).query).toBe('ab');
    expect(picker(retyped).loading).toBe(true);
    expect(picker(retyped).items).toEqual([]);
    expect(picker(retyped).error).toBeNull();
  });

  it('does not re-enter loading when only the caret moves within the query', () => {
    const opened = type(stateWith(''), '@abc');
    const settled = opened.update({
      effects: setReferencePickerStateEffect.of({ loading: false }),
    }).state;

    // Selecting the same cursor position again must not restart the search.
    const nudged = settled.update({ selection: EditorSelection.cursor(settled.doc.length) }).state;

    expect(picker(nudged).loading).toBe(false);
    expect(picker(nudged).active).toBe(true);
  });
});
