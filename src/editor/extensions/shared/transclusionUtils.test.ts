import { afterEach, describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import {
  buildCodeBlockAttrs,
  buildExecContent,
  buildRefContent,
  markerIdFor,
  replaceTransclusionBlock,
  scanMarkers,
} from './transclusionUtils';

const views: EditorView[] = [];

afterEach(() => {
  while (views.length) views.pop()!.destroy();
});

function mount(doc: string) {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({ state: EditorState.create({ doc }), parent });
  views.push(view);
  return view;
}

function block(id: string, body: string, type: 'ref' | 'exec' = 'ref') {
  return `<!-- ${type}: ${id} -->\n${body}\n<!-- /${type} -->`;
}

describe('scanMarkers', () => {
  it('finds a single reference and reports its extent', () => {
    const doc = `intro\n${block('load-csv', 'body')}\nouttro`;
    const { ranges, unclosed } = scanMarkers(doc);

    expect(unclosed).toEqual([]);
    expect(ranges).toHaveLength(1);
    expect(ranges[0]).toMatchObject({ type: 'ref', id: 'load-csv' });
    expect(doc.slice(ranges[0].startPos, ranges[0].endPos)).toBe(block('load-csv', 'body'));
  });

  it('accepts author-supplied ref ids as well as legacy hex uuids', () => {
    const legacy = 'a3f1c2d4e5b6a7c8d9e0f1a2b3c4d5e6';
    const doc = `${block('my_block.v2', 'x')}\n\n${block(legacy, 'y')}`;
    const { ranges } = scanMarkers(doc);

    expect(ranges.map((r) => r.id)).toEqual(['my_block.v2', legacy]);
  });

  it('pairs each marker with its own close, not the first one in the document', () => {
    const doc = `${block('first', 'a')}\n\n${block('second', 'b')}`;
    const { ranges } = scanMarkers(doc);

    expect(ranges.map((r) => r.id)).toEqual(['first', 'second']);
    expect(doc.slice(ranges[1].startPos, ranges[1].endPos)).toBe(block('second', 'b'));
  });

  it('does not pair a ref with an exec close', () => {
    // Interleaved types used to silently drop both ranges.
    const doc = ['<!-- ref: outer -->', '<!-- exec: inner -->', 'out', '<!-- /exec -->', '<!-- /ref -->'].join('\n');
    const { ranges, unclosed } = scanMarkers(doc);

    expect(unclosed).toEqual([]);
    // Reported in document order, so the enclosing block is decorated first.
    expect(ranges.map((r) => [r.type, r.id])).toEqual([
      ['ref', 'outer'],
      ['exec', 'inner'],
    ]);
    expect(doc.slice(ranges[0].startPos, ranges[0].endPos)).toBe(doc);
  });

  it('reports an unterminated marker instead of dropping it', () => {
    const { ranges, unclosed } = scanMarkers('<!-- ref: orphan -->\nbody with no close');

    expect(ranges).toEqual([]);
    expect(unclosed).toEqual([{ type: 'ref', id: 'orphan', startPos: 0 }]);
  });

  it('ignores a close with nothing open', () => {
    const { ranges, unclosed } = scanMarkers('text\n<!-- /ref -->\nmore');

    expect(ranges).toEqual([]);
    expect(unclosed).toEqual([]);
  });

  it('tolerates whitespace variations in the marker', () => {
    const { ranges } = scanMarkers('<!--ref:  spaced  -->\nx\n<!--   /ref-->');

    expect(ranges).toHaveLength(1);
    expect(ranges[0].id).toBe('spaced');
  });
});

describe('replaceTransclusionBlock', () => {
  it('replaces a reference that is not the first in the document', () => {
    // The regression: the end marker was matched with a non-global regex whose
    // `lastIndex` was ignored, so every replacement targeted the first close in
    // the document. For any block but the first that produced an inverted range
    // and Sync silently did nothing.
    const view = mount(`${block('first', 'a')}\n\n${block('second', 'b')}`);

    expect(replaceTransclusionBlock(view, 'ref', 'second', block('second', 'B'))).toBe(true);

    expect(view.state.doc.toString()).toBe(`${block('first', 'a')}\n\n${block('second', 'B')}`);
  });

  it('leaves neighbouring references untouched', () => {
    const view = mount([block('one', '1'), block('two', '2'), block('three', '3')].join('\n\n'));

    replaceTransclusionBlock(view, 'ref', 'two', block('two', 'TWO'));

    expect(view.state.doc.toString()).toBe(
      [block('one', '1'), block('two', 'TWO'), block('three', '3')].join('\n\n'),
    );
  });

  it('replaces an exec block without touching a ref of the same id', () => {
    const view = mount(`${block('shared', 'source', 'ref')}\n\n${block('shared', 'output', 'exec')}`);

    replaceTransclusionBlock(view, 'exec', 'shared', block('shared', 'NEW', 'exec'));

    expect(view.state.doc.toString()).toBe(
      `${block('shared', 'source', 'ref')}\n\n${block('shared', 'NEW', 'exec')}`,
    );
  });

  it('reports failure for an unterminated block rather than throwing', () => {
    const view = mount('<!-- ref: orphan -->\nbody');

    expect(replaceTransclusionBlock(view, 'ref', 'orphan', 'anything')).toBe(false);
    expect(view.state.doc.toString()).toBe('<!-- ref: orphan -->\nbody');
  });

  it('reports failure for an id that is not present', () => {
    const view = mount(block('present', 'x'));

    expect(replaceTransclusionBlock(view, 'ref', 'absent', 'y')).toBe(false);
  });
});

describe('marker identity', () => {
  it('prefers the author-supplied ref over the positional uuid', () => {
    expect(markerIdFor({ uuid: 'deadbeef', object_type: { type: 'CodeBlock', ref_id: 'load-csv' } })).toBe(
      'load-csv',
    );
  });

  it('falls back to the uuid for an object with no ref', () => {
    expect(markerIdFor({ uuid: 'deadbeef', object_type: { type: 'Table' } })).toBe('deadbeef');
  });
});

describe('content builders', () => {
  it('wraps a code block in markers keyed by its ref id without duplicating ref on the fence', () => {
    const content = buildRefContent({
      uuid: 'ignored-uuid',
      content: 'print(1)',
      object_type: { type: 'CodeBlock', language: 'python', ref_id: 'demo' },
    });

    expect(content).toContain('<!-- ref: demo -->');
    expect(content).toContain('```python\n');
    expect(content).not.toContain('ref="demo"');
    expect(content.trimEnd().endsWith('<!-- /ref -->')).toBe(true);
    // Round-trips through the parser it is written for.
    expect(scanMarkers(content).ranges).toHaveLength(1);
  });

  it('omits ref attribute by default in buildCodeBlockAttrs to prevent duplicate indexing', () => {
    expect(buildCodeBlockAttrs({ ref_id: 'test-ref', session: 's1' })).toBe(' session="s1"');
    expect(buildCodeBlockAttrs({ ref_id: 'test-ref', session: 's1' }, { includeRef: true })).toBe(
      ' session="s1" ref="test-ref"',
    );
  });

  it('wraps non-code content without a fence and strips trailing ref attributes', () => {
    const content = buildRefContent({
      uuid: 'u1',
      content: '| a | b |\n{ref="u1"}',
      object_type: { type: 'Table' },
    });

    expect(content).toContain('<!-- ref: u1 -->');
    expect(content).toContain('| a | b |');
    expect(content).not.toContain('{ref="u1"}');
    expect(content).not.toContain('```');
  });

  it('produces a scannable exec block', () => {
    const { ranges } = scanMarkers(buildExecContent('demo', '  42  '));

    expect(ranges).toHaveLength(1);
    expect(ranges[0]).toMatchObject({ type: 'exec', id: 'demo' });
  });
});
