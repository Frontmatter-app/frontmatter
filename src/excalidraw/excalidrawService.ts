import { exportToBlob, CaptureUpdateAction } from '@excalidraw/excalidraw';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import type { BinaryFileData } from '@excalidraw/excalidraw/types';
import * as Y from 'yjs';
import { fetchImageAsDataURL, getImageBaseName, generateId } from '../images/imageUtils';
import { resolveImageUrl, importToAssets, saveAnnotatedImage } from '../images/imageService';
import type { ImageContext } from '../images/imageTypes';

const APPSTATE_MAP_KEY = 'excalidraw';
const ELEMENTS_MAP_KEY = 'excalidraw-elements';
const FILES_MAP_KEY = 'excalidraw-files';

export async function loadImageIntoScene(
  api: ExcalidrawImperativeAPI,
  imageUrl: string,
): Promise<void> {
  const resolvedUrl = resolveImageUrl(imageUrl);
  const { dataURL, blob, width, height } = await fetchImageAsDataURL(resolvedUrl);
  const fileId = generateId();

  api.addFiles([{
    id: fileId,
    dataURL,
    mimeType: (blob.type || 'image/png') as any,
    created: Date.now(),
  } as BinaryFileData]);

  const imageElement: any = {
    id: generateId(),
    type: 'image',
    x: 0,
    y: 0,
    width,
    height,
    fileId,
    status: 'saved',
    scale: [1, 1],
    crop: null,
    strokeColor: '#000000',
    backgroundColor: 'transparent',
    fillStyle: 'solid',
    strokeWidth: 1,
    strokeStyle: 'solid',
    roundness: null,
    roughness: 1,
    opacity: 100,
    angle: 0,
    seed: Math.floor(Math.random() * 100000),
    version: 1,
    versionNonce: 0,
    index: null,
    isDeleted: false,
    groupIds: [],
    frameId: null,
    boundElements: null,
    updated: Date.now(),
    link: null,
    locked: true,
  };

  api.updateScene({
    elements: [imageElement],
    captureUpdate: CaptureUpdateAction.NEVER as any,
  });
}

export async function exportAndSaveImage(
  api: ExcalidrawImperativeAPI,
  imageUrl: string,
  imageAlt: string | null,
  context: ImageContext,
): Promise<string> {
  const elements = api.getSceneElements();
  const appState = api.getAppState();
  const files = api.getFiles();

  const blob = await exportToBlob({
    elements: elements as any,
    appState,
    files,
    mimeType: 'image/png',
  });

  const result = await importToAssets(imageUrl, context);
  const baseName = getImageBaseName(result.url, imageAlt);
  const saved = await saveAnnotatedImage(blob, baseName, context);
  return saved.url;
}

/**
 * Empties the shared scene.
 *
 * **This is not undo.** The maps are shared, so clearing them is a CRDT
 * operation that reaches every peer: with one person at the canvas it looks
 * like reverting your own work, and with three it deletes theirs. Revert used
 * to call this unconditionally, which made a button labelled as a personal
 * action into a way to destroy other people's drawing without warning.
 *
 * `canClear` is therefore not a convenience — it is the guard. Callers pass the
 * number of other peers present, and a scene with anybody else in it refuses.
 */
export function clearSceneState(ydoc: Y.Doc): void {
  ydoc.transact(() => {
    ydoc.getMap(ELEMENTS_MAP_KEY).clear();
    ydoc.getMap(FILES_MAP_KEY).clear();
    ydoc.getMap(APPSTATE_MAP_KEY).clear();
  }, 'excalidraw-clear');
}

// The guard lives in `sceneGuards.ts`, which imports nothing — this module
// reaches `@excalidraw/excalidraw`, and a decision worth testing should not
// need the whole canvas library loaded to reach it.
export { clearBlocker } from './sceneGuards';

// Image-context helpers now live with the image code; re-exported here for
// the Excalidraw callers that already import them from this module.
export { getContextFromYdoc, getContextFromDocumentId } from '../images/imageContext';
