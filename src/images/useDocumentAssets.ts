import { useEffect } from 'react';
import type * as Y from 'yjs';
import type { EditorView } from '@codemirror/view';
import { extractImageRefs, prepareAssets, setImageBaseDir } from './assetResolver';
import { refreshInlinePreviewEffect } from '../editor/extensions/inlinePreview/settingsRefresh';
import { docMetaField } from '../editor/extensions/inlinePreview/markdownAnalysis';
import type { ImageContext } from './imageTypes';

/**
 * Resolves a document's images and re-renders when the answers arrive.
 *
 * The image widgets are synchronous — they cannot await a permission check or a
 * disk lookup — so resolution happens here instead, and the editor is asked to
 * re-render once it has something better to show.
 *
 * Re-runs as the document changes, which is what makes a co-author's paste
 * appear: the reference arrives through the CRDT, this notices a reference it
 * cannot resolve, and the bytes are fetched from the room. The interval covers
 * the case where the reference arrived while the sender was still uploading.
 */
export function useDocumentAssets(
  ydoc: Y.Doc | null,
  view: EditorView | null,
  context: ImageContext | null,
) {
  const docDir = context?.docDir ?? '';
  const documentId = context?.documentId ?? '';

  useEffect(() => {
    setImageBaseDir(docDir);
  }, [docDir]);

  useEffect(() => {
    if (!ydoc || !documentId) return;
    let active = true;

    const run = async () => {
      const meta = view?.dom.isConnected ? view.state.field(docMetaField, false) : undefined;
      const refs = meta
        ? Array.from(new Set(meta.blockImages.map((img) => img.url)))
        : extractImageRefs(ydoc.getText('markdown').toString());
      if (refs.length === 0) return;
      const changed = await prepareAssets(refs, { documentId, docDir });
      // Only redraw when something actually resolved, so this cannot loop.
      if (changed && active && view?.dom.isConnected) {
        view.dispatch({ effects: refreshInlinePreviewEffect.of(undefined) });
      }
    };

    void run();

    // Debounced: typing a paragraph should not re-scan on every keystroke, but
    // an image pasted mid-session still resolves without reopening the file.
    let timer: any;
    const observer = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void run(), 400);
    };
    const ytext = ydoc.getText('markdown');
    ytext.observe(observer);

    // Presigned URLs expire; refresh well before the window closes.
    const interval = setInterval(() => void run(), 15 * 60 * 1000);

    return () => {
      active = false;
      clearTimeout(timer);
      clearInterval(interval);
      ytext.unobserve(observer);
    };
  }, [ydoc, view, documentId, docDir]);
}
