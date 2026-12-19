import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "../../filesystem/tauriCommands";

interface UseFocusSessionOpts {
  wordCount: number;
  focusMode: boolean;
  setFocusMode: (v: boolean) => void;
  ydoc: any;
  currentDocumentId: string | null;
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

export function useFocusSession({ wordCount, focusMode, setFocusMode, ydoc, currentDocumentId }: UseFocusSessionOpts) {
  const [focusSessionWords, setFocusSessionWords] = useState(0);
  const focusStartWordCount = useRef<number | null>(null);
  const focusStartedAt = useRef<string | null>(null);
  const wordCountRef = useRef(wordCount);

  useEffect(() => { wordCountRef.current = wordCount; }, [wordCount]);

  const endFocus = useCallback(() => {
    if (focusStartWordCount.current !== null) {
      const written = Math.max(0, wordCountRef.current - focusStartWordCount.current);
      setFocusSessionWords(written);
      if (currentDocumentId && focusStartedAt.current) {
        persistFocusSession(currentDocumentId, written, focusStartedAt.current);
      }
    }
    focusStartWordCount.current = null;
    focusStartedAt.current = null;
  }, [currentDocumentId]);

  useEffect(() => {
    if (focusMode) {
      if (focusStartWordCount.current === null) {
        focusStartWordCount.current = wordCountRef.current;
        focusStartedAt.current = new Date().toISOString();
        setFocusSessionWords(0);
      }
    } else {
      if (focusStartWordCount.current !== null) {
        endFocus();
      }
    }
  }, [focusMode, endFocus]);

  useEffect(() => {
    if (focusMode && focusStartWordCount.current !== null) {
      setFocusSessionWords(Math.max(0, wordCount - focusStartWordCount.current));
    }
  }, [wordCount, focusMode]);

  const toggleFocusMode = useCallback(() => {
    window.dispatchEvent(new CustomEvent("toggle-focus-mode"));
  }, []);

  return { focusSessionWords, toggleFocusMode };
}
