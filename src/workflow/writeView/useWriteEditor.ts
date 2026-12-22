import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import * as Y from 'yjs';
import { createEditor, EditorHandle } from '../../editor/createEditor';
import { EditorView } from '@codemirror/view';
import { EditorState, Compartment, Transaction } from '@codemirror/state';
import { applyThemeVariablesToDOM } from '../../editor/themes/themeConfig';
import { useSettingsStore } from '../../settings/settingsStore';
import { useWorkspacePermissions } from '../../permissions/useRepoPermissions';
import { formattingKeymap } from '../../editor/formatting/keymap';
import { setCurrentDocId } from '../../keyboard/useGlobalShortcuts';
import type { ImageContext } from '../../images/imageTypes';
import { imageDropExtension } from '../../editor/extensions/imageDrop';
import { useDocumentAssets } from '../../images/useDocumentAssets';
import { getContextFromYdoc } from '../../images/imageContext';
import { readOnlyReasonFor, type ReadOnlyReason } from '../../components/ReadOnlyNotice';
import { SuggestionManager } from '../../yjs/suggestions';
import { AnnotationManager } from '../../yjs/annotations';
import { imageInteractionFacet } from '../../editor/extensions/inlinePreview/interactions';
import { guardRepoPermission } from '../../permissions/permissionGuards';
import { v4 as uuid } from 'uuid';
import { refreshInlinePreviewEffect } from '../../editor/extensions/inlinePreview/settingsRefresh';
import { setFocusModeEffect } from '../../editor/extensions/focusMode';
import {
  useAwareness,
  useEditorAppearance,
  useEditorNavigation,
  useFocusModeAttribute,
  setEditorReadOnly as setEditorReadOnlyOn,
} from '../../editor/useEditorShell';
import { AnchorIndex } from '../../yjs/anchorIndex';
import { suggestionsExtension, setSuggestionsEffect } from '../../editor/extensions/suggestionsExtension';
import { useWorkspace } from '../../workspace/WorkspaceProvider';
import { useAuthorId } from '../../lib/useAuthorId';
import { useDrawingStore } from '../../drawing/drawingStore';

function getActiveHeading(state: EditorState): string | null {
  const pos = state.selection.main.head;
  const line = state.doc.lineAt(pos);
  for (let i = line.number; i >= 1; i--) {
    const text = state.doc.line(i).text.trim();
    const match = text.match(/^(#{1,6})\s+(.*)$/);
    if (match) return text;
  }
  return null;
}

export function useWriteEditor(
  ydoc: Y.Doc,
  documentId?: string,
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<EditorHandle | null>(null);
  const readOnlyCompartmentRef = useRef<Compartment>(new Compartment());
  const spellCheckCompartmentRef = useRef<Compartment>(new Compartment());
  const savedSel = useRef<{ from: number; to: number } | null>(null);
  const [focusMode, setFocusMode] = useState(false);
  const [isReadOnly, setIsReadOnly] = useState(false);
  const [readOnlyReason, setReadOnlyReason] = useState<ReadOnlyReason | null>(null);
  const [contextMenuPos, setContextMenuPos] = useState<{ x: number; y: number } | null>(null);
  const [hasSelection, setHasSelection] = useState(false);
  const [spellHit, setSpellHit] = useState<{ word: string; from: number; to: number } | null>(null);
  const spellHitRef = useRef<{ word: string; from: number; to: number } | null>(null);
  const [selToolbar, setSelToolbar] = useState<{ from: number; to: number } | null>(null);
  // State, not just the ref: image resolution has to re-run once the editor
  // exists, and a ref assignment does not re-render.
  const [editorView, setEditorView] = useState<EditorView | null>(null);
  const { setActiveHeading, setActiveSuggestionId, documents, workspacePath } = useWorkspace();
  const { settings } = useSettingsStore();
  const perms = useWorkspacePermissions();
  const authorId = useAuthorId();
  const awareness = useAwareness(ydoc, documentId);
  // Notes are anchored to the shared document, so the manager has to outlive
  // any one editor mount — the sidebar reads the same map.
  const [annManager, setAnnManager] = useState<AnnotationManager | null>(null);

  /**
   * Resolved per event rather than captured: a document can gain cloud status,
   * or move on disk, while the editor is mounted.
   */
  const getImageContext = useCallback((): ImageContext | null => {
    if (!ydoc || !documentId) return null;
    return getContextFromYdoc(ydoc);
  }, [ydoc, documentId]);

  useFocusModeAttribute(focusMode);

  /**
   * Where this document sits in the workspace, which is what the reference
   * picker's scope filter is relative to.
   */
  const documentPath = useMemo(() => {
    if (!documentId) return '';
    const absPath = documents.find((d: any) => d.id === documentId)?.file_path ?? '';
    return workspacePath && absPath.startsWith(workspacePath)
      ? absPath.slice(workspacePath.length).replace(/^\/+/, '')
      : absPath;
  }, [documentId, documents, workspacePath]);

  useEffect(() => {
    if (!documentId) return;
    setCurrentDocId(documentId);
  }, [documentId]);

  // Owns the image base directory, resolves this document's images, and
  // re-renders once it knows where each one actually lives.
  useDocumentAssets(ydoc, editorView, getImageContext());

  useEffect(() => {
    applyThemeVariablesToDOM();
    if (!containerRef.current || !ydoc || !awareness) return;
    setFocusMode(ydoc.getMap('meta').get('focus_mode') as boolean || false);
    const observer = () => setFocusMode(ydoc.getMap('meta').get('focus_mode') as boolean || false);
    ydoc.getMap('meta').observe(observer);

    const suggestionManager = documentId ? new SuggestionManager(ydoc, documentId) : null;
    // Notes were readable in Revise and invisible here: the manager was never
    // handed to `createEditor`, so the annotation decorations had nothing to
    // draw and the "Add a Note" menu item had nowhere to put what you typed.
    const annotationManager = documentId ? new AnnotationManager(ydoc, documentId) : null;
    setAnnManager(annotationManager);

    // Rebuilt when the list changes or the document does, not on every caret
    // move — see `AnchorIndex`.
    let sugIndex = new AnchorIndex(suggestionManager?.getSuggestions() ?? [], ydoc);
    const reindexSuggestions = () => {
      sugIndex = new AnchorIndex(suggestionManager?.getSuggestions() ?? [], ydoc);
    };
    suggestionManager?.observe(reindexSuggestions);

    const cursorListener = EditorView.updateListener.of((update) => {
      if (update.selectionSet || update.docChanged) {
        if (update.docChanged) reindexSuggestions();
        setActiveHeading(getActiveHeading(update.state));
        const pos = update.state.selection.main.head;
        setActiveSuggestionId(sugIndex.at(pos));
        const sel = update.state.selection.main;
        if (sel.empty || update.state.readOnly) {
          setSelToolbar(null);
        } else if (update.selectionSet) {
          setSelToolbar((prev) =>
            prev
              ? prev.from === sel.from && prev.to === sel.to
                ? prev
                : { from: sel.from, to: sel.to }
              : null,
          );
        }
      }
    });

    const handle = createEditor(containerRef.current, ydoc.getText('markdown'), awareness, [
      cursorListener,
      imageDropExtension(getImageContext),
      imageInteractionFacet.of({
        documentId: documentId ?? null,
        ydoc,
        authorId,
        annotationManager,
      }),
      suggestionsExtension(ydoc.getText('markdown'), suggestionManager ?? undefined),
      readOnlyCompartmentRef.current.of(EditorState.readOnly.of(false)),
      spellCheckCompartmentRef.current.of(EditorView.contentAttributes.of({ spellcheck: String(settings.spellCheck ?? true) })),
      formattingKeymap,
    ], annotationManager ?? undefined, { documentPath, mode: 'write' });
    handleRef.current = handle;
    setEditorView(handle.view);
    handle.view.dispatch({ effects: refreshInlinePreviewEffect.of() });

    const syncSuggestions = suggestionManager
      ? () => {
          if (!handle.view.dom.isConnected) return;
          handle.view.dispatch({ effects: setSuggestionsEffect.of(suggestionManager.getSuggestions()) });
        }
      : null;
    if (suggestionManager && syncSuggestions) {
      syncSuggestions();
      suggestionManager.observe(syncSuggestions);
    }

    const pendingLine = (window as any).__pendingScrollLine;
    if (pendingLine !== undefined && typeof pendingLine === 'number') {
      (window as any).__pendingScrollLine = undefined;
      const lineNum = Math.min(Math.max(1, pendingLine + 1), handle.view.state.doc.lines);
      const line = handle.view.state.doc.line(lineNum);
      handle.view.dispatch({ effects: EditorView.scrollIntoView(line.from, { y: 'start', yMargin: 40 }), selection: { anchor: line.from } });
      handle.view.focus();
    } else {
      // Autofocus so the cursor is visibly blinking and ready for typing immediately
      handle.view.focus();
    }

    const onMouseUp = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (target?.closest?.('[data-selection-toolbar]')) return;
      const view = handle.view;
      const sel = view.state.selection.main;
      if (!sel.empty && view.hasFocus && !view.state.readOnly) {
        setSelToolbar((prev) =>
          prev && prev.from === sel.from && prev.to === sel.to ? prev : { from: sel.from, to: sel.to },
        );
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key !== 'Shift') return;
      const view = handle.view;
      const sel = view.state.selection.main;
      if (!sel.empty && view.hasFocus && !view.state.readOnly) {
        setSelToolbar((prev) =>
          prev && prev.from === sel.from && prev.to === sel.to ? prev : { from: sel.from, to: sel.to },
        );
      }
    };
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('keyup', onKeyUp);

    return () => {
      ydoc.getMap('meta').unobserve(observer);
      if (suggestionManager && syncSuggestions) suggestionManager.unobserve(syncSuggestions);
      suggestionManager?.unobserve(reindexSuggestions);
      // `handle.destroy()`, not `handle.view.destroy()`. The former also drops
      // the annotation observer and clears the active-editor pointer; going
      // straight to the view left one live observer per stage switch, each
      // dispatching into a destroyed editor.
      handle.destroy();
      handleRef.current = null;
      setEditorView(null);
      setAnnManager(null);
      setActiveHeading(null);
      setActiveSuggestionId(null);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('keyup', onKeyUp);
      setSelToolbar(null);
    };
  }, [ydoc, awareness, setActiveHeading, setActiveSuggestionId, documentId, documentPath]);

  useEditorNavigation(handleRef);
  useEditorAppearance(handleRef.current, settings, spellCheckCompartmentRef.current);

  const isDrawingOpen = useDrawingStore((s) => s.isOpen);

  useEffect(() => {
    if (isDrawingOpen) {
      setSelToolbar(null);
      setContextMenuPos(null);
    }
  }, [isDrawingOpen]);

  useEffect(() => {
    if (handleRef.current) {
      handleRef.current.view.dispatch({
        effects: setFocusModeEffect.of(focusMode),
      });
    }
  }, [focusMode]);

  useEffect(() => {
    if (!documentId) { setIsReadOnly(false); setReadOnlyReason(null); return; }
    const doc = documents.find((d: any) => d.id === documentId);

    const reason = readOnlyReasonFor({
      canWrite: perms.canWriteFile((doc as any)?.file_path),
    });

    setIsReadOnly(reason !== null);
    setReadOnlyReason(reason);
    setEditorReadOnlyOn(handleRef.current, readOnlyCompartmentRef.current, reason !== null);
  }, [documentId, documents, perms]);

  const setEditorReadOnly = useCallback((ro: boolean) => {
    setEditorReadOnlyOn(handleRef.current, readOnlyCompartmentRef.current, ro);
  }, []);

  /**
   * Anchors a note to the selection.
   *
   * The context menu has always rendered the whole compose UI here; the
   * callback it was given threw the text away and closed the menu, so the note
   * looked accepted and never existed.
   */
  const handleReplaceWord = useCallback((replacement: string) => {
    const view = handleRef.current?.view;
    const hit = spellHitRef.current;
    if (!view || !hit || view.state.readOnly) return;
    if (view.state.doc.sliceString(hit.from, hit.to) !== hit.word) return;
    view.dispatch({
      changes: { from: hit.from, to: hit.to, insert: replacement },
      selection: { anchor: hit.from + replacement.length },
      annotations: Transaction.userEvent.of('input.replace'),
    });
  }, []);

  const handleAddNote = useCallback(async (noteText: string, explicitRange?: { from: number; to: number }) => {
    const view = handleRef.current?.view;
    const selection = explicitRange ?? savedSel.current;
    if (!annManager || !view || !selection || !documentId) return;
    if (!(await guardRepoPermission(perms.canWriteFile(), 'add notes'))) return;

    const ytext = ydoc.getText('markdown');
    const start = Y.createRelativePositionFromTypeIndex(ytext, selection.from, -1);
    const end = Y.createRelativePositionFromTypeIndex(ytext, selection.to, -1);
    annManager.addAnnotation(
      uuid(),
      documentId,
      authorId,
      start,
      end,
      view.state.doc.sliceString(selection.from, selection.to),
      noteText,
    );
  }, [annManager, ydoc, documentId, authorId, perms]);

  return {
    containerRef, handleRef, editorView, focusMode, isReadOnly, readOnlyReason, contextMenuPos, hasSelection,
    savedSel, readOnlyCompartmentRef, spellCheckCompartmentRef, setEditorReadOnly,
    perms, settings, setContextMenuPos, setHasSelection, selToolbar, setSelToolbar,
    handleAddNote, spellHit, handleReplaceWord,
  };
}
