import { afterEach, describe, expect, it, vi } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { Table } from '@lezer/markdown';
import {
  blockDecorationsField,
  docMetaField,
  inlineMarkPlugin,
  inlinePreviewPlugin,
} from '../inlinePreview';
import { DEFAULT_LIVE_PREVIEW, useSettingsStore } from '../../../settings/settingsStore';

const views: EditorView[] = [];

afterEach(() => {
  document.querySelectorAll('.fm-image-lightbox-overlay').forEach((el) => el.remove());
  while (views.length) {
    const v = views.pop()!;
    v.dom.parentElement?.remove();
    v.destroy();
  }
});

function configureAllPreview(overrides?: Partial<typeof DEFAULT_LIVE_PREVIEW['hideSyntax']>) {
  useSettingsStore.getState().updateSettings({
    livePreview: {
      ...DEFAULT_LIVE_PREVIEW,
      tables: true,
      math: true,
      diagrams: true,
      images: true,
      checkboxes: true,
      links: true,
      headings: true,
      bold: true,
      italic: true,
      strikethrough: true,
      inlineCode: true,
      blockquotes: true,
      blockTags: true,
      hideSyntax: {
        headings: true,
        bold: true,
        italic: true,
        strikethrough: true,
        inlineCode: true,
        links: true,
        images: true,
        checkboxes: true,
        math: true,
        blockquotes: true,
        blockTags: true,
        ...overrides,
      },
    },
  });
}

function mountEditor(doc: string, initialPos = 0, readOnly = false) {
  configureAllPreview();
  const parent = document.createElement('div');
  parent.setAttribute('data-stage', 'write');
  document.body.appendChild(parent);

  const view = new EditorView({
    state: EditorState.create({
      doc,
      selection: { anchor: initialPos },
      extensions: [
        EditorState.allowMultipleSelections.of(true),
        markdown({ base: markdownLanguage, extensions: [Table] }),
        inlinePreviewPlugin,
        ...(readOnly ? [EditorState.readOnly.of(true)] : []),
      ],
    }),
    parent,
  });
  views.push(view);
  return view;
}

describe('Table live preview & cursor landing', () => {
  it('lands cursor in the clicked header or body cell rather than table.from', () => {
    const doc = [
      'Intro paragraph.',
      '',
      '| Name | Role | Status |',
      '| --- | --- | --- |',
      '| Alice | Eng | Active |',
      '| Bob | Design | Paused |',
      '| Carol | PM | Done |',
      '',
      'Outro paragraph.',
    ].join('\n');

    // Click last body cell ("Done" on line 7, col 2)
    const view1 = mountEditor(doc, 0);
    const tds1 = view1.dom.querySelectorAll('.cm-table-preview tbody td');
    expect(tds1).toHaveLength(9);
    const lastCell = tds1[8] as HTMLElement;
    expect(lastCell.textContent).toBe('Done');

    lastCell.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));

    const pos1 = view1.state.selection.main.head;
    const line1 = view1.state.doc.lineAt(pos1);
    expect(line1.number).toBe(7);
    expect(view1.state.doc.sliceString(pos1, pos1 + 4)).toBe('Done');

    // Click middle header cell ("Role" on line 3, col 1)
    const view2 = mountEditor(doc, 0);
    const ths2 = view2.dom.querySelectorAll('.cm-table-preview thead th');
    expect(ths2).toHaveLength(3);
    ths2[1].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));

    const pos2 = view2.state.selection.main.head;
    const line2 = view2.state.doc.lineAt(pos2);
    expect(line2.number).toBe(3);
    expect(view2.state.doc.sliceString(pos2, pos2 + 4)).toBe('Role');
  });

  it('maps horizontal click coordinates inside formatted table cells to the exact markdown offset', () => {
    const doc = [
      'Intro',
      '',
      '| Feature | Notes |',
      '| --- | --- |',
      '| Editor | **Fast** and [Docs](https://example.com) ready |',
    ].join('\n');

    const view = mountEditor(doc, 0);
    const notesCell = view.dom.querySelectorAll('.cm-table-preview tbody td')[1] as HTMLElement;
    expect(notesCell.textContent).toBe('Fast and Docs ready');

    // Mock cell width = 190px (10px per rendered character for 19 chars), left = 100px.
    // Clicking at clientX = 240 -> 140px in -> renderedOffset = 14 (right at 'r' of 'ready')
    vi.spyOn(notesCell, 'getBoundingClientRect').mockReturnValue({
      left: 100,
      right: 290,
      top: 50,
      bottom: 80,
      width: 190,
      height: 30,
      x: 100,
      y: 50,
      toJSON: () => ({}),
    });

    notesCell.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: 240,
        clientY: 65,
      }),
    );

    const pos = view.state.selection.main.head;
    expect(view.state.doc.sliceString(pos, pos + 5)).toBe('ready');
  });

  it('handles empty cells and autocompleted trailing cells cleanly', () => {
    const doc = [
      'Intro',
      '',
      '| A | B | C |',
      '| --- | --- | --- |',
      '| 1 |   | 3 |',
      '| 4 |',
    ].join('\n');

    // Empty middle cell `|   |` on line 5
    const view1 = mountEditor(doc, 0);
    const tds1 = view1.dom.querySelectorAll('.cm-table-preview tbody td');
    tds1[1].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
    const posEmpty = view1.state.selection.main.head;
    expect(view1.state.doc.lineAt(posEmpty).number).toBe(5);
    expect(view1.state.doc.sliceString(posEmpty - 2, posEmpty + 2)).toBe('|   ');

    // Autocompleted cell col 2 on short row `| 4 |` (line 6) -> lands at end of line 6
    const view2 = mountEditor(doc, 0);
    const tds2 = view2.dom.querySelectorAll('.cm-table-preview tbody td');
    tds2[5].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
    expect(view2.state.selection.main.head).toBe(view2.state.doc.line(6).to);
  });

  it('preserves table DOM across keystrokes above it and still lands on shifted cell positions', () => {
    const doc = [
      'Intro',
      '',
      '| A | B |',
      '| --- | --- |',
      '| x | target |',
    ].join('\n');

    const view = mountEditor(doc, 0);
    const tableBefore = view.dom.querySelector('.cm-table-preview');
    expect(tableBefore).not.toBeNull();

    // Type 12 characters in the intro paragraph above the table
    view.dispatch({
      changes: { from: 5, to: 5, insert: ' added words' },
      selection: { anchor: 17 },
    });

    const tableAfter = view.dom.querySelector('.cm-table-preview');
    // Same DOM element reused — no flicker or teardown!
    expect(tableAfter).toBe(tableBefore);

    const targetCell = view.dom.querySelectorAll('.cm-table-preview tbody td')[1];
    targetCell.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));

    const pos = view.state.selection.main.head;
    expect(view.state.doc.sliceString(pos, pos + 6)).toBe('target');
  });

  it('keeps rendered tables intact when cursor is on the adjacent line above or below', () => {
    const doc = [
      'Line 1',
      'Line 2 right above',
      '| A | B |',
      '| --- | --- |',
      '| 1 | 2 |',
      'Line 6 right below',
    ].join('\n');

    const view = mountEditor(doc, 0);
    expect(view.state.field(blockDecorationsField).size).toBe(1);

    // Move to line 2 (immediately above table) -> table stays rendered
    view.dispatch({ selection: { anchor: view.state.doc.line(2).from } });
    expect(view.state.field(blockDecorationsField).size).toBe(1);

    // Move to line 6 (immediately below table) -> table stays rendered
    view.dispatch({ selection: { anchor: view.state.doc.line(6).from } });
    expect(view.state.field(blockDecorationsField).size).toBe(1);

    // Move into line 3 (table header) -> table reveals source
    view.dispatch({ selection: { anchor: view.state.doc.line(3).from } });
    expect(view.state.field(blockDecorationsField).size).toBe(0);
  });

  it('annotates links inside rendered tables and opens them on Cmd/Ctrl-click without collapsing', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const doc = [
      'Intro',
      '',
      '| Name | Link |',
      '| --- | --- |',
      '| Site | [Example](https://example.com) |',
    ].join('\n');

    const view = mountEditor(doc, 0);
    const link = view.dom.querySelector('.cm-table-preview a') as HTMLAnchorElement | null;
    expect(link).not.toBeNull();
    expect(link!.dataset.inlinePreviewLink).toBe('https://example.com');

    link!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, metaKey: true }));
    // Table is still rendered after Cmd-mousedown!
    expect(view.dom.querySelector('.cm-table-preview')).not.toBeNull();

    link!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, metaKey: true }));
    await vi.waitFor(() => {
      expect(openSpy).toHaveBeenCalledWith('https://example.com', '_blank', 'noopener,noreferrer');
    });
    openSpy.mockRestore();
  });
});

describe('Block math, diagrams, checkboxes, and images', () => {
  it('lands inside formula/diagram source when clicking block math or diagram previews', () => {
    const doc = [
      'Intro',
      '',
      '$$',
      'E = mc^2',
      '$$',
      '',
      '```mermaid',
      'graph TD',
      '  A --> B',
      '```',
    ].join('\n');

    const view = mountEditor(doc, 0);
    const mathBlock = view.dom.querySelector('.cm-math-preview-block') as HTMLElement;
    expect(mathBlock).not.toBeNull();
    mathBlock.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
    expect(view.state.doc.lineAt(view.state.selection.main.head).number).toBe(4);

    // Move back to line 1 so diagram is rendered and click it
    view.dispatch({ selection: { anchor: 0 } });
    const diagramBlock = view.dom.querySelector('.cm-diagram-preview') as HTMLElement;
    expect(diagramBlock).not.toBeNull();
    diagramBlock.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
    expect(view.state.doc.lineAt(view.state.selection.main.head).number).toBe(8);
  });

  it('toggles task checkboxes without jumping the cursor or unmounting the checkbox widget', () => {
    const doc = 'Heading\n\n- [ ] first task\n- [ ] second task\n';
    const view = mountEditor(doc, 0);

    const boxes1 = view.dom.querySelectorAll('.cm-task-preview-checkbox');
    expect(boxes1).toHaveLength(2);

    boxes1[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
    expect(view.state.doc.line(3).text).toBe('- [x] first task');
    expect(view.state.selection.main.head).toBe(0);
    // Both checkboxes remain rendered so user can check the next item immediately
    const boxes2 = view.dom.querySelectorAll('.cm-task-preview-checkbox');
    expect(boxes2).toHaveLength(2);

    boxes2[1].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
    expect(view.state.doc.line(4).text).toBe('- [x] second task');
  });

  it('does not mutate task checkboxes when editor is read-only', () => {
    const doc = 'Heading\n\n- [ ] locked task\n';
    const view = mountEditor(doc, 0, true);
    const box = view.dom.querySelector('.cm-task-preview-checkbox')!;
    box.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
    expect(view.state.doc.line(3).text).toBe('- [ ] locked task');
  });

  it('opens image lightbox on double-click even when click 1 revealed inline image markdown', () => {
    const doc = 'Top line\n\nSee ![diagram](https://example.com/pic.png) inline.\n';
    const view = mountEditor(doc, 0);

    const img = view.dom.querySelector('[data-inline-preview-image]') as HTMLElement;
    expect(img).not.toBeNull();

    // Click 1 reveals markdown synchronously
    img.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, detail: 1, clientX: 40, clientY: 40 }),
    );
    expect(view.state.doc.lineAt(view.state.selection.main.head).number).toBe(3);

    // Click 2 on the line opens the lightbox and restores selection off line 3
    const lineDom = view.dom.querySelectorAll('.cm-line')[2];
    lineDom.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, detail: 2, clientX: 42, clientY: 41 }),
    );

    expect(document.querySelector('.fm-image-lightbox-overlay')).not.toBeNull();
    expect(view.state.selection.main.head).toBe(0);
    expect(view.dom.querySelector('[data-inline-preview-image]')).not.toBeNull();
  });

  it('preserves inline image DOM on right-button mousedown so contextmenu can fire', () => {
    const doc = 'Top line\n\nSee ![diagram](https://example.com/pic.png) inline.\n';
    const view = mountEditor(doc, 0);
    const img = view.dom.querySelector('[data-inline-preview-image]') as HTMLElement;
    expect(img).not.toBeNull();

    img.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 2 }));
    expect(img.isConnected).toBe(true);
  });
});

describe('Inline links, math masking, multi-cursor, and pointer drag stability', () => {
  it('handles nested images and backtick brackets inside links without truncating at inner ]', () => {
    const doc = [
      'Top',
      '',
      '[![badge](https://example.com/b.svg)](https://example.com/dest)',
      '[`arr[0]`](https://example.com/arr)',
    ].join('\n');

    const view = mountEditor(doc, 0);
    const anchors = view.dom.querySelectorAll('a[data-inline-preview-link]');
    expect(anchors).toHaveLength(2);
    expect((anchors[0] as HTMLElement).dataset.inlinePreviewLink).toBe('https://example.com/dest');
    // Nested image renders inside the first link anchor!
    expect(anchors[0].querySelector('img[data-inline-preview-image]')).not.toBeNull();
    expect((anchors[1] as HTMLElement).dataset.inlinePreviewLink).toBe('https://example.com/arr');
    expect(anchors[1].textContent).toBe('arr[0]');
  });

  it('does not treat $VARIABLES inside inline code or URLs as inline math', () => {
    const doc = [
      'Top',
      '',
      'Use `$HOME` and `$PATH` so that $x + 1$ works with **bold**.',
    ].join('\n');

    const view = mountEditor(doc, 0);
    const mathSpans = view.dom.querySelectorAll('.cm-math-preview-inline');
    // Only `$x + 1$` renders as math; `$HOME` and `$PATH` stay inline code and bold still works!
    expect(mathSpans).toHaveLength(1);
    expect(mathSpans[0].textContent).toContain('x + 1');
    const plugin = view.plugin(inlineMarkPlugin)!;
    expect(plugin.decorations.size).toBeGreaterThan(3);
  });

  it('reveals hidden syntax on every cursor line under multi-cursor selections', () => {
    const doc = 'Line 1\n\nFirst **bold**\n\nSecond **bold**\n';
    const view = mountEditor(doc, 0);

    const line3 = view.state.doc.line(3);
    const line5 = view.state.doc.line(5);
    view.dispatch({
      selection: EditorSelection.create([
        EditorSelection.cursor(line3.from + 8),
        EditorSelection.cursor(line5.from + 9),
      ], 0),
    });

    const plugin = view.plugin(inlineMarkPlugin)!;
    const hiddenRanges: Array<{ from: number; to: number }> = [];
    const cursor = plugin.decorations.iter();
    while (cursor.value) {
      if (cursor.from !== cursor.to && !cursor.value.spec.attributes?.style) {
        hiddenRanges.push({ from: cursor.from, to: cursor.to });
      }
      cursor.next();
    }
    expect(hiddenRanges).toHaveLength(0);
  });

  it('skips inline decoration rebuilds and extra requestMeasure calls when moving between plain prose lines', () => {
    const doc = 'Plain 1\nPlain 2\nPlain 3\n**Formatted 4**\n';
    const view = mountEditor(doc, 0);

    let measureCalls = 0;
    const orig = view.requestMeasure.bind(view);
    view.requestMeasure = ((...args: any[]) => {
      measureCalls++;
      return orig(...args);
    }) as any;

    const plugin = view.plugin(inlineMarkPlugin)!;
    const initialDeco = plugin.decorations;

    // Move line 1 -> line 2 -> line 3 (all plain prose): CodeMirror itself calls
    // requestMeasure once per selection transaction (2 total), while
    // inlineMarkPlugin adds 0 extra calls (vs 4 total previously) and 0 rebuilds.
    view.dispatch({ selection: { anchor: view.state.doc.line(2).from } });
    expect(plugin.decorations).toBe(initialDeco);
    view.dispatch({ selection: { anchor: view.state.doc.line(3).from } });
    expect(plugin.decorations).toBe(initialDeco);
    expect(measureCalls).toBeLessThanOrEqual(2);

    // Move onto formatted line 4 -> rebuilds to reveal `**`
    view.dispatch({ selection: { anchor: view.state.doc.line(4).from + 2 } });
    expect(plugin.decorations).not.toBe(initialDeco);
  });

  it('freezes inline hidden syntax while dragging a mouse selection and reveals on mouseup', () => {
    const doc = 'Plain 1\n\nCheck [Example](https://example.com/long/path) today.\n';
    const view = mountEditor(doc, 0);
    const line3 = view.state.doc.line(3);

    // Link is rendered as `<a>` before drag starts
    expect(view.dom.querySelector('a[data-inline-preview-link]')).not.toBeNull();

    // Primary mousedown with buttons=1 (held down)
    view.contentDOM.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, button: 0, buttons: 1 }),
    );
    // Selection moves onto line 3 during drag
    view.dispatch({
      selection: { anchor: line3.from + 6, head: line3.from + 14 },
    });

    // While mouse button is still held, link URL does NOT pop open mid-drag!
    expect(view.dom.querySelector('a[data-inline-preview-link]')).not.toBeNull();

    // Releasing the mouse button flushes and reveals raw markdown on line 3
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, buttons: 0 }));
    expect(view.dom.querySelector('a[data-inline-preview-link]')).toBeNull();
  });

  it('handles fast sequential typing across a large document with zero dropped characters', () => {
    const lines: string[] = ['# Large Document', ''];
    for (let i = 0; i < 250; i++) {
      lines.push(`Paragraph ${i} with **bold**, *italic*, \`$VAR_${i}\`, and [link](https://example.com/${i}).`);
      lines.push('');
      if (i % 25 === 0) {
        lines.push('| Key | Value |', '| --- | --- |', `| k${i} | v${i} |`, '');
      }
    }
    const baseDoc = lines.join('\n');
    const insertAt = viewPosForLine(baseDoc, 10);
    const view = mountEditor(baseDoc, insertAt);
    const metaVersionBefore = view.state.field(docMetaField).structureVersion;
    const firstTableEl = view.dom.querySelector('.cm-table-preview');

    const burst = 'Typing rapidly without any frame drops or stale widget rebuilds! ';
    for (let i = 0; i < burst.length; i++) {
      const at = insertAt + i;
      view.dispatch({
        changes: { from: at, to: at, insert: burst[i] },
        selection: { anchor: at + 1 },
      });
    }

    expect(view.state.doc.sliceString(insertAt, insertAt + burst.length)).toBe(burst);
    expect(view.state.selection.main.head).toBe(insertAt + burst.length);
    // Incremental docMeta path preserved structureVersion and table DOM across all 65 keystrokes!
    expect(view.state.field(docMetaField).structureVersion).toBe(metaVersionBefore);
    expect(view.dom.querySelector('.cm-table-preview')).toBe(firstTableEl);
  });
});

function viewPosForLine(doc: string, targetLine1Indexed: number): number {
  let line = 1;
  for (let i = 0; i < doc.length; i++) {
    if (line === targetLine1Indexed) return i;
    if (doc[i] === '\n') line++;
  }
  return 0;
}
