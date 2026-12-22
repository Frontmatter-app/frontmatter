import * as Y from 'yjs';
import { v4 as uuid } from 'uuid';
import { useDrawingStore } from '../../../drawing/drawingStore';
import { openImageLightbox } from './imageLightbox';
import { resolveImageUrl } from '../../../images/imageService';
import { showNativeContextMenu } from '../../../menu/nativeContextMenu';

export interface ImageInteractionContext {
  documentId: string | null;
  ydoc: Y.Doc | null;
  authorId: string;
  annotationManager: any | null;
}

export function showImageContextMenu(
  clientX: number,
  clientY: number,
  imageUrl: string,
  imageAlt: string,
  context: ImageInteractionContext,
  from?: number,
  to?: number,
) {
  const canAnnotate = Boolean(context.documentId);
  const canAddNote = Boolean(context.documentId && context.annotationManager && context.ydoc);

  void showNativeContextMenu([
    {
      id: 'image_view_full',
      label: 'View Full Size',
      onSelect: () => openImageLightbox(imageUrl, imageAlt),
    },
    {
      id: 'image_copy',
      label: 'Copy Image',
      onSelect: () => void copyImageToClipboard(imageUrl),
    },
    {
      id: 'image_download',
      label: 'Download Image',
      onSelect: () => void downloadImage(imageUrl, imageAlt),
    },
    (canAnnotate || canAddNote) ? { divider: true } : null,
    canAnnotate
      ? {
          id: 'image_annotate',
          label: 'Annotate Image',
          onSelect: () => {
            if (context.documentId) {
              useDrawingStore.getState().open({
                mode: 'annotate-image',
                imageUrl,
                imageAlt,
                documentId: context.documentId,
                ydoc: context.ydoc,
                sourceFrom: from,
                sourceTo: to,
              });
            }
          },
        }
      : null,
    canAddNote
      ? {
          id: 'image_add_note',
          label: 'Add Note…',
          onSelect: async () => {
            const { showPromptDialog } = await import('../../../lib/tauriDialog');
            const noteText = await showPromptDialog('Add Note', 'Write your note:');
            if (!noteText?.trim() || !context.annotationManager || !context.ydoc || !context.documentId) return;
            try {
              const ytext = context.ydoc.getText('markdown');
              const startPos = Y.createRelativePositionFromTypeIndex(ytext, from ?? 0, -1);
              const endPos = Y.createRelativePositionFromTypeIndex(ytext, to ?? 0, -1);
              context.annotationManager.addAnnotation(
                uuid(),
                context.documentId,
                context.authorId,
                startPos,
                endPos,
                `![${imageAlt || ''}](${imageUrl})`,
                noteText.trim(),
              );
            } catch (e) {
              console.error('Failed to add note to image:', e);
            }
          },
        }
      : null,
  ], { x: clientX, y: clientY });
}

async function downloadImage(imageUrl: string, imageAlt: string) {
  try {
    const resolvedUrl = resolveImageUrl(imageUrl);
    const response = await fetch(resolvedUrl);
    const blob = await response.blob();
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;

    let filename = 'download';
    if (imageUrl) {
      const cleanUrl = imageUrl.split(/[?#]/)[0];
      const parts = cleanUrl.split('/');
      const lastPart = parts[parts.length - 1];
      if (lastPart && lastPart.includes('.')) {
        filename = lastPart;
      } else {
        filename = imageAlt || 'image';
        filename = filename.replace(/[/\\?%*:|"<>]/g, '-');
        if (!filename.includes('.')) {
          filename += '.png';
        }
      }
    }
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(blobUrl);
  } catch (error) {
    console.error('[inlinePreview] downloadImage error:', error);
  }
}

async function copyImageToClipboard(imageUrl: string) {
  try {
    const resolvedUrl = resolveImageUrl(imageUrl);
    const response = await fetch(resolvedUrl);
    const blob = await response.blob();
    let pngBlob = blob;

    if (blob.type !== 'image/png' && typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0);
        const converted = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
        if (converted) pngBlob = converted;
      }
      bitmap.close?.();
    }

    if (navigator.clipboard?.write) {
      await navigator.clipboard.write([
        new ClipboardItem({ 'image/png': pngBlob }),
      ]);
    }
  } catch (error) {
    console.error('[inlinePreview] copyImage error:', error);
  }
}
