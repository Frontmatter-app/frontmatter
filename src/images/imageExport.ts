import { extractImageRefs, absolutePathFor } from './assetResolver';
import { toBase64 } from './assetsForCommit';
import { getExtensionFromMime } from './imageUtils';

/**
 * Replaces local image references with self-contained base64 data URIs
 * so that exported HTML and PDF documents render all images without relying
 * on local relative paths or network access.
 */
export async function prepareMarkdownForExport(markdown: string, docDir?: string): Promise<string> {
  const refs = extractImageRefs(markdown);
  if (refs.length === 0) return markdown;

  let result = markdown;
  const { readFile, exists } = await import('@tauri-apps/plugin-fs').catch(() => ({
    readFile: null,
    exists: null,
  }));

  for (const ref of refs) {
    if (ref.startsWith('data:')) continue;

    try {
      let dataUrl: string | null = null;

      // 1. Try local filesystem if plugin-fs is available
      if (readFile && exists) {
        const absPath = absolutePathFor(ref, docDir);
        if (absPath && (await exists(absPath).catch(() => false))) {
          const bytes = await readFile(absPath);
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
