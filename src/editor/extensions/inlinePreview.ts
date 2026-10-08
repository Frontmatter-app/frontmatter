import { docMetaField } from './inlinePreview/markdownAnalysis';
import { blockDecorationsField } from './inlinePreview/blockDecorations';
import { inlineMarkPlugin } from './inlinePreview/inlineDecorations';
import { inlinePreviewInteractions } from './inlinePreview/interactions';

export { docMetaField } from './inlinePreview/markdownAnalysis';
export { blockDecorationsField } from './inlinePreview/blockDecorations';
export { inlineMarkPlugin } from './inlinePreview/inlineDecorations';
export { inlinePreviewInteractions } from './inlinePreview/interactions';

/**
 * Transclusion rendering used to live here, which made the `references`
 * feature undeletable: half of it was owned by a feature it has nothing to do
 * with. It now ships with the rest of references, in `referencesExtension`.
 */
export const inlinePreviewPlugin = [
  docMetaField,
  blockDecorationsField,
  inlineMarkPlugin,
  inlinePreviewInteractions,
];
