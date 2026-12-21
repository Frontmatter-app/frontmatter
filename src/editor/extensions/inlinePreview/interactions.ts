import { Facet } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { normalizeMarkdownUrl } from './markdown';
import { resolveImageUrl } from '../../../images/imageService';
import {
  showImageContextMenu,
  type ImageInteractionContext,
} from './imageContextMenu';
import { openImageLightbox } from './imageLightbox';

export type { ImageInteractionContext };

const DEFAULT_IMAGE_CONTEXT: ImageInteractionContext = {
  documentId: null,
  ydoc: null,
  authorId: '',
  annotationManager: null,
};

/**
 * Per-editor context for image actions (annotate, add note) so multiple views
 * never stomp on shared module-level globals.
 */
export const imageInteractionFacet = Facet.define<ImageInteractionContext, ImageInteractionContext>({
  combine: (values) => values[values.length - 1] ?? DEFAULT_IMAGE_CONTEXT,
});

function isSafePreviewUrl(rawUrl: string) {
  return normalizeMarkdownUrl(rawUrl) !== '';
}

async function openPreviewUrl(rawUrl: string) {
  if (!isSafePreviewUrl(rawUrl)) return;

  const resolvedUrl = resolveImageUrl(normalizeMarkdownUrl(rawUrl));
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('open_browser_url', { url: resolvedUrl });
  } catch {
    window.open(resolvedUrl, '_blank', 'noopener,noreferrer');
  }
}

function findElement(target: EventTarget | null, selector: string) {
  return target instanceof Element ? target.closest<HTMLElement>(selector) : null;
}

function getStage(view: EditorView): string | null {
  const el = view.dom.closest('[data-stage]');
  return el?.getAttribute('data-stage') ?? null;
}

export const inlinePreviewInteractions = EditorView.domEventHandlers({
  mousedown(event, view) {
    const image = findElement(event.target, '[data-inline-preview-image]');
    if (image?.dataset.imageUrl && image.dataset.sourceFrom) {
      event.preventDefault();
      event.stopPropagation();

      const pos = Number(image.dataset.sourceFrom);
      view.dispatch({
        selection: { anchor: pos, head: pos },
        scrollIntoView: true,
      });
      view.focus();
      return true;
    }

    const checkbox = findElement(event.target, '.cm-task-preview-checkbox');
    if (checkbox) {
      event.preventDefault();
      event.stopPropagation();

      const sourceFrom = checkbox.dataset.sourceFrom;
      if (sourceFrom) {
        const from = Number(sourceFrom);
        const marker = view.state.doc.sliceString(from, from + 3);
        if (/^\[[ xX]\]$/.test(marker)) {
          const checked = marker[1] !== ' ';
          view.dispatch({
            changes: { from: from + 1, to: from + 2, insert: checked ? ' ' : 'x' },
            selection: { anchor: from, head: from },
          });
        }
      }
      view.focus();
      return true;
    }

    const blockPreview = findElement(event.target, '[data-is-block-preview]');
    if (blockPreview && blockPreview.dataset.sourceFrom) {
      const pos = Number(blockPreview.dataset.sourceFrom);
      view.dispatch({
        selection: { anchor: pos, head: pos },
        scrollIntoView: true,
      });
      view.focus();
      return true;
    }

    return false;
  },

  click(event) {
    const link = findElement(event.target, 'a[data-inline-preview-link]');
    if (!link) return false;

    if ((event.metaKey || event.ctrlKey) && link.dataset.inlinePreviewLink) {
      event.preventDefault();
      event.stopPropagation();
      void openPreviewUrl(link.dataset.inlinePreviewLink);
      return true;
    }

    return false;
  },

  dblclick(event) {
    const image = findElement(event.target, '[data-inline-preview-image]');
    if (!image?.dataset.imageUrl) return false;

    event.preventDefault();
    event.stopPropagation();
    openImageLightbox(image.dataset.imageUrl, image.dataset.imageAlt);
    return true;
  },

  contextmenu(event, view) {
    const image = findElement(event.target, '[data-inline-preview-image]');
    if (!image?.dataset.imageUrl) return false;

    const stage = getStage(view);
    if (stage !== 'revise' && stage !== 'write') return false;

    event.preventDefault();
    event.stopPropagation();
    const from = image.dataset.sourceFrom !== undefined ? Number(image.dataset.sourceFrom) : undefined;
    const to = image.dataset.sourceTo !== undefined ? Number(image.dataset.sourceTo) : undefined;
    const context = view.state.facet(imageInteractionFacet);
    showImageContextMenu(event.clientX, event.clientY, image.dataset.imageUrl, image.dataset.imageAlt || '', context, from, to);
    return true;
  },
});
