import { describe, expect, it } from 'vitest';
import {
  isMarkdownTableRow,
  isMarkdownTableSeparator,
  isValidMarkdownTableHeader,
  mapRenderedOffsetToMarkdown,
  parseFenceInfo,
  parseMarkdownTableRowCells,
  stripInlineAttrs,
} from './markdownUtils';

describe('isMarkdownTableSeparator', () => {
  it('accepts the usual shapes', () => {
    expect(isMarkdownTableSeparator('|---|---|')).toBe(true);
    expect(isMarkdownTableSeparator('| :--- | ---: |')).toBe(true);
    expect(isMarkdownTableSeparator('---|---')).toBe(true);
  });

  it('rejects prose', () => {
    expect(isMarkdownTableSeparator('a | b')).toBe(false);
    expect(isMarkdownTableSeparator('---')).toBe(false);
  });
});

describe('isMarkdownTableRow', () => {
  it('accepts cell rows', () => {
    expect(isMarkdownTableRow('| a | b |')).toBe(true);
    expect(isMarkdownTableRow('a | b')).toBe(true);
  });

  it('rejects blank lines', () => {
    expect(isMarkdownTableRow('')).toBe(false);
    expect(isMarkdownTableRow('   ')).toBe(false);
  });

  it('rejects prose with no pipe', () => {
    expect(isMarkdownTableRow('just a sentence')).toBe(false);
  });

  it('does not count a pipe inside inline code', () => {
    // The reported symptom: this line was swallowed into the table above it.
    expect(isMarkdownTableRow('Run `git log | head` to see.')).toBe(false);
    expect(isMarkdownTableRow('Use `a | b` or `c | d`.')).toBe(false);
  });

  it('still accepts a row that has code in one cell', () => {
    expect(isMarkdownTableRow('| `git log | head` | prints the log |')).toBe(true);
  });

  it('stops the table at a new block structure', () => {
    // GFM breaks a table at the start of another block, even with a pipe on it.
    expect(isMarkdownTableRow('## Heading | with a pipe')).toBe(false);
    expect(isMarkdownTableRow('> quoted | text')).toBe(false);
    expect(isMarkdownTableRow('```sh')).toBe(false);
    expect(isMarkdownTableRow('---')).toBe(false);
  });
});

describe('parseFenceInfo', () => {
  it('reads the language', () => {
    expect(parseFenceInfo('```ts').language).toBe('ts');
    expect(parseFenceInfo('```Mermaid').language).toBe('mermaid');
    expect(parseFenceInfo('``` mermaid').language).toBe('mermaid');
    expect(parseFenceInfo('```').language).toBe('');
  });
});

describe('stripInlineAttrs', () => {
  it('drops a trailing attribute block', () => {
    expect(stripInlineAttrs('content {.class}')).toBe('content');
    expect(stripInlineAttrs('content')).toBe('content');
  });
});

describe('parseMarkdownTableRowCells', () => {
  it('parses standard pipe-bounded cells with exact offsets', () => {
    const line = '| Alice | Eng | Active |';
    const cells = parseMarkdownTableRowCells(line, 100);
    expect(cells).toHaveLength(3);
    expect(line.slice(cells[0].trimFrom - 100, cells[0].trimTo - 100)).toBe('Alice');
    expect(line.slice(cells[1].trimFrom - 100, cells[1].trimTo - 100)).toBe('Eng');
    expect(line.slice(cells[2].trimFrom - 100, cells[2].trimTo - 100)).toBe('Active');
  });

  it('supports rows without outer pipes and escaped inner pipes', () => {
    const line = 'Alice \\| Bob | Design';
    const cells = parseMarkdownTableRowCells(line, 0);
    expect(cells).toHaveLength(2);
    expect(line.slice(cells[0].trimFrom, cells[0].trimTo)).toBe('Alice \\| Bob');
    expect(line.slice(cells[1].trimFrom, cells[1].trimTo)).toBe('Design');
  });

  it('places empty cell offsets comfortably between pipes', () => {
    const line = '| Carol |   ||';
    const cells = parseMarkdownTableRowCells(line, 0);
    expect(cells).toHaveLength(3);
    expect(cells[1].trimFrom).toBe(10); // one space after `|`
    expect(cells[1].trimTo).toBe(10);
    expect(cells[2].trimFrom).toBe(13); // between `||`
  });
});

describe('isValidMarkdownTableHeader', () => {
  it('requires header and separator column counts to match', () => {
    expect(isValidMarkdownTableHeader('| a | b |', '| --- | --- |')).toBe(true);
    expect(isValidMarkdownTableHeader('a | b', '---|---')).toBe(true);
    expect(isValidMarkdownTableHeader('| a | b | c |', '| --- | --- |')).toBe(false);
    expect(isValidMarkdownTableHeader('| a | b |', '| --- || --- |')).toBe(false);
  });
});

describe('mapRenderedOffsetToMarkdown', () => {
  it('maps offsets through bold, links, and escaped pipes', () => {
    const raw = '**Bob** and [Docs](https://example.com) here';
    const rendered = 'Bob and Docs here';
    // Right before `Docs` (`renderedOffset = 8`)
    const beforeDocs = mapRenderedOffsetToMarkdown(raw, rendered, 8);
    expect(raw.slice(beforeDocs)).toBe('Docs](https://example.com) here');

    // Right before `here` (`renderedOffset = 13`)
    const beforeHere = mapRenderedOffsetToMarkdown(raw, rendered, 13);
    expect(raw.slice(beforeHere)).toBe('here');

    const escapedRaw = 'A \\| B';
    const escapedRendered = 'A | B';
    expect(mapRenderedOffsetToMarkdown(escapedRaw, escapedRendered, 4)).toBe(5);
  });
});
