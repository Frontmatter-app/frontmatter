import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Excalidraw, MainMenu, exportToBlob, CaptureUpdateAction } from '@excalidraw/excalidraw';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import * as Y from 'yjs';
import * as awarenessProtocol from 'y-protocols/awareness';
import { registry } from '../yjs/DocumentRegistry';
import { useExcalidrawStore } from './excalidrawStore';
import { loadImageIntoScene, exportAndSaveImage, clearSceneState, getContextFromDocumentId } from './excalidrawService';
import { clearBlocker } from './sceneGuards';
import { useExcalidrawSync } from './excalidrawYjsSync';
import { useDrawingSession } from './useDrawingSession';
import { writeDrawingLocally } from './drawingRegistry';
import { drawingSlug, readSceneFromDoc } from './drawingFile';
import { useWorkspace } from '../workspace/WorkspaceProvider';
import { DsSelect } from '../design/components';
import { showNativePrompt } from '../components/PromptDialog';
import { importToAssets, saveAnnotatedImage } from '../images/imageService';
import type { ImageContext } from '../images/imageTypes';
import { getCurrentUser } from "../auth/session";
import { useSyncStatusStore } from '../cloud/syncStatusStore';

/** Sentinel for the picker's "create one" entry, which no slug can collide with. */
const NEW_DRAWING = ' new';


function SyncBridge({ api, ydoc, awareness, documentId, imageContext }: {
  api: ExcalidrawImperativeAPI; ydoc: Y.Doc; awareness: awarenessProtocol.Awareness;
  documentId: string; imageContext: ImageContext | null;
}) {
  useExcalidrawSync({ ydoc, awareness, excalidrawAPI: api, isCollaborating: true, documentId, imageContext });
  return null;
}

export function ExcalidrawModal() {
  const { isOpen, mode, imageUrl, imageAlt, documentId, sourceFrom, close } = useExcalidrawStore();
  const { workspacePath, documents, currentDocumentId } = useWorkspace();
  const currentDoc = documents.find((d) => d.id === (documentId ?? currentDocumentId));

  // Which drawing beside this document is open. Defaults to one named after the
  // document, so "new drawing" on a document you have drawn on before reopens
  // that drawing rather than silently starting a second one.
  const [slug, setSlug] = useState<string | null>(null);
  useEffect(() => {
    if (!isOpen || mode !== 'new-drawing') return;
    const name = currentDoc?.file_path?.split('/').pop()?.replace(/\.[^.]+$/, '') ?? 'drawing';
    setSlug((current) => current ?? drawingSlug(name));
  }, [isOpen, mode, currentDoc?.file_path]);
  useEffect(() => {
    if (!isOpen) setSlug(null);
  }, [isOpen]);

  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [ydoc, setYdoc] = useState<Y.Doc | null>(null);
  const [awareness, setAwareness] = useState<awarenessProtocol.Awareness | null>(null);
  const [hasRemoteCollab, setHasRemoteCollab] = useState(false);
  const [saving, setSaving] = useState(false);
  // A failed save used to be logged and then closed over anyway, which threw
  // away whatever had just been drawn with no sign that anything went wrong.
  // The canvas is the only copy of that work until the save succeeds.
  const [saveError, setSaveError] = useState<string | null>(null);
  const loading = useRef(false);

  /**
   * Where scene images are written and which room they are offered to.
   *
   * Built from the *document's* path, not from the canvas document. A drawing
   * has a Yjs document of its own now, with no `meta.file_path` in it, so
   * reading the context off the canvas gave no directory at all — and an image
   * pasted into a drawing would have had nowhere on disk to go.
   */
  const sceneImageContext = useMemo<ImageContext | null>(() => {
    const target = documentId ?? currentDocumentId;
    if (!target) return null;
    return getContextFromDocumentId(target, currentDoc?.file_path ?? undefined);
  }, [documentId, currentDocumentId, currentDoc?.file_path]);

  /**
   * Which canvas this modal is editing.
   *
   * The two modes are genuinely different documents, and treating them as one
   * was the cause of the worst bug in this file. **Annotating an image is
   * personal and transient**: it takes one picture, marks it up, and produces a
   * new asset. It used to run on the open *document's* shared scene and clear
   * it first — so opening the annotator deleted every co-author's drawing, for
   * everyone, before it had drawn anything. It now gets a scratch document that
   * nobody else can see.
   *
   * **A drawing is a file**, with its own path, its own room, and its own
   * lifetime. `useDrawingSession` opens it.
   */
  const isAnnotating = mode === 'annotate-image';

  const session = useDrawingSession({
    enabled: isOpen && !isAnnotating,
    workspacePath,
    filePath: currentDoc?.file_path,
    slug,
  });

  /**
   * Whether this canvas accepts drawing.
   *
   * The room's grant is the authority, because it is what the server enforces:
   * a read-only peer could otherwise draw freely and watch every stroke be
   * dropped, which reads as the canvas being broken rather than as a permission
   * they do not have.
   *
   * Annotating is never read-only. That canvas is a scratch document of this
   * person's own and its output is a new asset, not a change to anybody's
   * repository.
   */
  const isReadOnly =
    !isAnnotating && session.handle?.provider?.credentials()?.access === 'read';

  useEffect(() => {
    if (!isOpen) return;

    if (isAnnotating) {
      // Private to this modal, destroyed with it. No room, no peers, nothing
      // anybody else can lose.
      const scratch = new Y.Doc();
      setYdoc(scratch);
      setAwareness(new awarenessProtocol.Awareness(scratch));
      setHasRemoteCollab(false);
      return () => {
        setYdoc(null);
        setAwareness(null);
        loading.current = false;
        scratch.destroy();
      };
    }

    const handle = session.handle;
    if (!handle) {
      setYdoc(null);
      setAwareness(null);
      setHasRemoteCollab(false);
      return;
    }

    setYdoc(handle.doc);
    setAwareness(handle.awareness);
    setHasRemoteCollab(handle.provider !== null);
    return () => {
      setYdoc(null);
      setAwareness(null);
      setHasRemoteCollab(false);
      loading.current = false;
    };
  }, [isOpen, isAnnotating, session.handle]);

  useEffect(() => {
    if (!api || mode !== 'annotate-image' || !imageUrl || !ydoc) return;
    loading.current = true;
    // Safe now, and only now: this is the scratch document above, which nobody
    // else is attached to.
    clearSceneState(ydoc);
    api.updateScene({ elements: [], captureUpdate: CaptureUpdateAction.NEVER });
    (async () => {
      try {
        if (!sceneImageContext) throw new Error('This document has nowhere to keep images yet.');
        const imported = await importToAssets(imageUrl, sceneImageContext);
        const { convertFileSrc } = await import('@tauri-apps/api/core');
        const assetUrl = imported.localPath ? convertFileSrc(imported.localPath) : imported.url;
        await loadImageIntoScene(api, assetUrl);
      } catch (err) { console.error('[ExcalidrawModal] Failed to load image:', err); }
    })();
  }, [api, mode, imageUrl, ydoc]);

  const handleSave = useCallback(async () => {
    if (!api || !ydoc) return;
    setSaving(true);
    setSaveError(null);
    try {
      const ctx = sceneImageContext;
      if (!ctx) throw new Error('This document has nowhere to keep drawings yet; save it first.');

      if (mode === 'new-drawing' && !imageUrl) {
        const blob = await exportToBlob({
          elements: api.getSceneElements() as any,
          appState: api.getAppState(),
          files: api.getFiles(),
          mimeType: 'image/png',
        });
        const result = await saveAnnotatedImage(blob, slug ?? 'drawing', ctx);

        // The source, beside the rendering. The markdown points at the image so
        // the document displays for a reader with no Excalidraw; the
        // `.excalidraw` is what makes the drawing openable again, and what
        // turns a change to it into a readable diff. Both are picked up by the
        // ordinary commit path.
        await writeDrawingLocally(ctx.docDir, slug ?? 'drawing', readSceneFromDoc(ydoc));

        useExcalidrawStore.getState().onSave?.(result.url);
        setSaving(false); setApi(null); close();
        return;
      }

      if (!imageUrl) { setSaving(false); return; }
      const text = ydoc.getText('markdown');
      const newUrl = await exportAndSaveImage(api, imageUrl, imageAlt, ctx);

      // Splice just the URL. This used to delete the entire document and
      // reinsert it, which destroyed any concurrent edit and invalidated every
      // relative position in the document — annotation and suggestion anchors
      // included.
      const current = text.toString();
      const needle = `(${imageUrl})`;
      // Prefer the range the user actually clicked; fall back to a search when
      // the document has shifted since the menu opened.
      const searchFrom = typeof sourceFrom === 'number' ? Math.max(0, sourceFrom) : 0;
      let index = current.indexOf(needle, searchFrom);
      if (index === -1) index = current.indexOf(needle);

      if (index !== -1 && newUrl !== imageUrl) {
        ydoc.transact(() => {
          text.delete(index + 1, imageUrl.length);
          text.insert(index + 1, newUrl);
        }, 'annotate-image');
      }
    } catch (err) {
      // Deliberately does not close. The drawing exists nowhere but this
      // canvas until the save succeeds, so closing on a failure destroys it —
      // and the previous version did exactly that, quietly.
      console.error('[ExcalidrawModal] Save failed:', err);
      setSaving(false);
      setSaveError(
        err instanceof Error
          ? `Could not save this drawing: ${err.message}`
          : 'Could not save this drawing. It is still here — try again.',
      );
      return;
    }
    setSaving(false);
    setApi(null);
    close();
  }, [api, imageUrl, imageAlt, ydoc, close, mode, sourceFrom, documentId]);

  const handleRevert = useCallback(() => {
    if (!ydoc) return;

    // The scene is shared, so this is not a personal undo — it deletes what
    // everybody else has drawn, for everybody. Refused rather than confirmed:
    // there is no version of "yes, delete my co-authors' work" worth offering
    // behind a button labelled Revert.
    const peers = registry.getProvider(documentId || '')?.peers().length ?? 0;
    const blocker = clearBlocker(peers);
    if (blocker) {
      setSaveError(blocker);
      return;
    }

    clearSceneState(ydoc);
    if (api) (api as any).updateScene({ elements: [], captureUpdate: CaptureUpdateAction.NEVER });
    loading.current = false; setApi(null); close();
  }, [ydoc, api, close, documentId]);

  if (!isOpen) return null;

  const ov = { position: 'fixed' as const, inset: 0, zIndex: 60, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,0.5)', backdropFilter: 'blur(2px)' };
  const pnl = { display: 'flex', flexDirection: 'column' as const, width: '90vw', maxWidth: 1100, height: '85vh', maxHeight: 800, background: 'var(--editor-secondary-bg, #1e1e2e)', borderRadius: 12, boxShadow: '0 24px 80px rgba(0,0,0,0.35)', border: '1px solid rgba(128,128,128,0.15)' };
  const hdr = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 16px', borderBottom: '1px solid rgba(128,128,128,0.2)', background: 'var(--editor-bg-color, #2e2e3e)', flexShrink: 0 };
  const tit = { fontWeight: 600, fontSize: 14, color: 'var(--editor-text-color, #e0e0e0)' };
  const bdg = { fontSize: 11, opacity: 0.6, color: 'var(--editor-text-color, #e0e0e0)' };
  const rvt = { padding: '6px 12px', borderRadius: 8, border: '1px solid rgba(255,80,80,0.4)', background: 'transparent', color: '#ff6666', cursor: 'pointer', fontSize: 12, fontWeight: 500 };
  const ccl = { padding: '6px 16px', borderRadius: 8, border: '1px solid rgba(128,128,128,0.3)', background: 'transparent', color: 'var(--editor-text-color, #e0e0e0)', cursor: 'pointer', fontSize: 13, fontWeight: 500 };
  const svb = { padding: '6px 16px', borderRadius: 8, border: 'none', background: '#4a6cf7', color: '#fff', cursor: 'pointer', fontSize: 13, fontWeight: 500 };

  return createPortal(
    <div onClick={() => { setApi(null); loading.current = false; close(); }} style={ov}>
      <div onClick={(e) => e.stopPropagation()} style={pnl}>
        <div style={hdr}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={tit}>{isAnnotating ? 'Annotate Image' : 'Drawing'}</span>

            {/* Named, and therefore listable and reopenable. A drawing is a
                file beside the document now, so a document can have several
                and this is how you get between them. */}
            {!isAnnotating && (
              <DsSelect
                aria-label="Which drawing"
                value={slug ?? ''}
                style={{ maxWidth: 220 }}
                onChange={(event) => {
                  const chosen = event.target.value;
                  if (chosen !== NEW_DRAWING) {
                    setSlug(chosen);
                    return;
                  }
                  void (async () => {
                    const name = await showNativePrompt(
                      'New drawing',
                      'Name this drawing',
                      '',
                      'Create',
                    );
                    if (name) setSlug(drawingSlug(name));
                  })();
                }}
              >
                {slug && !session.drawings.some((d) => d.slug === slug) && (
                  <option value={slug}>{slug} (new)</option>
                )}
                {session.drawings.map((drawing) => (
                  <option key={drawing.slug} value={drawing.slug}>
                    {drawing.slug}
                  </option>
                ))}
                <option value={NEW_DRAWING}>New drawing…</option>
              </DsSelect>
            )}

            {hasRemoteCollab && <span style={bdg}>● Live</span>}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={handleRevert} style={rvt}>Revert</button>
            <button onClick={() => { setApi(null); loading.current = false; close(); }} style={ccl}>Cancel</button>
            <button onClick={handleSave} disabled={saving} style={{ ...svb, opacity: saving ? 0.6 : 1 }}>{saving ? 'Saving...' : 'Save'}</button>
          </div>
        </div>
        {saveError && (
          <div
            role="alert"
            style={{
              padding: '8px 16px',
              fontSize: 12,
              color: '#ff9a9a',
              background: 'rgba(255,80,80,0.08)',
              borderBottom: '1px solid rgba(255,80,80,0.25)',
              flexShrink: 0,
            }}
          >
            {saveError}
          </div>
        )}
        <div style={{ flex: 1, minHeight: 0 }}>
          <Excalidraw
            excalidrawAPI={setApi}
            isCollaborating={hasRemoteCollab}
            // A read-only peer could draw freely and watch the server drop
            // every stroke, which reads as the canvas being broken rather than
            // as a permission they do not have. The editor has said this for a
            // while; the canvas had not.
            viewModeEnabled={isReadOnly}
            onPointerUpdate={(p) => { if (awareness) awareness.setLocalStateField('pointer', { x: p.pointer.x, y: p.pointer.y }); }}
            UIOptions={{ canvasActions: { changeViewBackgroundColor: true, clearCanvas: true, export: false, loadScene: false, saveToActiveFile: false, saveAsImage: false }, tools: { image: true } }}>
            <MainMenu>
              <MainMenu.DefaultItems.SearchMenu /><MainMenu.DefaultItems.CommandPalette />
              <MainMenu.DefaultItems.ClearCanvas /><MainMenu.DefaultItems.ToggleTheme />
              <MainMenu.DefaultItems.ChangeCanvasBackground /><MainMenu.Separator />
              <MainMenu.DefaultItems.SaveAsImage />
            </MainMenu>
          </Excalidraw>
        </div>
        {api && ydoc && awareness && (
          <SyncBridge
            api={api}
            ydoc={ydoc}
            awareness={awareness}
            documentId={documentId || ''}
            imageContext={sceneImageContext}
          />
        )}
      </div>
    </div>, document.body,
  );
}
