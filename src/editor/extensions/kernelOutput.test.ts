import { beforeEach, describe, expect, it, vi } from 'vitest';

const ingestImage = vi.fn();
vi.mock('../../images/imageService', () => ({
  ingestImage: (...args: any[]) => ingestImage(...args),
}));

import { decodeBase64, renderKernelOutputs, type RichOutput } from './kernelOutput';
import { scanMarkers } from './shared/transclusionUtils';

const CONTEXT = { documentId: 'doc-1', docDir: '/ws/notes' };
const NO_STREAMS = { stdout: '', stderr: '' };

beforeEach(() => {
  ingestImage.mockReset();
  ingestImage.mockResolvedValue({ url: './imgs/output-abc123.png', isExternal: false });
});

describe('decodeBase64', () => {
  it('decodes a payload', () => {
    expect(Array.from(decodeBase64(btoa('hi')))).toEqual([104, 105]);
  });

  it('tolerates the line wrapping kernels apply', () => {
    // Jupyter wraps base64 at 76 characters; `atob` rejects the newlines.
    const wrapped = `${btoa('hi').slice(0, 2)}\n${btoa('hi').slice(2)}`;
    expect(Array.from(decodeBase64(wrapped))).toEqual([104, 105]);
  });
});

describe('renderKernelOutputs', () => {
  it('renders stdout as a text fence', async () => {
    const body = await renderKernelOutputs([], { stdout: 'hello', stderr: '' }, CONTEXT);
    expect(body).toBe('```text\nhello\n```');
  });

  it('puts stderr after any output, so the result is read first', async () => {
    const body = await renderKernelOutputs(
      [{ kind: 'text', text: '42' }],
      { stdout: 'progress', stderr: 'a warning' },
      CONTEXT,
    );

    expect(body.indexOf('progress')).toBeLessThan(body.indexOf('42'));
    expect(body.indexOf('42')).toBeLessThan(body.indexOf('a warning'));
  });

  it('says so rather than producing nothing when a run is silent', async () => {
    expect(await renderKernelOutputs([], NO_STREAMS, CONTEXT)).toContain('(no output)');
  });

  it('renders JSON in its own fence', async () => {
    const body = await renderKernelOutputs([{ kind: 'json', json: '{"a":1}' }], NO_STREAMS, CONTEXT);
    expect(body).toBe('```json\n{"a":1}\n```');
  });

  it('passes markdown and sanitised html through unfenced', async () => {
    const outputs: RichOutput[] = [
      { kind: 'markdown', markdown: '## Result' },
      { kind: 'html', html: '<b>bold</b>' },
    ];

    const body = await renderKernelOutputs(outputs, NO_STREAMS, CONTEXT);

    expect(body).toContain('## Result');
    expect(body).toContain('<b>bold</b>');
    expect(body).not.toContain('```');
  });

  it('lengthens the fence when output contains backticks', async () => {
    // A naive three-tick fence would be closed early by the content.
    const body = await renderKernelOutputs(
      [],
      { stdout: 'here is ``` a fence', stderr: '' },
      CONTEXT,
    );

    expect(body.startsWith('````text')).toBe(true);
    expect(body.endsWith('````')).toBe(true);
  });

  it('produces a body that still parses as one transclusion block', async () => {
    const body = await renderKernelOutputs(
      [],
      { stdout: 'x = ```y```', stderr: '' },
      CONTEXT,
    );
    const document = `<!-- exec: demo -->\n${body}\n<!-- /exec -->`;

    const { ranges, unclosed } = scanMarkers(document);
    expect(unclosed).toEqual([]);
    expect(ranges).toHaveLength(1);
  });

  it('saves an image through the document asset store and links to it', async () => {
    const body = await renderKernelOutputs(
      [{ kind: 'image', mime: 'image/png', base64: btoa('pngbytes') }],
      NO_STREAMS,
      CONTEXT,
    );

    expect(ingestImage).toHaveBeenCalledOnce();
    const [blob, context, name] = ingestImage.mock.calls[0];
    expect(blob.type).toBe('image/png');
    expect(context).toBe(CONTEXT);
    expect(name).toBe('output.png');
    // A real file the asset GC and commit logic already understand, not a data URI.
    expect(body).toBe('![Output](./imgs/output-abc123.png)');
  });

  it('saves an svg as an asset too', async () => {
    ingestImage.mockResolvedValue({ url: './imgs/output-def.svg', isExternal: false });

    await renderKernelOutputs([{ kind: 'svg', svg: '<svg/>' }], NO_STREAMS, CONTEXT);

    expect(ingestImage.mock.calls[0][0].type).toBe('image/svg+xml');
    expect(ingestImage.mock.calls[0][2]).toBe('output.svg');
  });

  it('reports an image it could not save instead of dropping it', async () => {
    ingestImage.mockRejectedValue(new Error('disk full'));

    const body = await renderKernelOutputs(
      [{ kind: 'image', mime: 'image/png', base64: btoa('x') }],
      NO_STREAMS,
      CONTEXT,
    );

    expect(body).toContain('could not be saved');
    expect(body).toContain('disk full');
  });

  it('reports rather than throws when there is no document to save into', async () => {
    const body = await renderKernelOutputs(
      [{ kind: 'image', mime: 'image/png', base64: btoa('x') }],
      NO_STREAMS,
      null,
    );

    expect(ingestImage).not.toHaveBeenCalled();
    expect(body).toContain('no open document');
  });

  it('keeps several outputs in the order the kernel produced them', async () => {
    ingestImage.mockResolvedValue({ url: './imgs/plot.png', isExternal: false });

    const body = await renderKernelOutputs(
      [
        { kind: 'text', text: 'first' },
        { kind: 'image', mime: 'image/png', base64: btoa('x') },
        { kind: 'json', json: '{"last":true}' },
      ],
      NO_STREAMS,
      CONTEXT,
    );

    expect(body.indexOf('first')).toBeLessThan(body.indexOf('plot.png'));
    expect(body.indexOf('plot.png')).toBeLessThan(body.indexOf('"last"'));
  });
});
