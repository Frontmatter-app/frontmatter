import { extractImageRefs, absolutePathFor } from './assetResolver';

function toBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + CHUNK));
  }
  return btoa(binary);
}

/**
 * Replaces local image references with self-contained base64 data URIs
 * so that exported HTML and PDF documents render all images without relying
 * on local relative paths or network access.
 */
export async function prepareMarkdownForExport(markdown: string, docDir?: string): Promise<string> {
  const refs = extractImageRefs(markdown);
  if (refs.length === 0) return markdown;

  let result = markdown;
  const invoke = await import('../filesystem/tauriCommands')
    .then((m) => m.invoke)
    .catch(() => null);

  for (const ref of refs) {
    if (ref.startsWith('data:')) continue;

    try {
      let dataUrl: string | null = null;

      // 1. Try local filesystem via workspace-scoped IPC
      if (invoke) {
        const absPath = absolutePathFor(ref, docDir);
        if (absPath && (await invoke('asset_exists', { path: absPath }).catch(() => false))) {
          const bytes = new Uint8Array(await invoke('asset_read_bytes', { path: absPath }));
          const ext = absPath.split('.').pop()?.toLowerCase() || 'png';
          const mime = ext === 'svg' ? 'image/svg+xml' : ext === 'webp' ? 'image/webp' : ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : 'image/png';
          dataUrl = `data:${mime};base64,${toBase64(bytes)}`;
        }
      }

      // 2. Fall back to fetch (works for asset://, blob:, or remote URLs)
      if (!dataUrl && (ref.startsWith('http://') || ref.startsWith('https://') || ref.startsWith('asset:'))) {
        const response = await fetch(ref).catch(() => null);
        if (response && response.ok) {
          const blob = await response.blob();
          const buffer = new Uint8Array(await blob.arrayBuffer());
          dataUrl = `data:${blob.type || 'image/png'};base64,${toBase64(buffer)}`;
        }
      }

      if (dataUrl) {
        // Replace exact reference URL in markdown parentheses
        const needle = `(${ref})`;
        const replacement = `(${dataUrl})`;
        result = result.split(needle).join(replacement);
      }
    } catch (err) {
      console.warn('[imageExport] Failed to embed image for export:', ref, err);
    }
  }

  return result;
}
