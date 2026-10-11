import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { replaceTextMinimally } from './restoreText';

describe('replaceTextMinimally', () => {
  it('produces the target text', () => {
    const doc = new Y.Doc();
    const text = doc.getText('markdown');
    text.insert(0, 'Hello brave new world\n\nSecond paragraph.');
    replaceTextMinimally(text, 'Hello brave old world\n\nSecond paragraph, edited.');
    expect(text.toString()).toBe('Hello brave old world\n\nSecond paragraph, edited.');
  });

  it('keeps a position inside an untouched span anchored to the same character', () => {
    // The point of diffing instead of delete-and-reinsert: a relative position
    // (a cursor, a comment anchor) in text that did not change must survive.
    const doc = new Y.Doc();
    const text = doc.getText('markdown');
    text.insert(0, 'alpha beta gamma');
    const anchor = Y.createRelativePositionFromTypeIndex(text, 'alpha '.length); // before "beta"

    replaceTextMinimally(text, 'ALPHA beta gamma');

    const resolved = Y.createAbsolutePositionFromRelativePosition(anchor, doc);
    expect(resolved && text.toString().slice(resolved.index)).toBe('beta gamma');
  });

  it('does nothing when the text is already identical', () => {
    const doc = new Y.Doc();
    const text = doc.getText('markdown');
    text.insert(0, 'same');
    let updates = 0;
    doc.on('update', () => { updates++; });
    replaceTextMinimally(text, 'same');
    expect(updates).toBe(0);
  });

  it('handles emptying and filling', () => {
    const doc = new Y.Doc();
    const text = doc.getText('markdown');
    replaceTextMinimally(text, 'from nothing');
    expect(text.toString()).toBe('from nothing');
    replaceTextMinimally(text, '');
    expect(text.toString()).toBe('');
  });
});
