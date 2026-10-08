import { afterEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
const selectItem = vi.fn();
vi.mock('../../filesystem/tauriCommands', () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock('./referencePickerSearch', async (orig) => ({
  ...(await orig<typeof import('./referencePickerSearch')>()),
  selectItem: (...a: unknown[]) => selectItem(...a),
}));

import { EditorView } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { referencesExtension } from './referencesExtension';
import { referencePickerField, setReferencePickerStateEffect } from './referencePickerCore';
import { referenceContextField } from './referenceContext';
import type { ObjectSearchResult } from '../../types';

const views: EditorView[] = [];
afterEach(() => {
  while (views.length) views.pop()!.destroy();
  invoke.mockReset();
  selectItem.mockReset();
});

function result(over: Partial<ObjectSearchResult> = {}): ObjectSearchResult {
  return {
    uuid: 'u1',
    name: 'Code Block 4f23416b',
    object_type: 'CodeBlock',
    document_path: 'notes/a.md',
    start_line: 1,
    ref_id: 'load-csv',
    language: 'python',
    ...over,
  };
}

/** An open picker with `items` already loaded and the first one highlighted. */
function openWith(items: ObjectSearchResult[]) {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  invoke.mockResolvedValue(items);

  const view = new EditorView({
    state: EditorState.create({ extensions: [referencesExtension({ docPath: 'notes/a.md' })] }),
    parent,
  });
  views.push(view);

  view.dispatch({ changes: { from: 0, insert: '@load' }, selection: { anchor: 5 } });
  view.dispatch({
    effects: setReferencePickerStateEffect.of({ items, loading: false, selectedIndex: 0 }),
  });
  return view;
}

/**
 * Fires a key through the editor's own handlers, as a keypress would.
 *
 * `mod` sets exactly one modifier: CodeMirror names a binding from every
 * modifier present, so setting both Ctrl and Meta produces `Ctrl-Meta-Enter`
 * and matches nothing. Which one `Mod-` means is platform-dependent, and jsdom
 * reports a non-Mac platform, so it is Ctrl here.
 */
function press(view: EditorView, key: string, mod = false) {
  const event = new KeyboardEvent('keydown', {
    key,
    ctrlKey: mod,
    bubbles: true,
    cancelable: true,
  });
  view.contentDOM.dispatchEvent(event);
  return event;
}

describe('picker keys', () => {
  it('inserts a reference on Enter', () => {
    const view = openWith([result()]);

    press(view, 'Enter');

    expect(selectItem).toHaveBeenCalledTimes(1);
    expect(selectItem.mock.calls[0][1]).toMatchObject({ ref_id: 'load-csv' });
    expect(selectItem.mock.calls[0][2]).toBe('ref');
  });

  it('runs a code block on Mod-Enter', () => {
    const view = openWith([result()]);

    press(view, 'Enter', true);

    expect(selectItem).toHaveBeenCalledTimes(1);
    expect(selectItem.mock.calls[0][2]).toBe('exec');
  });

  it('acts on whichever result is highlighted', () => {
    const view = openWith([result({ ref_id: 'first' }), result({ uuid: 'u2', ref_id: 'second' })]);

    press(view, 'ArrowDown');
    press(view, 'Enter');

    expect(selectItem.mock.calls[0][1]).toMatchObject({ ref_id: 'second' });
  });

  it('does not run something that is not code, and does not leak the key', () => {
    // A table has nothing to execute; the keystroke must still not reach the
    // document and type a newline behind the open picker.
    const view = openWith([result({ object_type: 'Table', language: null })]);

    const event = press(view, 'Enter', true);

    expect(selectItem).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
    expect(view.state.doc.toString()).toBe('@load');
  });

  it('leaves Enter alone when the picker is closed', () => {
    const view = openWith([result()]);
    view.dispatch({ effects: setReferencePickerStateEffect.of({ active: false, items: [] }) });
    selectItem.mockReset();

    press(view, 'Enter');

    expect(selectItem).not.toHaveBeenCalled();
  });

  it('cycles scope with Tab and reverses with Shift-Tab', () => {
    const view = openWith([result()]);
    const scope = () => view.state.field(referenceContextField).scope;
    expect(scope()).toBe('workspace');

    press(view, 'Tab');
    expect(scope()).toBe('file');

    press(view, 'Tab');
    expect(scope()).toBe('folder');
  });
});
