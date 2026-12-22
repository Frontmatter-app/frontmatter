import { useCallback, useEffect, useRef, useState } from "react";
import type * as Y from "yjs";
import { invoke } from "../../filesystem/tauriCommands";
import { countWords } from "../../hooks/useWordCount";

interface UseFocusSessionOpts {
  wordCount: number;
  focusMode: boolean;
  setFocusMode: (v: boolean) => void;
  ydoc: Y.Doc | null;
  currentDocumentId: string | null;
}

function docWordCount(ydoc: Y.Doc | null): number {
  return ydoc ? countWords(ydoc.getText("markdown").toString()) : 0;
}

async function persistFocusSession(
  documentId: string,
  wordsWritten: number,
  startedAt: string,
) {
  if (wordsWritten <= 0) return;
  try {
    await invoke("save_focus_session", {
      documentId,
      wordsWritten,
      startedAt,
    });
  } catch (e) {
    console.error("Failed to save focus session:", e);
  }
}

export function useFocusSession({ wordCount, focusMode, setFocusMode: _setFocusMode, ydoc, currentDocumentId }: UseFocusSessionOpts) {
  const [focusSessionWords, setFocusSessionWords] = useState(0);
  const focusStartWordCount = useRef<number | null>(null);
  const focusStartedAt = useRef<string | null>(null);
  const sessionDocRef = useRef<{ id: string | null; ydoc: Y.Doc | null }>({ id: currentDocumentId, ydoc });

  // Reset tracking whenever the active document changes so a previous
  // document's baseline or word count can never leak into the next document.
  useEffect(() => {
    const prev = sessionDocRef.current;
    if (prev.id !== currentDocumentId || prev.ydoc !== ydoc) {
      focusStartWordCount.current = null;
      focusStartedAt.current = null;
      setFocusSessionWords(0);
      sessionDocRef.current = { id: currentDocumentId, ydoc };
    }
  }, [currentDocumentId, ydoc]);

  useEffect(() => {
    if (!ydoc || !currentDocumentId) return;

    if (focusMode) {
      if (focusStartWordCount.current === null) {
        // Read directly from the Yjs document rather than the `wordCount` prop,
        // which can still hold 0 or the previous document's count during the
        // same commit in which `ydoc` and `focusMode` update.
        focusStartWordCount.current = docWordCount(ydoc);
        focusStartedAt.current = new Date().toISOString();
        setFocusSessionWords(0);
      }
    } else if (focusStartWordCount.current !== null) {
      const written = Math.max(0, docWordCount(ydoc) - focusStartWordCount.current);
      const startedAt = focusStartedAt.current;
      focusStartWordCount.current = null;
      focusStartedAt.current = null;
      setFocusSessionWords(written);
      if (startedAt) {
        persistFocusSession(currentDocumentId, written, startedAt);
      }
    }
  }, [focusMode, ydoc, currentDocumentId]);

  useEffect(() => {
    if (focusMode && focusStartWordCount.current !== null && ydoc) {
      setFocusSessionWords(Math.max(0, docWordCount(ydoc) - focusStartWordCount.current));
    }
  }, [wordCount, focusMode, ydoc]);

  const toggleFocusMode = useCallback(() => {
    window.dispatchEvent(new CustomEvent("toggle-focus-mode"));
  }, []);

  return { focusSessionWords, toggleFocusMode };
}
