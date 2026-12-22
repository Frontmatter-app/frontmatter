import { afterEach, describe, expect, it, vi } from 'vitest';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { Table } from '@lezer/markdown';
import {
  dismissFallbackContextMenu,
  normalizeMenuEntries,
  showNativeContextMenu,
} from './nativeContextMenu';
import { openEditorContextMenu } from '../components/EditorContextMenu';
import { referencesExtension } from '../editor/extensions/referencesExtension';
import { referencePickerField } from '../editor/extensions/referencePickerCore';
import { searchReferences } from '../editor/extensions/referencePickerSearch';
import { handleTransclusionAction } from '../editor/extensions/transclusionActions';
import {
  assignBlockRefId,
  findLiveReferenceableBlockAtLine,
  sha256Hex,
} from '../editor/extensions/shared/liveReferenceScanner';
import {
  buildRefBlock,
  stripRefAttributesFromContent,
  unlinkTransclusionBlock,
} from '../editor/extensions/shared/transclusionUtils';

const views: EditorView[] = [];

afterEach(() => {
  dismissFallbackContextMenu();
  while (views.length) {
    const v = views.pop()!;
    v.dom.parentElement?.remove();
    v.destroy();
  }
});

function mountEditor(doc: string, options: { readOnly?: boolean; docPath?: string } = {}) {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({
    state: EditorState.create({
      doc,
      extensions: [
        markdown({ base: markdownLanguage, extensions: [Table] }),
        referencesExtension({ docPath: options.docPath ?? 'notes/guide.md', picker: true }),
        ...(options.readOnly ? [EditorState.readOnly.of(true)] : []),
      ],
    }),
    parent,
  });
  views.push(view);
  return view;
}

describe('Context menu normalization & Kami fallback popup', () => {
  it('collapses leading, trailing, and duplicate dividers and prunes empty submenus', () => {
    const cleaned = normalizeMenuEntries([
      { divider: true },
      null,
      { id: 'a', label: 'Cut' },
      { divider: true },
      { divider: true },
      { id: 'empty_sub', label: 'Empty', subitems: [null, { divider: true }] },
      { id: 'b', label: 'Copy' },
      { divider: true },
    ]);

    expect(cleaned).toHaveLength(3);
    expect((cleaned[0] as any).id).toBe('a');
    expect('divider' in cleaned[1]).toBe(true);
    expect((cleaned[2] as any).id).toBe('b');
  });

  it('renders an accessible .ds-menu fallback popup when native IPC is unavailable and invokes onSelect', async () => {
    let selected = false;
    await showNativeContextMenu(
      [
        { id: 'test_action', label: 'Run Action', accelerator: 'Cmd+K', onSelect: () => { selected = true; } },
        { divider: true },
        { id: 'disabled_action', label: 'Disabled', enabled: false },
      ],
      { x: 80, y: 100 },
    );

    const menu = document.querySelector('[data-context-menu="true"]') as HTMLElement | null;
    expect(menu).not.toBeNull();
    expect(menu!.classList.contains('ds-menu')).toBe(true);

    const items = menu!.querySelectorAll<HTMLButtonElement>('button.ds-menu__item');
    expect(items).toHaveLength(2);
    expect(items[1].disabled).toBe(true);

    items[0].click();
    expect(selected).toBe(true);
    expect(document.querySelector('[data-context-menu="true"]')).toBeNull();
  });

  it('opens editor context menu with link, reference, format, and insert items and respects readOnly', async () => {
    const doc = [
      'Check [Frontmatter](https://frontmatter.app) docs.',
      '',
      '| Metric | Value |',
      '| --- | --- |',
      '| Speed | Fast |',
    ].join('\n');

    const view = mountEditor(doc);
    // Select across the link on line 1 so clicking inside the selection hits the link
    view.dispatch({ selection: { anchor: 8, head: 18 } });

    const ev = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: 40,
      clientY: 20,
    });
    await openEditorContextMenu(view, ev, { allowReferenceInsert: true });

    const menu = document.querySelector('[data-context-menu="true"]')!;
    expect(menu).not.toBeNull();
    expect(menu.textContent).toContain('Open Link');
    expect(menu.textContent).toContain('Copy Link Address');
    expect(menu.textContent).toContain('Format');
    expect(menu.textContent).toContain('Insert');
    dismissFallbackContextMenu();

    // Right-click in read-only mode disables mutating actions and hides Format/Insert
    const roView = mountEditor(doc, { readOnly: true });
    await openEditorContextMenu(
      roView,
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 }),
    );
    const roMenu = document.querySelector('[data-context-menu="true"]')!;
    expect(roMenu.textContent).not.toContain('Format');
    expect(roMenu.textContent).not.toContain('Paste');
    const cutBtn = roMenu.querySelector<HTMLButtonElement>('[data-menu-item-id="cm_editor_cut"]')!;
    expect(cutBtn.disabled).toBe(true);
  });

  it('offers Reference actions when right-clicking a table or a transcluded reference', async () => {
    const doc = [
      '| Col A | Col B |',
      '| --- | --- |',
      '| 1 | 2 |',
      '',
      '<!-- ref: demo-ref -->',
      '| x | y |',
      '<!-- /ref -->',
    ].join('\n');

    const view = mountEditor(doc);
    // Place caret on table line 1
    view.dispatch({ selection: { anchor: 2 } });
    await openEditorContextMenu(
      view,
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true }),
    );
    let menu = document.querySelector('[data-context-menu="true"]')!;
    expect(menu.textContent).toContain('Assign Reference ID to Table…');
    dismissFallbackContextMenu();

    // Place caret inside transclusion on line 6
    const line6Pos = view.state.doc.line(6).from + 2;
    view.dispatch({ selection: { anchor: line6Pos } });
    await openEditorContextMenu(
      view,
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true }),
    );
    menu = document.querySelector('[data-context-menu="true"]')!;
    expect(menu.textContent).toContain('Sync Reference (demo-ref)');
    expect(menu.textContent).toContain('Go to Reference Source');
    expect(menu.textContent).toContain('Unlink Reference (Keep Content)');
  });
});

describe('References: SHA-256 parity, picker guards, live unsaved blocks, sync & source navigation', () => {
  it('computes SHA-256 digests identical to Rust sha2::Sha256', () => {
    expect(sha256Hex('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('does not trigger @ reference picker on email addresses, inline code, comments, or fenced code', () => {
    const typeAtEnd = (initial: string) => {
      let state = EditorState.create({
        doc: initial,
        extensions: [
          markdown({ base: markdownLanguage, extensions: [Table] }),
          referencePickerField,
        ],
      });
      state = state.update({
        changes: { from: initial.length, insert: '@ref' },
        selection: { anchor: initial.length + 4 },
      }).state;
      return state.field(referencePickerField).active;
    };

    expect(typeAtEnd('Email support')).toBe(false); // support@ref
    expect(typeAtEnd('Code `decorator ')).toBe(false); // inside inline backticks
    expect(typeAtEnd('<!-- comment ')).toBe(false); // inside HTML comment
    expect(typeAtEnd('```ts\nconst x = ')).toBe(false); // inside fenced code block

    // Valid triggers still activate
    expect(typeAtEnd('See ')).toBe(true);
    expect(typeAtEnd('(')).toBe(true);
    expect(typeAtEnd('')).toBe(true);
  });

  it('strips ref attributes from Mermaid fences and unquoted {ref=...} blocks when transcluding', () => {
    const mermaidCleaned = stripRefAttributesFromContent(
      '```mermaid ref="arch-flow"\ngraph LR\n  A --> B\n```',
    );
    expect(mermaidCleaned).toBe('```mermaid\ngraph LR\n  A --> B\n```');

    const unquotedCleaned = stripRefAttributesFromContent('| a | b |\n|---|---|\n| 1 | 2 |\n{ref=my-table}');
    expect(unquotedCleaned).toBe('| a | b |\n|---|---|\n| 1 | 2 |');
  });

  it('discovers unsaved live blocks immediately, detects live edits as out-of-sync, and syncs without extra blank lines', async () => {
    const doc = [
      '| Quarter | Revenue |',
      '| --- | --- |',
      '| Q1 | 100 |',
      '',
      'Summary section:',
      '',
      '<!-- ref: q1-rev -->',
      '| Quarter | Revenue |',
      '| --- | --- |',
      '| Q1 | 90 |',
      '<!-- /ref -->',
      '',
      'Footer.',
    ].join('\n');

    const view = mountEditor(doc, { docPath: 'reports/q1.md' });

    // Assign `q1-rev` to the unsaved table at line 1
    const block = findLiveReferenceableBlockAtLine(view.state.doc.toString(), 'reports/q1.md', 1);
    expect(block).not.toBeNull();
    expect(assignBlockRefId(view, block!, 'q1-rev')).toBe(true);

    // Immediately searchable in `@` picker without saving to disk!
    const found = await searchReferences('q1', 'file', 'reports/q1.md', view.state.doc.toString());
    expect(found.map((r) => r.ref_id)).toContain('q1-rev');

    const lineCountBeforeSync = view.state.doc.lines;

    // Sync twice in a row: updates 90 -> 100 and never accumulates extra blank lines!
    await handleTransclusionAction(view, 'ref', 'q1-rev');
    await handleTransclusionAction(view, 'ref', 'q1-rev');

    expect(view.state.doc.lines).toBe(lineCountBeforeSync);
    expect(view.state.doc.toString()).toContain('<!-- ref: q1-rev -->\n| Quarter | Revenue |\n| --- | --- |\n| Q1 | 100 |\n<!-- /ref -->');

    // Status bar shows Synced + a Source button that dispatches workspace-navigate-to-source
    await vi.waitFor(() => {
      const bar = view.dom.querySelector('.cm-transclusion-status-bar');
      expect(bar?.textContent).toContain('Synced');
    });

    const navEvents: Array<{ documentPath: string; startLine: number }> = [];
    const onNav = (e: Event) => navEvents.push((e as CustomEvent).detail);
    window.addEventListener('workspace-navigate-to-source', onNav);
    const sourceBtn = Array.from(view.dom.querySelectorAll('.cm-transclusion-status-bar button')).find(
      (b) => b.textContent === 'Source',
    ) as HTMLButtonElement | undefined;
    expect(sourceBtn).toBeDefined();
    sourceBtn!.click();
    window.removeEventListener('workspace-navigate-to-source', onNav);

    expect(navEvents).toEqual([{ documentPath: 'reports/q1.md', startLine: 1 }]);

    // Now edit the live source table at line 3 (100 -> 125): transclusion flips to Reference modified!
    const line3 = view.state.doc.line(3);
    view.dispatch({
      changes: { from: line3.from, to: line3.to, insert: '| Q1 | 125 |' },
    });

    await vi.waitFor(() => {
      const bar = view.dom.querySelector('.cm-transclusion-status-bar');
      expect(bar?.textContent).toContain('Reference modified');
    });

    // Unlink keeps inner table content while stripping `<!-- ref: ... -->` markers
    const markerIdx = view.state.doc.toString().indexOf('<!-- ref: q1-rev -->');
    expect(unlinkTransclusionBlock(view, markerIdx + 2)).toBe(true);
    expect(view.state.doc.toString()).not.toContain('<!-- ref: q1-rev -->');
    expect(view.state.doc.toString()).toContain('| Q1 | 100 |');
  });

  it('buildRefBlock omits outer newlines for in-place replacement', () => {
    const built = buildRefBlock({
      uuid: 'u1',
      content: '| a | b |\n{ref="tbl"}',
      object_type: { type: 'Table', ref_id: 'tbl' },
    });
    expect(built).toBe('<!-- ref: tbl -->\n| a | b |\n<!-- /ref -->');
  });

  it('inserts reference attribute syntax with a selected random ID from the Insert context menu', async () => {
    const view = mountEditor('Intro line.');
    view.dispatch({ selection: { anchor: 5 } });

    await openEditorContextMenu(
      view,
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true }),
      { allowReferenceInsert: true },
    );

    const insertBtn = document.querySelector<HTMLButtonElement>('[data-menu-item-id="cm_editor_insert_sub"]');
    expect(insertBtn).not.toBeNull();
    insertBtn!.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }));

    const refBtn = document.querySelector<HTMLButtonElement>('[data-menu-item-id="cm_ins_ref"]');
    expect(refBtn).not.toBeNull();
    expect(refBtn!.textContent).toBe('Reference');
    refBtn!.click();

    const doc = view.state.doc.toString();
    expect(doc).toMatch(/^Intro line\.\n\{ref="ref-[a-z0-9]{6}"\}$/);

    const sel = view.state.selection.main;
    const selectedId = view.state.sliceDoc(sel.from, sel.to);
    expect(selectedId).toMatch(/^ref-[a-z0-9]{6}$/);
  });
});
