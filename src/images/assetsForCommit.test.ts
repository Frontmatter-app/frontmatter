/**
 * Which images a commit carries.
 *
 * The outcome this protects is a fresh clone rendering the document. Every case
 * here is a way to get that wrong while appearing to succeed: committing the
 * markdown alone, committing an asset to the wrong path, or committing bytes as
 * text so the file exists and no viewer can open it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./assetCache', () => ({ cachedAssetPath: async () => null }));
vi.mock('./cloud/assetClient', () => ({
  DIGEST_LENGTH: 16,
  fetchAsset: async () => null,
}));

import { assetPathFor, assetsForCommit, toBase64 } from './assetsForCommit';
import { FakeForge } from '../forge/fake';
import type { AssetSource } from './assetsForCommit';

const DIGEST = '4f3a9c21b70e5d88';
const REF = `./.assets/imgs/diagram-${DIGEST}.webp`;
const BYTES = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0xff, 0x10]);

function sourceWith(bytes: Record<string, Uint8Array>): AssetSource {
  return { read: async (ref) => bytes[ref] ?? null };
}

describe('assetPathFor', () => {
  it('resolves a reference against the document that carries it', () => {
    // The one thing this must not get wrong. A forge commit addresses a file
    // by its path in the repository, and there is no working tree to catch a
    // mistake — the wrong path silently commits a second copy.
    expect(assetPathFor('docs/guide.md', REF)).toBe(`docs/.assets/imgs/diagram-${DIGEST}.webp`);
  });

  it('handles a document at the repository root', () => {
    expect(assetPathFor('README.md', REF)).toBe(`.assets/imgs/diagram-${DIGEST}.webp`);
  });

  it('refuses a reference that climbs out of the document directory', () => {
    expect(assetPathFor('docs/guide.md', '../.assets/imgs/x-abc.webp')).toBeNull();
    expect(assetPathFor('docs/guide.md', '/etc/.assets/imgs/x-abc.webp')).toBeNull();
  });

  it('ignores anything that is not an asset reference', () => {
    expect(assetPathFor('docs/guide.md', './diagram.png')).toBeNull();
  });
});

describe('toBase64', () => {
  it('round-trips bytes', () => {
    expect(atob(toBase64(BYTES))).toBe(String.fromCharCode(...BYTES));
  });

  it('survives an image too large for a spread argument list', () => {
    // `String.fromCharCode(...bytes)` throws RangeError somewhere past a
    // hundred thousand arguments — so it passes every small test and fails on
    // a real photograph.
    const large = new Uint8Array(300_000).fill(7);
    expect(() => toBase64(large)).not.toThrow();
    expect(atob(toBase64(large)).length).toBe(300_000);
  });
});

describe('assetsForCommit', () => {
  let forge: FakeForge;

  beforeEach(() => {
    forge = new FakeForge({ repo: 'acme/docs', files: { 'docs/guide.md': '# Guide' } });
  });

  const gather = (markdown: string, source: AssetSource) =>
    assetsForCommit({
      forge,
      repo: 'acme/docs',
      branch: 'main',
      documentPath: 'docs/guide.md',
      markdown,
      source,
    });

  it('carries a referenced image the branch does not have', async () => {
    const changes = await gather(`![Diagram](${REF})`, sourceWith({ [REF]: BYTES }));

    expect(changes).toHaveLength(1);
    expect(changes[0].path).toBe(`docs/.assets/imgs/diagram-${DIGEST}.webp`);
    expect(changes[0].encoding).toBe('base64');
    expect(atob(changes[0].content!)).toBe(String.fromCharCode(...BYTES));
  });

  it('skips an image the branch already holds', async () => {
    // The name is a hash of the contents, so a file already there under that
    // name is already the right bytes. Re-committing it is noise in the diff.
    forge.advanceBranch('acme/docs', 'main', {
      [`docs/.assets/imgs/diagram-${DIGEST}.webp`]: 'already here',
    });

    expect(await gather(`![Diagram](${REF})`, sourceWith({ [REF]: BYTES }))).toEqual([]);
  });

  it('commits nothing when the markdown references nothing', async () => {
    expect(await gather('# Just words', sourceWith({}))).toEqual([]);
  });

  it('ignores images this machine does not have the bytes for', async () => {
    // A broken reference is not a reason to refuse the whole commit — the text
    // is the work, and whoever has the image will commit it.
    expect(await gather(`![Diagram](${REF})`, sourceWith({}))).toEqual([]);
  });

  it('ignores an external image', async () => {
    expect(await gather('![Remote](https://cdn.example/x.webp)', sourceWith({}))).toEqual([]);
  });

  it('ignores a pre-existing image with no content address', async () => {
    expect(await gather('![Old](./images/legacy.png)', sourceWith({}))).toEqual([]);
  });

  it('carries each distinct image once, however often it is referenced', async () => {
    const markdown = `![A](${REF})\n\n![Again](${REF})`;
    expect(await gather(markdown, sourceWith({ [REF]: BYTES }))).toHaveLength(1);
  });

  it('survives the branch being unreadable', async () => {
    // Offline mid-commit. Better to offer the asset than to drop it: a
    // duplicate write of identical bytes is harmless.
    vi.spyOn(forge, 'getFile').mockRejectedValue(new Error('offline'));

    const changes = await gather(`![Diagram](${REF})`, sourceWith({ [REF]: BYTES }));
    expect(changes).toHaveLength(1);
  });
});

describe('committing assets through the forge', () => {
  it('writes an image the branch can serve back as its own bytes', async () => {
    // End to end through the adapter's encoding path: an image committed as
    // `utf-8` would succeed and produce a file of base64 text.
    const forge = new FakeForge({ repo: 'acme/docs', files: { 'guide.md': '# Guide' } });

    const changes = await assetsForCommit({
      forge,
      repo: 'acme/docs',
      branch: 'main',
      documentPath: 'guide.md',
      markdown: `![Diagram](${REF})`,
      source: sourceWith({ [REF]: BYTES }),
    });

    await forge.commit('acme/docs', {
      branch: 'main',
      message: 'Add a diagram',
      changes: [{ path: 'guide.md', content: `![Diagram](${REF})` }, ...changes],
    });

    const stored = await forge.getFile('acme/docs', `.assets/imgs/diagram-${DIGEST}.webp`);
    expect(stored?.text).toBe(String.fromCharCode(...BYTES));
  });
});
