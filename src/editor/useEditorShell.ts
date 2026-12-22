import { useEffect, useState, type RefObject } from 'react';
import * as Y from 'yjs';
import { Awareness } from 'y-protocols/awareness';
import { EditorView } from '@codemirror/view';
import { Compartment, EditorState } from '@codemirror/state';
import { registry } from '../yjs/DocumentRegistry';
import { createFontTheme } from './themes/themeConfig';
import { refreshInlinePreviewEffect } from './extensions/inlinePreview/settingsRefresh';
import { setProvenanceVisibleEffect } from './extensions/provenanceExtension';
import type { EditorHandle } from './createEditor';

/**
 * The parts of an editor mount that every stage needs identically.
 *
 * Write and Revise each grew their own copy of all of this, and then drifted:
 * one fixed a runaway awareness timer the other still has, one tears its editor
 * down through `handle.destroy()` and the other does not, one wires the note
 * menu and the other silently discards what you type into it. Anything that is
 * genuinely the same for both belongs here, once.
 */

/**
 * Resolves the awareness instance the Yjs editor binding uses.
 *
 * The registry owns one instance per open document for as long as the document
 * is open. `yCollab` binds to whatever it is given at construction, so the
 * editor must receive the registry's instance rather than a private one.
 */
export function useAwareness(ydoc: Y.Doc | null, documentId?: string): Awareness | null {
  const [awareness, setAwareness] = useState<Awareness | null>(() => {
    if (!ydoc) return null;
    if (documentId) {
      return registry.awarenessFor(documentId) ?? null;
    }
    return null;
  });

  useEffect(() => {
    if (!ydoc) { setAwareness(null); return; }

    if (documentId) {
      const owned = registry.awarenessFor(documentId);
      if (owned) {
        setAwareness(owned);
        return;
      }
    }

    // No registry entry — a preview, or a document rendered outside the
    // workspace. A standalone instance keeps the cursor extension working, and
    // is destroyed with the mount because nothing else refers to it.
    const local = new Awareness(ydoc);
    setAwareness(local);
    return () => local.destroy();
  }, [ydoc, documentId]);

  return awareness;
}

/**
 * Moves the caret in response to the rest of the app.
 *
 * The outline, the review cards and the search results all address the editor
 * by window event because they do not hold a reference to the view.
 */
export function useEditorNavigation(handleRef: RefObject<EditorHandle | null>): void {
  useEffect(() => {
    const scrollToLine = (e: Event) => {
      const lineIndex = (e as CustomEvent).detail?.lineIndex;
      const view = handleRef.current?.view;
      if (!view || typeof lineIndex !== 'number') return;
      const lineNumber = Math.min(Math.max(1, lineIndex + 1), view.state.doc.lines);
      const line = view.state.doc.line(lineNumber);
      view.dispatch({
        effects: EditorView.scrollIntoView(line.from, { y: 'start', yMargin: 40 }),
        selection: { anchor: line.from },
      });
      view.focus();
    };

    const selectRange = (e: Event) => {
      const { from, to } = (e as CustomEvent).detail ?? {};
      const view = handleRef.current?.view;
      if (!view || typeof from !== 'number' || typeof to !== 'number') return;
      view.dispatch({
        selection: { anchor: from, head: to },
        effects: EditorView.scrollIntoView(from, { y: 'center', yMargin: 80 }),
      });
      requestAnimationFrame(() => {
        if (!view.dom.isConnected) return;
        const node = view.domAtPos(from).node;
        const element = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
        element?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
      view.focus();
    };

    window.addEventListener('editor-scroll-to-line', scrollToLine);
    window.addEventListener('editor-select-range', selectRange);
    return () => {
      window.removeEventListener('editor-scroll-to-line', scrollToLine);
      window.removeEventListener('editor-select-range', selectRange);
    };
  }, [handleRef]);
}

export interface EditorAppearanceSettings {
  fontFamily: string;
  fontSize: string;
  lineHeight?: string;
  spellCheck?: boolean;
  showProvenance?: boolean;
  livePreview?: unknown;
}

/**
 * Keeps font, spellcheck and preview settings in step with a live editor.
 *
 * All three go through compartments rather than rebuilding the view, so
 * changing a font keeps the caret, the scroll position and the undo history.
 */
export function useEditorAppearance(
  handleOrRef: EditorHandle | RefObject<EditorHandle | null> | null,
  settings: EditorAppearanceSettings,
  spellCheckCompartment: Compartment,
): void {
  const { fontFamily, fontSize, lineHeight, spellCheck, showProvenance, livePreview } = settings;
  const handle: EditorHandle | null =
    handleOrRef && 'current' in handleOrRef ? handleOrRef.current : (handleOrRef as EditorHandle | null);

  useEffect(() => {
    if (!handle) return;
    handle.view.dispatch({
      effects: handle.fontCompartment.reconfigure(
        createFontTheme(fontFamily, fontSize, lineHeight ?? '1.8'),
      ),
    });
  }, [handle, fontFamily, fontSize, lineHeight]);

  useEffect(() => {
    if (!handle) return;
    handle.view.dispatch({
      effects: spellCheckCompartment.reconfigure(
        EditorView.contentAttributes.of({ spellcheck: String(spellCheck ?? true) }),
      ),
    });
  }, [handle, spellCheck, spellCheckCompartment]);

  useEffect(() => {
    if (!handle) return;
    handle.view.dispatch({ effects: refreshInlinePreviewEffect.of() });
  }, [handle, livePreview]);

  useEffect(() => {
    if (!handle) return;
    handle.view.dispatch({ effects: setProvenanceVisibleEffect.of(showProvenance ?? true) });
  }, [handle, showProvenance]);
}

/** Mirrors focus mode onto the body, which is where the CSS hangs off it. */
export function useFocusModeAttribute(focusMode: boolean): void {
  useEffect(() => {
    document.body.setAttribute('data-focus-mode', focusMode ? 'true' : 'false');
    return () => document.body.removeAttribute('data-focus-mode');
  }, [focusMode]);
}

/** Applies a read-only reconfiguration through a compartment. */
export function setEditorReadOnly(
  handle: EditorHandle | null,
  compartment: Compartment,
  readOnly: boolean,
): void {
  if (!handle) return;
  handle.view.dispatch({ effects: compartment.reconfigure(EditorState.readOnly.of(readOnly)) });
}
