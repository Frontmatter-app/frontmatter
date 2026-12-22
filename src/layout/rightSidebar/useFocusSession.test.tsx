import React from 'react';
import { render, act } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { useFocusSession } from './useFocusSession';

const mockInvoke = vi.fn().mockResolvedValue({});

vi.mock('../../filesystem/tauriCommands', () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

function makeDoc(text: string): Y.Doc {
  const doc = new Y.Doc();
  doc.getText('markdown').insert(0, text);
  return doc;
}

interface HarnessProps {
  wordCount: number;
  focusMode: boolean;
  ydoc: Y.Doc | null;
  currentDocumentId: string | null;
  onWords: (words: number) => void;
}

function Harness({ wordCount, focusMode, ydoc, currentDocumentId, onWords }: HarnessProps) {
  const { focusSessionWords } = useFocusSession({
    wordCount,
    focusMode,
    setFocusMode: () => {},
    ydoc,
    currentDocumentId,
  });

  React.useEffect(() => {
    onWords(focusSessionWords);
  }, [focusSessionWords, onWords]);

  return null;
}

describe('useFocusSession', () => {
  beforeEach(() => {
    mockInvoke.mockClear();
  });

  it('does not count existing words when ydoc loads in focus mode while wordCount is stale', () => {
    const doc = makeDoc('one two three four five');
    let latestWords = -1;
    const onWords = (w: number) => { latestWords = w; };

    const { rerender } = render(
      <Harness
        wordCount={0}
        focusMode={true}
        ydoc={doc}
        currentDocumentId="doc-1"
        onWords={onWords}
      />,
    );

    // wordCount catches up on the next render; no words were written in focus.
    rerender(
      <Harness
        wordCount={5}
        focusMode={true}
        ydoc={doc}
        currentDocumentId="doc-1"
        onWords={onWords}
      />,
    );
    expect(latestWords).toBe(0);

    // Exit focus mode without typing anything.
    rerender(
      <Harness
        wordCount={5}
        focusMode={false}
        ydoc={doc}
        currentDocumentId="doc-1"
        onWords={onWords}
      />,
    );
    expect(latestWords).toBe(0);
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it('records only words written during focus mode', () => {
    const doc = makeDoc('hello world');
    let latestWords = -1;
    const onWords = (w: number) => { latestWords = w; };

    const { rerender } = render(
      <Harness
        wordCount={2}
        focusMode={false}
        ydoc={doc}
        currentDocumentId="doc-1"
        onWords={onWords}
      />,
    );

    rerender(
      <Harness
        wordCount={2}
        focusMode={true}
        ydoc={doc}
        currentDocumentId="doc-1"
        onWords={onWords}
      />,
    );
    expect(latestWords).toBe(0);

    act(() => {
      doc.getText('markdown').insert(doc.getText('markdown').length, ' foo bar baz');
    });

    rerender(
      <Harness
        wordCount={5}
        focusMode={true}
        ydoc={doc}
        currentDocumentId="doc-1"
        onWords={onWords}
      />,
    );
    expect(latestWords).toBe(3);

    rerender(
      <Harness
        wordCount={5}
        focusMode={false}
        ydoc={doc}
        currentDocumentId="doc-1"
        onWords={onWords}
      />,
    );
    expect(latestWords).toBe(3);
    expect(mockInvoke).toHaveBeenCalledWith(
      'save_focus_session',
      expect.objectContaining({ documentId: 'doc-1', wordsWritten: 3 }),
    );
  });

  it('resets focus session words when switching documents', () => {
    const docA = makeDoc('one two');
    const docB = makeDoc('alpha beta gamma delta epsilon');
    let latestWords = -1;
    const onWords = (w: number) => { latestWords = w; };

    const { rerender } = render(
      <Harness
        wordCount={2}
        focusMode={true}
        ydoc={docA}
        currentDocumentId="doc-a"
        onWords={onWords}
      />,
    );
    expect(latestWords).toBe(0);

    // Switch to a longer document that is also in focus mode.
    rerender(
      <Harness
        wordCount={2}
        focusMode={true}
        ydoc={docB}
        currentDocumentId="doc-b"
        onWords={onWords}
      />,
    );
    rerender(
      <Harness
        wordCount={5}
        focusMode={true}
        ydoc={docB}
        currentDocumentId="doc-b"
        onWords={onWords}
      />,
    );
    expect(latestWords).toBe(0);
    expect(mockInvoke).not.toHaveBeenCalled();
  });
});
