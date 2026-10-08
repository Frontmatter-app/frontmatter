import { ingestImage } from '../../images/imageService';
import type { ImageContext } from '../../images/imageTypes';

/**
 * A piece of a kernel's answer.
 *
 * Mirrors `RichOutput` in `src-tauri/src/execution/kernel.rs`; HTML has already
 * been sanitised there, at the boundary.
 */
export type RichOutput =
  | { kind: 'text'; text: string }
  | { kind: 'html'; html: string }
  | { kind: 'markdown'; markdown: string }
  | { kind: 'json'; json: string }
  | { kind: 'image'; mime: string; base64: string }
  | { kind: 'svg'; svg: string };

const EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
};

export function decodeBase64(base64: string): Uint8Array {
  // Kernels wrap base64 payloads at 76 characters, which `atob` rejects.
  const compact = base64.replace(/\s+/g, '');
  const binary = atob(compact);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function fence(language: string, body: string): string {
  // A body containing ``` would close the fence early.
  const ticks = '`'.repeat(Math.max(3, longestTickRun(body) + 1));
  return `${ticks}${language}\n${body}\n${ticks}`;
}

function longestTickRun(text: string): number {
  const runs: string[] = text.match(/`+/g) ?? [];
  return runs.reduce((longest, run) => Math.max(longest, run.length), 0);
}

/**
 * Turns what a kernel returned into the body of an `exec` block.
 *
 * Images are put through the document's own asset store rather than inlined as
 * data URIs, so a plot is a real file that git tracks and the existing asset
 * garbage collection can reason about.
 */
export async function renderKernelOutputs(
  outputs: RichOutput[],
  streams: { stdout: string; stderr: string },
  context: ImageContext | null,
): Promise<string> {
  const parts: string[] = [];

  const stdout = streams.stdout.trim();
  if (stdout) parts.push(fence('text', stdout));

  for (const output of outputs) {
    const rendered = await renderOne(output, context);
    if (rendered) parts.push(rendered);
  }

  const stderr = streams.stderr.trim();
  if (stderr) parts.push(fence('text', stderr));

  // An empty answer is still an answer; say so rather than leaving a blank.
  return parts.length > 0 ? parts.join('\n\n') : fence('text', '(no output)');
}

async function renderOne(output: RichOutput, context: ImageContext | null): Promise<string | null> {
  switch (output.kind) {
    case 'text': {
      const text = output.text.trim();
      return text ? fence('text', text) : null;
    }

    case 'json':
      return fence('json', output.json);

    case 'markdown':
      return output.markdown.trim() || null;

    case 'html':
      // Already sanitised in Rust. Markdown passes HTML through as-is.
      return output.html.trim() || null;

    case 'svg':
      return saveImage(new Blob([output.svg], { type: 'image/svg+xml' }), 'image/svg+xml', context);

    case 'image': {
      const bytes = decodeBase64(output.base64);
      return saveImage(new Blob([bytes], { type: output.mime }), output.mime, context);
    }

    default:
      return null;
  }
}

async function saveImage(
  blob: Blob,
  mime: string,
  context: ImageContext | null,
): Promise<string | null> {
  const extension = EXTENSIONS[mime] ?? 'png';

  // Without a document there is nowhere to put the file. Losing the output
  // silently would be worse than saying what happened.
  if (!context) {
    return fence('text', '[image output could not be saved: no open document]');
  }

  try {
    const result = await ingestImage(blob, context, `output.${extension}`);
    return `![Output](${result.url})`;
  } catch (e: any) {
    return fence('text', `[image output could not be saved: ${e?.message ?? String(e)}]`);
  }
}
