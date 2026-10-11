import { afterEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('../../filesystem/tauriCommands', () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

import { EditorView } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { referencesExtension } from './referencesExtension';
import { referenceContextField } from './referenceContext';
import { applyScope, optionLabel } from './referencePickerTooltip';
import { referencePickerField } from './referencePickerCore';

const views: EditorView[] = [];
afterEach(() => {
  while (views.length) views.pop()!.destroy();
  invoke.mockReset();
});

function mount(docPath = 'notes/today.md') {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({
    state: EditorState.create({ extensions: [referencesExtension({ docPath })] }),
    parent,
  });
  views.push(view);
  return view;
}

/** Types `@` followed by a query, the way the picker is opened. */
function openPicker(view: EditorView, query = 'load') {
  view.dispatch({ changes: { from: 0, insert: `@${query}` }, selection: { anchor: query.length + 1 } });
}

describe('picker scope', () => {
  it('searches the whole workspace by default', async () => {
    // Defaulting to the open file showed nothing in a document that declares no
    // references of its own, which read as the feature being broken.
    const view = mount();
    expect(view.state.field(referenceContextField).scope).toBe('workspace');

    invoke.mockResolvedValue([]);
    openPicker(view);

    await vi.waitFor(() => {
      expect(invoke).toHaveBeenCalledWith('search_objects', expect.objectContaining({ scope: 'workspace' }));
    });
  });

  it('re-asks the backend when the scope changes', async () => {
    // Scope used to be re-applied on the client by comparing document paths,
    // which disagreed with how they are stored.
    const view = mount();
    invoke.mockResolvedValue([]);
    openPicker(view);
    await vi.waitFor(() => expect(invoke).toHaveBeenCalled());
    invoke.mockClear();

    applyScope(view, 'file');

    await vi.waitFor(() => {
      expect(invoke).toHaveBeenCalledWith(
        'search_objects',
        expect.objectContaining({ scope: 'file', docPath: 'notes/today.md' }),
      );
    });
  });

  it('sends the document path so the backend can scope by it', async () => {
    const view = mount('folder/deep/note.md');
    invoke.mockResolvedValue([]);
    openPicker(view);

    await vi.waitFor(() => {
      expect(invoke).toHaveBeenCalledWith(
        'search_objects',
        expect.objectContaining({ docPath: 'folder/deep/note.md' }),
      );
    });
  });

  it('does not re-query when the scope is set to what it already is', async () => {
    const view = mount();
    invoke.mockResolvedValue([]);
    openPicker(view);
    await vi.waitFor(() => expect(invoke).toHaveBeenCalled());
    invoke.mockClear();

    applyScope(view, 'workspace');

    await new Promise((r) => setTimeout(r, 200));
    expect(invoke).not.toHaveBeenCalled();
  });

  it('offers one row per block rather than one per action', async () => {
    // Insert and run-and-insert used to be separate entries, so a workspace of
    // 26 code blocks produced 52 rows.
    const view = mount();
    invoke.mockResolvedValue([
      { uuid: 'u1', name: 'n', object_type: 'Table', document_path: 'a.md', start_line: 1, ref_id: 'one' },
      { uuid: 'u2', name: 'n', object_type: 'Diagram', document_path: 'a.md', start_line: 5, ref_id: 'two' },
    ]);
    openPicker(view);

    await vi.waitFor(() => {
      const { items } = view.state.field(referencePickerField);
      expect(items).toHaveLength(2);
      expect(items.map((r) => r.ref_id)).toEqual(['one', 'two']);
    });
  });

  it('excludes CodeBlock and Output objects from reference search results', async () => {
    const view = mount();
    invoke.mockResolvedValue([
      { uuid: 'u1', name: 'n', object_type: 'Table', document_path: 'a.md', start_line: 1, ref_id: 'one' },
      { uuid: 'u2', name: 'n', object_type: 'CodeBlock', document_path: 'a.md', start_line: 5, ref_id: 'code-block' },
    ]);
    openPicker(view);

    await vi.waitFor(() => {
      const { items } = view.state.field(referencePickerField);
      expect(items).toHaveLength(1);
      expect(items[0].ref_id).toBe('one');
    });
  });

  it('labels a result by the ref the author wrote, not its generated name', () => {
    // The indexer names unnamed blocks "Code Block afc9ce19", which identifies
    // nothing to the person choosing between them.
    expect(optionLabel({ ref_id: 'load-csv', name: 'Code Block afc9ce19' })).toBe('load-csv');
  });

  it('falls back to the block name when there is no ref to show', () => {
    expect(optionLabel({ name: 'Sales Table' })).toBe('Sales Table');
    expect(optionLabel({ ref_id: '   ', name: 'Sales Table' })).toBe('Sales Table');
  });
});
