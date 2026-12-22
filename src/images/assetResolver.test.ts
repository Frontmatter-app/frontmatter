import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({
  convertFileSrc: (path: string) => `asset://localhost/${encodeURIComponent(path)}`,
}));

const existingFiles = new Set<string>();
vi.mock('../filesystem/tauriCommands', () => ({
  invoke: async (cmd: string, args: { path: string }) => {
    if (cmd === 'asset_exists') return existingFiles.has(args.path);
    return null;
  },
}));

const cached = new Map<string, string>();
const cacheAsset = vi.fn(async (digest: string, extension: string) => {
  const path = `/cache/${digest}.${extension}`;
  cached.set(digest, path);
  return path;
});
vi.mock('./assetCache', () => ({
  cachedAssetPath: async (digest: string) => cached.get(digest) ?? null,
  cacheAsset: (...args: any[]) => cacheAsset(...(args as [string, string])),
}));

const fetchAsset = vi.fn();
vi.mock('./assetClient', () => ({
  DIGEST_LENGTH: 16,
  fetchAsset: (...args: unknown[]) => fetchAsset(...args),
}));

import {
  __resetAssetResolver,
  absolutePathFor,
  digestFromRef,
  extractImageRefs,
  noteLocalAsset,
  prepareAssets,
  resolveImageUrl,
  setImageBaseDir,
} from './assetResolver';

const DIGEST = '4f3a9c21b70e5d88';
const REF = `./.assets/imgs/diagram-${DIGEST}.webp`;
const DOC_DIR = '/Users/me/notes';
const ABS = `${DOC_DIR}/.assets/imgs/diagram-${DIGEST}.webp`;

beforeEach(() => {
  __resetAssetResolver();
  existingFiles.clear();
  cached.clear();
  cacheAsset.mockClear();
  fetchAsset.mockReset();
  fetchAsset.mockResolvedValue(null);
});

describe('reference parsing', () => {
  it('extracts every distinct image reference', () => {
    const refs = extractImageRefs(
      `![a](${REF})\n[not an image](./x.webp)\n![b](https://cdn/x.webp)\n![c](${REF})`,
    );
    expect(refs).toEqual([REF, 'https://cdn/x.webp']);
  });

  it('reads the digest out of a content-addressed filename', () => {
    expect(digestFromRef(REF)).toBe(DIGEST);
    expect(digestFromRef('./images/legacy.png')).toBeNull();
    expect(digestFromRef('./.assets/imgs/short-abc.webp')).toBeNull();
  });

  it('resolves a relative reference against the document directory', () => {
    expect(absolutePathFor(REF, DOC_DIR)).toBe(ABS);
    expect(absolutePathFor('images/a.png', DOC_DIR)).toBe(`${DOC_DIR}/images/a.png`);
    expect(absolutePathFor('/tmp/a.png', DOC_DIR)).toBe('/tmp/a.png');
    expect(absolutePathFor('https://cdn/a.png', DOC_DIR)).toBeNull();
  });
});

describe('resolveImageUrl', () => {
  it('passes absolute URLs and data URIs through', () => {
    expect(resolveImageUrl('https://cdn/a.webp')).toBe('https://cdn/a.webp');
    expect(resolveImageUrl('data:image/png;base64,AA')).toBe('data:image/png;base64,AA');
  });

  it('uses the local file once one is known', () => {
    noteLocalAsset(REF, ABS);
    expect(resolveImageUrl(REF)).toBe(`asset://localhost/${encodeURIComponent(ABS)}`);
  });

  it('falls back to the document-relative path before anything is resolved', () => {
    setImageBaseDir(DOC_DIR);
    expect(resolveImageUrl(REF)).toBe(`asset://localhost/${encodeURIComponent(ABS)}`);
  });

  it('forgets local paths when the base directory changes', () => {
    // References are document-relative, so the same string means a different
    // file once a different document is open.
    setImageBaseDir(DOC_DIR);
    noteLocalAsset(REF, ABS);
    setImageBaseDir('/Users/me/other');

    expect(resolveImageUrl(REF)).toBe(
      `asset://localhost/${encodeURIComponent(`/Users/me/other/.assets/imgs/diagram-${DIGEST}.webp`)}`,
    );
  });
});

describe('prepareAssets', () => {
  it('prefers a local file and never asks the room for it', async () => {
    existingFiles.add(ABS);

    const changed = await prepareAssets([REF], { documentId: 'doc1', docDir: DOC_DIR });

    expect(changed).toBe(true);
    expect(fetchAsset).not.toHaveBeenCalled();
    expect(resolveImageUrl(REF)).toContain(encodeURIComponent(ABS));
  });

  it('uses the on-disk cache before the room', async () => {
    const cachePath = `/cache/${DIGEST}.webp`;
    cached.set(DIGEST, cachePath);

    await prepareAssets([REF], { documentId: 'doc1', docDir: DOC_DIR });

    expect(fetchAsset).not.toHaveBeenCalled();
    expect(resolveImageUrl(REF)).toContain(encodeURIComponent(cachePath));
  });

  it('fetches what is missing from the room and caches it', async () => {
    // The case the whole blob path exists for: a co-author pasted this a
    // moment ago and nobody has committed anything yet.
    const bytes = new Uint8Array([1, 2, 3]);
    fetchAsset.mockResolvedValue(bytes);

    const changed = await prepareAssets([REF], { documentId: 'doc1', docDir: DOC_DIR });

    expect(changed).toBe(true);
    expect(fetchAsset).toHaveBeenCalledWith('doc1', DIGEST);
    expect(cacheAsset).toHaveBeenCalledWith(DIGEST, 'webp', bytes);
    // Cached, so it resolves locally from here on and outlives the room.
    expect(resolveImageUrl(REF)).toContain(encodeURIComponent(`/cache/${DIGEST}.webp`));
  });

  it('does not ask the room again for something it did not have', async () => {
    // Otherwise a reference nobody has uploaded is re-requested on every
    // debounce for as long as the document stays open.
    await prepareAssets([REF], { documentId: 'doc1', docDir: DOC_DIR });
    await prepareAssets([REF], { documentId: 'doc1', docDir: DOC_DIR });

    expect(fetchAsset).toHaveBeenCalledTimes(1);
  });

  it('asks again once anything at all arrives', async () => {
    // One asset arriving is good evidence a peer is uploading, so the others
    // are worth another try.
    const second = 'aaaabbbbccccdddd';
    const refB = `./.assets/imgs/other-${second}.webp`;

    await prepareAssets([REF], { documentId: 'doc1', docDir: DOC_DIR });
    expect(fetchAsset).toHaveBeenCalledTimes(1);

    fetchAsset.mockResolvedValueOnce(new Uint8Array([9]));
    await prepareAssets([refB], { documentId: 'doc1', docDir: DOC_DIR });

    await prepareAssets([REF], { documentId: 'doc1', docDir: DOC_DIR });
    expect(fetchAsset).toHaveBeenCalledWith('doc1', DIGEST);
    expect(fetchAsset).toHaveBeenCalledTimes(3);
  });

  it('never touches the room when the caller asked it not to', async () => {
    await prepareAssets([REF], { documentId: 'doc1', docDir: DOC_DIR, useRoom: false });
    expect(fetchAsset).not.toHaveBeenCalled();
  });

  it('survives the room being unreachable without throwing', async () => {
    fetchAsset.mockResolvedValue(null);

    await expect(
      prepareAssets([REF], { documentId: 'doc1', docDir: DOC_DIR }),
    ).resolves.toBe(false);
  });

  it('does not ask the room about a reference with no digest', async () => {
    // Pre-existing images keep working through the local path; there is no
    // content address to fetch them by.
    await prepareAssets(['./images/legacy.png'], { documentId: 'doc1', docDir: DOC_DIR });

    expect(fetchAsset).not.toHaveBeenCalled();
  });
});
