import type * as Y from 'yjs';
import { yCollab, yUndoManagerKeymap } from 'y-codemirror.next';
import { Prec } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import { inlinePreviewPlugin } from '../editor/extensions/inlinePreview';
import { inlinePreviewTheme } from '../editor/themes/frontmatter';
import { focusModeExtension } from '../editor/extensions/focusMode';
import { annotationsExtension } from '../editor/extensions/annotationsExtension';
import { provenanceExtension } from '../editor/extensions/provenanceExtension';
import { referencesExtension } from '../editor/extensions/referencesExtension';
import { frontmatterCodeExtension } from '../frontmattercode/frontmatterCodeExtension';
import { getSettings } from '../settings/settingsStore';
import type { AnnotationManager } from '../yjs/annotations';
import type { FeatureContext, FeatureModule } from './types';

/**
 * What the shell hands each editor feature at activation time.
 */
export interface EditorFeatureContext extends FeatureContext {
  ytext: Y.Text;
  awareness: unknown;
  annotationManager?: AnnotationManager;
  /** Workspace-relative path of the open document. */
  documentPath?: string;
  /** Which workflow the editor is mounted in. */
  mode?: 'write' | 'revise';
}

type EditorFeature = FeatureModule<EditorFeatureContext>;

/**
 * Optional editor features.
 *
 * Each entry owns exactly one capability and is reachable only through this
 * list — `createEditor` never imports them directly. Delete a feature's line
 * here (and its directory) and the editor still builds; anything that depended
 * on it is skipped, not crashed.
 *
 * Baseline editing — history, search, keymaps, Markdown parsing — is not
 * listed, because an editor without it is not an editor.
 */
export const editorFeatures: EditorFeature[] = [
  {
    id: 'inline-preview',
    name: 'Inline Preview',
    editor: () => [inlinePreviewPlugin, inlinePreviewTheme],
    selfTest: () => {
      if (!inlinePreviewPlugin) throw new Error('inline preview plugin missing');
    },
  },
  {
    id: 'focus-mode',
    name: 'Focus Mode',
    editor: () => [focusModeExtension()],
    selfTest: () => {
      if (!focusModeExtension()) throw new Error('focus mode produced no extension');
    },
  },
  {
    id: 'annotations',
    name: 'Annotations',
    editor: (ctx) => [annotationsExtension(ctx.ytext)],
    selfTest: () => {
      if (typeof annotationsExtension !== 'function') {
        throw new Error('annotations extension is not a factory');
      }
    },
  },
  {
    id: 'provenance',
    name: 'Provenance',
    editor: (ctx) => [
      provenanceExtension(ctx.ytext, {
        visible: getSettings().showProvenance,
      }),
    ],
    selfTest: () => {
      if (typeof provenanceExtension !== 'function') {
        throw new Error('provenance extension is not a factory');
      }
    },
  },
  {
    id: 'references',
    name: 'References',
    // Deliberately no `requires`. The manifest gate asserts that removing any
    // single feature leaves nothing skipped, so a dependency between two
    // entries would fail it — which is why transclusion rendering moved here
    // out of `inline-preview` rather than being depended upon.
    editor: (ctx) =>
      referencesExtension({
        docPath: ctx.documentPath ?? '',
        ydoc: ctx.ytext.doc,
        picker: ctx.mode !== 'revise',
      }),
    selfTest: () => {
      if (typeof referencesExtension !== 'function') {
        throw new Error('references extension is not a factory');
      }
    },
  },
  {
    id: 'frontmatter-code',
    name: 'Frontmatter Code Playgrounds',
    editor: (ctx) => [
      frontmatterCodeExtension({
        documentPath: ctx.documentPath ?? '',
      }),
    ],
    selfTest: () => {
      if (typeof frontmatterCodeExtension !== 'function') {
        throw new Error('frontmatter code extension is not a factory');
      }
    },
  },
  {
    id: 'collab',
    name: 'Yjs document binding',
    // `yUndoManagerKeymap` must be present, and must win over CodeMirror's
    // `historyKeymap`. The Yjs undo manager only ever undoes this client's
    // own edits.
    //
    // Precedence.high puts it ahead of the base keymap, which is registered
    // first in createEditor and would otherwise claim Mod-Z.
    editor: (ctx) => [
      yCollab(ctx.ytext, ctx.awareness),
      Prec.high(keymap.of(yUndoManagerKeymap)),
    ],
    selfTest: () => {
      if (typeof yCollab !== 'function') throw new Error('yCollab is not a factory');
      if (!Array.isArray(yUndoManagerKeymap) || yUndoManagerKeymap.length === 0) {
        throw new Error('yUndoManagerKeymap is missing or empty');
      }
    },
  },
];
