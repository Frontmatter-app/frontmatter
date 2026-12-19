import type * as Y from 'yjs';
import type { ImageContext } from './imageTypes';

/**
 * Where a document's images live, derived from the document itself.
 *
 * These two helpers used to sit in `excalidrawService`, which meant anything
 * needing an image context imported the whole Excalidraw dependency chain to
 * get four lines of path arithmetic. They belong with the image code they
 * describe.
 */
export function getContextFromYdoc(ydoc: Y.Doc, uid?: string): ImageContext {
  const filePath = ydoc.getMap('meta').get('file_path') as string | undefined;
  return {
    docDir: dirOf(filePath),
    documentId: ydoc.guid,
    uid,
  };
}

export function getContextFromDocumentId(
  documentId: string,
  filePath?: string,
  uid?: string,
): ImageContext {
  return { docDir: dirOf(filePath), documentId, uid };
}

export function dirOf(filePath?: string): string | undefined {
  if (!filePath) return undefined;
  const normalized = filePath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  if (idx === -1) return '.';
  const dir = normalized.substring(0, idx);
  return dir || '/';
}

