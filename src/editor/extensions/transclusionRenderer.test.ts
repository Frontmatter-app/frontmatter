import { afterEach, describe, expect, it, vi } from 'vitest';

// The renderer resolves markers over IPC. These suites are about what it draws,
// so the bridge returns nothing and the decorations are driven by effects.
vi.mock('../../filesystem/tauriCommands', () => ({
  invoke: vi.fn(async () => null),
}));

// The execution-output plugin subscribes to the Tauri event bridge, which does
// not exist in jsdom.
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async () => () => {}),
}));

import * as Y from 'yjs';
import { EditorView } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { referencesExtension } from './referencesExtension';
import { setTransclusionObjectEffect } from './transclusionRenderer';
import { referenceContextField, setBlockExecutingEffect } from './referenceContext';
import type { ResolvedObject } from './transclusionTypes';

const views: EditorView[] = [];

afterEach(() => {
  while (views.length) views.pop()!.destroy();
  vi.clearAllMocks();
});

function mount(doc: string, ydoc: Y.Doc | null = null) {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({
    state: EditorState.create({
      doc,
      // `picker: false` keeps the tooltip machinery out of the way; these
      // suites are about rendering, which Revise gets too.
      extensions: [referencesExtension({ docPath: 'notes/a.md', ydoc, picker: false })],
    }),
    parent,
  });
  views.push(view);
  return view;
}

function resolved(over: Partial<ResolvedObject> = {}): ResolvedObject {
  return {
    uuid: 'demo',
    object_type: 'CodeBlock',
    name: 'Load CSV',
    content: 'x = 1',
    source_path: 'notes/b.md',
    start_line: 3,
    content_hash: 'hash-1',
    transclusion_hash: 'hash-1',
    ...over,
  };
}

function block(id: string, body = 'x = 1', type: 'ref' | 'exec' = 'ref') {
  return `<!-- ${type}: ${id} -->\n${body}\n<!-- /${type} -->`;
}

function statusBars(view: EditorView): HTMLElement[] {
  return Array.from(view.dom.querySelectorAll('.cm-transclusion-status-bar'));
}

function resolve(view: EditorView, id: string, object: ResolvedObject) {
  view.dispatch({ effects: setTransclusionObjectEffect.of({ id, object }) });
}

describe('transclusion decorations', () => {
  it('renders nothing for a document with no markers', () => {
    expect(statusBars(mount('just prose'))).toHaveLength(0);
  });

  it('reports a resolved reference whose hash matches as synced', () => {
    const view = mount(block('demo'));
    resolve(view, 'demo', resolved());

    const [bar] = statusBars(view);
    expect(bar.textContent).toContain('Load CSV');
    expect(bar.textContent).toContain('Synced');
  });

  it('reports a reference whose source has moved on as out of sync', () => {
    const view = mount(block('demo'));
    resolve(view, 'demo', resolved({ content_hash: 'hash-2', transclusion_hash: 'hash-1' }));

    expect(statusBars(view)[0].textContent).toContain('Reference modified');
  });

  it('reports an unresolvable marker as missing once the lookup comes back empty', async () => {
    const view = mount(block('gone'));

    // Nothing is claimed while the lookup is still outstanding.
    expect(statusBars(view)).toHaveLength(0);

    await vi.waitFor(() => {
      expect(statusBars(view)[0]?.textContent).toContain('not found');
    });
  });

  it('says nothing about a reference it has not finished resolving', () => {
    const view = mount(block('demo'));

    expect(statusBars(view)).toHaveLength(0);
  });

  it('names the missing close for an unterminated marker', () => {
    // Previously this rendered nothing at all, which read as the reference
    // having disappeared rather than being malformed.
    const view = mount('<!-- ref: orphan -->\nbody, never closed');

    expect(statusBars(view)[0].textContent).toContain('Missing closing');
  });

  it('decorates each of several references independently', () => {
    const view = mount(`${block('one')}\n\n${block('two')}`);
    resolve(view, 'one', resolved({ name: 'First' }));
    resolve(view, 'two', resolved({ name: 'Second', content_hash: 'other' }));

    const bars = statusBars(view);
    expect(bars).toHaveLength(2);
    expect(bars[0].textContent).toContain('First');
    expect(bars[0].textContent).toContain('Synced');
    expect(bars[1].textContent).toContain('Second');
    expect(bars[1].textContent).toContain('Reference modified');
  });

  it('escapes markup in a block name rather than rendering it', () => {
    // Names come from document text, so a collaborator controls this string.
    const view = mount(block('demo'));
    resolve(view, 'demo', resolved({ name: '<img src=x onerror=alert(1)>' }));

    const bar = statusBars(view)[0];
    expect(bar.querySelector('img')).toBeNull();
    expect(bar.textContent).toContain('<img src=x onerror=alert(1)>');
  });
});

describe('shared sync state', () => {
  it('prefers a hash agreed in the shared document over the local one', () => {
    const ydoc = new Y.Doc();
    // A peer has already synced this reference to the source's current hash.
    ydoc.getMap('transclusion_hashes').set('demo', 'hash-2');

    const view = mount(block('demo'), ydoc);
    resolve(view, 'demo', resolved({ content_hash: 'hash-2', transclusion_hash: 'stale-local' }));

    expect(statusBars(view)[0].textContent).toContain('Synced');
  });

  it('falls back to the local hash when the document is not shared', () => {
    const view = mount(block('demo'), null);
    resolve(view, 'demo', resolved({ content_hash: 'hash-1', transclusion_hash: 'hash-1' }));

    expect(statusBars(view)[0].textContent).toContain('Synced');
  });
});

describe('execution state', () => {
  it('shows a spinner while a block runs and clears it when the run ends', () => {
    const view = mount(block('demo', 'out', 'exec'));
    resolve(view, 'demo', resolved({ content_hash: 'hash-1', transclusion_hash: 'hash-1' }));

    expect(statusBars(view)[0].querySelector('.exec-spinner')).toBeNull();

    view.dispatch({ effects: setBlockExecutingEffect.of({ uuid: 'demo', running: true }) });
    expect(statusBars(view)[0].querySelector('.exec-spinner')).not.toBeNull();

    // The widget's `eq` ignored execution state, so this redraw never happened
    // and a finished run kept spinning until the next keystroke.
    view.dispatch({ effects: setBlockExecutingEffect.of({ uuid: 'demo', running: false }) });
    expect(statusBars(view)[0].querySelector('.exec-spinner')).toBeNull();
  });

  it('shows output as it streams in while the block is running', () => {
    const view = mount(block('demo', 'out', 'exec'));
    resolve(view, 'demo', resolved({ content_hash: 'hash-1', transclusion_hash: 'hash-1' }));
    const { liveOutput } = view.state.field(referenceContextField);

    view.dispatch({ effects: setBlockExecutingEffect.of({ uuid: 'demo', running: true }) });

    const live = () => view.dom.querySelector('.cm-transclusion-live-output');
    expect(live()).not.toBeNull();

    // Arrives without any transaction — a chunk must not rebuild the document.
    liveOutput.append('demo', 'step one\n');
    expect(live()!.textContent).toBe('step one\n');

    liveOutput.append('demo', 'step two\n');
    expect(live()!.textContent).toBe('step one\nstep two\n');
  });

  it('shows no output area for a block that is not running', () => {
    const view = mount(block('demo', 'out', 'exec'));
    resolve(view, 'demo', resolved());

    expect(view.dom.querySelector('.cm-transclusion-live-output')).toBeNull();
  });

  it('stops following a block once its run ends', () => {
    const view = mount(block('demo', 'out', 'exec'));
    resolve(view, 'demo', resolved());
    const { liveOutput } = view.state.field(referenceContextField);

    view.dispatch({ effects: setBlockExecutingEffect.of({ uuid: 'demo', running: true }) });
    liveOutput.append('demo', 'while running');
    view.dispatch({ effects: setBlockExecutingEffect.of({ uuid: 'demo', running: false }) });

    // The area is gone, and a late chunk has nowhere to land.
    expect(view.dom.querySelector('.cm-transclusion-live-output')).toBeNull();
    expect(() => liveOutput.append('demo', 'late')).not.toThrow();
  });

  it('shows each running block only its own output', () => {
    const view = mount(`${block('one', 'a', 'exec')}\n\n${block('two', 'b', 'exec')}`);
    resolve(view, 'one', resolved({ name: 'One' }));
    resolve(view, 'two', resolved({ name: 'Two' }));
    const { liveOutput } = view.state.field(referenceContextField);

    view.dispatch({ effects: setBlockExecutingEffect.of({ uuid: 'one', running: true }) });
    view.dispatch({ effects: setBlockExecutingEffect.of({ uuid: 'two', running: true }) });

    liveOutput.append('one', 'from one');
    liveOutput.append('two', 'from two');

    const areas = Array.from(view.dom.querySelectorAll('.cm-transclusion-live-output'));
    expect(areas.map((a) => a.textContent)).toEqual(['from one', 'from two']);
  });

  it('spins only the block that is running', () => {
    const view = mount(`${block('one', 'a', 'exec')}\n\n${block('two', 'b', 'exec')}`);
    resolve(view, 'one', resolved({ name: 'One' }));
    resolve(view, 'two', resolved({ name: 'Two' }));

    view.dispatch({ effects: setBlockExecutingEffect.of({ uuid: 'one', running: true }) });

    const bars = statusBars(view);
    expect(bars[0].querySelector('.exec-spinner')).not.toBeNull();
    expect(bars[1].querySelector('.exec-spinner')).toBeNull();
  });
});
