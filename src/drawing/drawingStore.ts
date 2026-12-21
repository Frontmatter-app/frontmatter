import type * as Y from 'yjs';
import { create } from 'zustand';

export interface DrawingOpenOptions {
  mode: 'annotate-image' | 'new-drawing';
  imageUrl?: string;
  imageAlt?: string;
  documentId: string;
  ydoc?: Y.Doc | null;
  /** Source range of the image being annotated so save replaces the right instance. */
  sourceFrom?: number;
  sourceTo?: number;
  onSave?: (url: string) => void;
}

interface DrawingStore {
  isOpen: boolean;
  mode: 'annotate-image' | 'new-drawing';
  imageUrl: string | null;
  imageAlt: string | null;
  documentId: string | null;
  ydoc: Y.Doc | null;
  sourceFrom: number | null;
  sourceTo: number | null;
  onSave: ((url: string) => void) | null;
  open: (opts: DrawingOpenOptions) => void;
  close: () => void;
}

export const useDrawingStore = create<DrawingStore>((set) => ({
  isOpen: false,
  mode: 'new-drawing',
  imageUrl: null,
  imageAlt: null,
  documentId: null,
  ydoc: null,
  sourceFrom: null,
  sourceTo: null,
  onSave: null,
  open: (opts) =>
    set({
      isOpen: true,
      mode: opts.mode,
      imageUrl: opts.imageUrl ?? null,
      imageAlt: opts.imageAlt ?? null,
      documentId: opts.documentId,
      ydoc: opts.ydoc ?? null,
      sourceFrom: opts.sourceFrom ?? null,
      sourceTo: opts.sourceTo ?? null,
      onSave: opts.onSave ?? null,
    }),
  close: () =>
    set({
      isOpen: false,
      mode: 'new-drawing',
      imageUrl: null,
      imageAlt: null,
      documentId: null,
      ydoc: null,
      sourceFrom: null,
      sourceTo: null,
      onSave: null,
    }),
}));
