/**
 * Drawings as files.
 *
 * The first tests this directory has ever had, and they go where the risk is:
 * the seed being deterministic (or two people opening one drawing get two
 * copies of it, unrecoverably), and the serialisation being stable (or every
 * save is a diff touching every line, which makes the file worthless in git).
 */
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  DRAWINGS_DIR,
  EMPTY_SCENE,
  deterministicSceneSeed,
  drawingPath,
  drawingSlug,
  isDrawingPath,
  parseScene,
  readSceneFromDoc,
  seedSceneIfEmpty,
  serialiseScene,
  slugFromPath,
  type DrawingScene,
} from './drawingFile';

function element(id: string, extra: Record<string, unknown> = {}) {
  return { id, type: 'rectangle', x: 0, y: 0, version: 1, index: 'a0', ...extra };
}

const SCENE: DrawingScene = {
  elements: [element('one'), element('two', { index: 'a1' })],
  appState: { viewBackgroundColor: '#ffffff' },
  files: { 'file-a': { assetRef: './.assets/imgs/x-0123456789abcdef.webp' } },
};

describe('drawingSlug', () => {
  it('makes a filename out of a name somebody typed', () => {
    expect(drawingSlug('System Architecture')).toBe('system-architecture');
    expect(drawingSlug('  Sketch #3!  ')).toBe('sketch-3');
  });

  it('folds accents rather than dropping the letters', () => {
    expect(drawingSlug('Café plan')).toBe('cafe-plan');
  });

  it('never produces a hidden file', () => {
    // A name made entirely of punctuation would otherwise give `.excalidraw`,
    // which is invisible on every Unix filesystem.
    expect(drawingSlug('🎨🎨')).toBe('drawing');
    expect(drawingSlug('...')).toBe('drawing');
    expect(drawingSlug('')).toBe('drawing');
  });

  it('bounds the length', () => {
    expect(drawingSlug('a'.repeat(200)).length).toBeLessThanOrEqual(60);
  });
});

describe('drawingPath', () => {
  it('puts a drawing beside the document that references it', () => {
    expect(drawingPath('docs/guide.md', 'sketch')).toBe(`docs/${DRAWINGS_DIR}/sketch.excalidraw`);
  });

  it('handles a document at the repository root', () => {
    expect(drawingPath('README.md', 'sketch')).toBe(`${DRAWINGS_DIR}/sketch.excalidraw`);
  });

  it('round-trips through the slug', () => {
    const path = drawingPath('docs/guide.md', drawingSlug('System Architecture'));
    expect(slugFromPath(path)).toBe('system-architecture');
    expect(isDrawingPath(path)).toBe(true);
  });

  it('does not mistake other files for drawings', () => {
    expect(isDrawingPath('docs/guide.md')).toBe(false);
    expect(isDrawingPath('docs/.assets/imgs/x.webp')).toBe(false);
    expect(slugFromPath('docs/guide.md')).toBeNull();
  });
});

describe('serialiseScene', () => {
  it('round-trips through parse', () => {
    const parsed = parseScene(serialiseScene(SCENE));
    expect(parsed?.elements.map((e) => e.id)).toEqual(['one', 'two']);
    expect(parsed?.appState).toEqual({ viewBackgroundColor: '#ffffff' });
    expect(parsed?.files).toEqual(SCENE.files);
  });

  it('writes Excalidraw\'s own format, so its tools can open the file', () => {
    const parsed = JSON.parse(serialiseScene(SCENE));
    expect(parsed.type).toBe('excalidraw');
    expect(parsed.version).toBe(2);
  });

  it('is stable against key order', () => {
    // The property that makes the file worth committing. An element rewritten
    // with its properties in a different sequence must not show as a change to
    // every line of it.
    const shuffled: DrawingScene = {
      ...SCENE,
      elements: [
        { index: 'a0', version: 1, y: 0, x: 0, type: 'rectangle', id: 'one' },
        { index: 'a1', version: 1, y: 0, x: 0, type: 'rectangle', id: 'two' },
      ],
    };
    expect(serialiseScene(shuffled)).toBe(serialiseScene(SCENE));
  });

  it('keeps element order, because it is the z-order', () => {
    const reversed: DrawingScene = { ...SCENE, elements: [...SCENE.elements].reverse() };
    expect(serialiseScene(reversed)).not.toBe(serialiseScene(SCENE));
  });

  it('ends with a newline, as a text file should', () => {
    expect(serialiseScene(SCENE).endsWith('\n')).toBe(true);
  });
});

describe('parseScene', () => {
  it('reads an empty file as an empty scene', () => {
    expect(parseScene('')).toEqual(EMPTY_SCENE);
    expect(parseScene('   \n')).toEqual(EMPTY_SCENE);
  });

  it('refuses a file that is not a drawing', () => {
    // Null rather than an empty scene: silently replacing somebody's
    // hand-mangled drawing with a blank canvas is how the original is lost.
    expect(parseScene('not json at all')).toBeNull();
    expect(parseScene('{"type":"excalidraw"}')).toBeNull();
    expect(parseScene('[]')).toBeNull();
  });

  it('tolerates missing appState and files', () => {
    const parsed = parseScene('{"elements":[]}');
    expect(parsed).toEqual(EMPTY_SCENE);
  });

  it('drops junk entries in the element list', () => {
    const parsed = parseScene('{"elements":[null,3,{"id":"ok"}]}');
    expect(parsed?.elements).toEqual([{ id: 'ok' }]);
  });
});

describe('deterministicSceneSeed', () => {
  it('produces identical bytes for identical scenes', () => {
    // The whole reason this exists. Two people opening a drawing whose room
    // the server has never held each seed it; if the updates differ, the room
    // converges on both copies and the drawing is doubled.
    const a = deterministicSceneSeed(SCENE);
    const b = deterministicSceneSeed(SCENE);
    expect(Array.from(a)).toEqual(Array.from(b));
  });

  it('does not depend on the order elements arrive in', () => {
    const reordered: DrawingScene = {
      ...SCENE,
      elements: [...SCENE.elements].reverse(),
      files: { 'file-a': SCENE.files['file-a'] },
    };
    expect(Array.from(deterministicSceneSeed(reordered))).toEqual(
      Array.from(deterministicSceneSeed(SCENE)),
    );
  });

  it('applies twice as a no-op', () => {
    const doc = new Y.Doc();
    const update = deterministicSceneSeed(SCENE);

    Y.applyUpdate(doc, update);
    Y.applyUpdate(doc, update);

    expect(readSceneFromDoc(doc).elements.map((e) => e.id)).toEqual(['one', 'two']);
  });

  it('converges when two peers seed independently', () => {
    // Two machines, one drawing, no server history. Each seeds from its own
    // clone and they sync: the result must be one copy, not two.
    const alice = new Y.Doc();
    const bob = new Y.Doc();
    seedSceneIfEmpty(alice, SCENE);
    seedSceneIfEmpty(bob, SCENE);

    Y.applyUpdate(alice, Y.encodeStateAsUpdate(bob));
    Y.applyUpdate(bob, Y.encodeStateAsUpdate(alice));

    expect(readSceneFromDoc(alice).elements).toHaveLength(2);
    expect(readSceneFromDoc(bob).elements).toHaveLength(2);
  });
});

describe('seedSceneIfEmpty', () => {
  it('fills an empty document', () => {
    const doc = new Y.Doc();
    expect(seedSceneIfEmpty(doc, SCENE)).toBe(true);
    expect(readSceneFromDoc(doc).elements).toHaveLength(2);
  });

  it('leaves a document somebody is already editing alone', () => {
    const doc = new Y.Doc();
    doc.getMap('excalidraw-elements').set('mine', element('mine'));

    expect(seedSceneIfEmpty(doc, SCENE)).toBe(false);
    expect(readSceneFromDoc(doc).elements.map((e) => e.id)).toEqual(['mine']);
  });

  it('does nothing for an empty scene', () => {
    const doc = new Y.Doc();
    expect(seedSceneIfEmpty(doc, EMPTY_SCENE)).toBe(false);
  });
});

describe('readSceneFromDoc', () => {
  it('orders elements by their fractional index, not by insertion', () => {
    // A `Y.Map` has no order, so without this the committed z-order depends on
    // which peer happened to insert first.
    const doc = new Y.Doc();
    const map = doc.getMap<any>('excalidraw-elements');
    map.set('z', element('z', { index: 'a9' }));
    map.set('a', element('a', { index: 'a1' }));

    expect(readSceneFromDoc(doc).elements.map((e) => e.id)).toEqual(['a', 'z']);
  });

  it('round-trips a live document to a file and back', () => {
    const doc = new Y.Doc();
    seedSceneIfEmpty(doc, SCENE);

    const reparsed = parseScene(serialiseScene(readSceneFromDoc(doc)));
    expect(reparsed?.elements.map((e) => e.id)).toEqual(['one', 'two']);
    expect(reparsed?.files).toEqual(SCENE.files);
  });
});
