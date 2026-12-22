import { useState, useEffect } from 'react';
import * as Y from 'yjs';

export function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

export function useWordCount(ydoc: Y.Doc | null) {
  const [count, setCount] = useState(() =>
    ydoc ? countWords(ydoc.getText('markdown').toString()) : 0,
  );

  useEffect(() => {
    if (!ydoc) {
      setCount(0);
      return;
    }

    const ytext = ydoc.getText('markdown');

    const update = () => {
      setCount(countWords(ytext.toString()));
    };

    update();
    ytext.observe(update);

    return () => {
      ytext.unobserve(update);
    };
  }, [ydoc]);

  return count;
}
