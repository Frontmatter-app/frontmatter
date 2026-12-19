import * as Y from 'yjs';
import { useExcalidrawStore } from '../../../excalidraw/excalidrawStore';
import { openImageLightbox } from './imageLightbox';
import { resolveImageUrl } from '../../../images/imageService';
import { showNativeContextMenu } from '../../../menu/nativeContextMenu';

let _currentDocumentId: string | null = null;
let _annManager: any = null;
let _authorId: string = '';
let _ydoc: any = null;

export function setCurrentExcalidrawDocumentId(id: string | null) {
  _currentDocumentId = id;
}
export function setImageAnnotationManager(mgr: any) { _annManager = mgr; }
export function setImageAuthorId(id: string) { _authorId = id; }
export function setImageYdoc(doc: any) { _ydoc = doc; }

function renderNoteInput(menu: HTMLDivElement, imageUrl: string, imageAlt: string, from: number, to: number, close: () => void) {
  menu.innerHTML = '';
  menu.style.width = '260px';
  menu.style.padding = '0';

  const header = document.createElement('div');
  header.style.cssText = 'display:flex;align-items:center;gap:8px;padding:10px 14px 0;font-size:13px;font-weight:600;color:var(--editor-text-color)';
  header.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="opacity:0.75;flex-shrink:0"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg><span>Add Note</span>`;
  menu.appendChild(header);

  const textarea = document.createElement('textarea');
  textarea.placeholder = 'Write your note...';
  textarea.style.cssText = 'width:calc(100% - 28px);margin:10px 14px 8px;padding:8px 10px;border-radius:8px;border:1px solid var(--editor-border);background:var(--editor-accent-bg);color:var(--editor-text-color);font-size:13px;font-family:inherit;resize:none;outline:none;min-height:72px';
  textarea.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) saveBtn.click();
    if (e.key === 'Escape') { close(); return; }
  });
  setTimeout(() => textarea.focus(), 50);
  menu.appendChild(textarea);

  const btnRow = document.createElement('div');
  btnRow.style.cssText = 'display:flex;gap:6px;justify-content:flex-end;padding:0 14px 10px';

  const cancelBtn = document.createElement('button');
  cancelBtn.textContent = 'Cancel';
  cancelBtn.style.cssText = 'padding:5px 12px;border-radius:8px;border:1px solid var(--editor-border);background:transparent;color:var(--editor-text-color);cursor:pointer;font-size:12px;font-weight:500';
  cancelBtn.addEventListener('click', close);
  btnRow.appendChild(cancelBtn);

  const saveBtn = document.createElement('button');
  saveBtn.textContent = 'Save';
  saveBtn.style.cssText = 'padding:5px 16px;border-radius:8px;border:none;background:var(--editor-info);color:#fff;cursor:pointer;font-size:12px;font-weight:500';
  saveBtn.addEventListener('click', async () => {
    const noteText = textarea.value.trim();
    if (!noteText || !_annManager || !_ydoc) { close(); return; }
    try {
      const ytext = _ydoc.getText('markdown');
      const startPos = Y.createRelativePositionFromTypeIndex(ytext, from, -1);
      const endPos = Y.createRelativePositionFromTypeIndex(ytext, to, -1);
      _annManager.addAnnotation(
        Math.random().toString(36).substring(2, 9),
        _currentDocumentId,
        _authorId,
        startPos,
        endPos,
        `![${imageAlt || ''}](${imageUrl})`,
        noteText,
      );
    } catch (e) {
      console.error('[Image Note] Failed to save:', e);
    }
    close();
  });
  btnRow.appendChild(saveBtn);
  menu.appendChild(btnRow);

  const rect = menu.getBoundingClientRect();
  let x = rect.left;
  let y = rect.top;
  if (x + 260 > window.innerWidth - 8) x = window.innerWidth - 268;
  if (y + rect.height > window.innerHeight - 8) y = window.innerHeight - rect.height - 8;
  menu.style.left = `${Math.max(8, x)}px`;
  menu.style.top = `${Math.max(8, y)}px`;
}

export function showImageContextMenu(clientX: number, clientY: number, imageUrl: string, imageAlt: string, from?: number, to?: number) {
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
    { divider: true },
    {
      id: 'image_annotate',
      label: 'Annotate Image',
      onSelect: () => {
        if (_currentDocumentId) {
          useExcalidrawStore.getState().open({
            mode: 'annotate-image',
            imageUrl,
            imageAlt,
            documentId: _currentDocumentId,
            sourceFrom: from,
            sourceTo: to,
          });
        }
      },
    },
    {
      id: 'image_add_note',
      label: 'Add Note...',
      onSelect: async () => {
        const { showPromptDialog } = await import('../../../lib/tauriDialog');
        const noteText = await showPromptDialog('Add Note', 'Write your note:');
        if (!noteText?.trim() || !_annManager || !_ydoc) return;
        try {
          const ytext = _ydoc.getText('markdown');
          const startPos = Y.createRelativePositionFromTypeIndex(ytext, from ?? 0, -1);
          const endPos = Y.createRelativePositionFromTypeIndex(ytext, to ?? 0, -1);
          _annManager.addAnnotation(
            Math.random().toString(36).substring(2, 9),
            _currentDocumentId,
            _authorId,
            startPos,
            endPos,
            noteText.trim(),
            'image',
            imageUrl,
          );
        } catch (e) {
          console.error('Failed to add note to image:', e);
        }
      },
    },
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

