import {
  EditorView,
  drawSelection,
  keymap,
  highlightActiveLine,
  dropCursor
} from '@codemirror/view';
import { EditorState, Extension, Compartment } from '@codemirror/state';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { search, searchKeymap } from '@codemirror/search';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { Table } from '@lezer/markdown';
import { languages } from '@codemirror/language-data';
import { syntaxHighlighting, bracketMatching } from '@codemirror/language';
import { frontmatterHighlightStyle } from './themes/highlightStyle';
import { setAnnotationsEffect } from './extensions/annotationsExtension';
import { AnnotationManager } from '../yjs/annotations';
import { setLintIssuesEffect } from './extensions/proseLintExtension';
import type { LintIssue } from '../review/lintTypes';
import { getThemeConfig, createFontTheme } from './themes/themeConfig';
import { clearActiveEditorView, setActiveEditorView } from './activeEditor';
import { createRegistry } from '../features/registry';
import { editorFeatures } from '../features/editorFeatures';
import { getSettings } from '../settings/settingsStore';
import * as Y from 'yjs';

export interface EditorHandle {
  view: EditorView;
  fontCompartment: Compartment;
  destroy: () => void;
  updateLintIssues: (issues: LintIssue[]) => void;
}

/** What the shell knows about this editor that features may need. */
export interface EditorOptions {
  /** Workspace-relative path of the open document. */
  documentPath?: string;
  /** Which workflow this editor belongs to. */
  mode?: 'write' | 'revise';
}

export function createEditor(
  parent: HTMLElement,
  ytext: Y.Text,
  providerAwareness: any,
  extensions: Extension[] = [],
  annotationManager?: AnnotationManager,
  options: EditorOptions = {},
): EditorHandle {
  const config = getThemeConfig();
  const fontCompartment = new Compartment();

  // Optional capabilities are resolved through the registry, so this file has
  // no import of any individual feature. A feature removed from the manifest
  // — or turned off in Advanced settings — simply contributes nothing here.
  const disabledFeatures = new Set(getSettings().disabledFeatures ?? []);
  const activeEditorFeatures = editorFeatures.filter(
    (feature) => feature.id === 'collab' || !disabledFeatures.has(feature.id),
  );
  const registry = createRegistry(activeEditorFeatures);
  const featureExtensions = registry.editorExtensions({
    ytext,
    awareness: providerAwareness,
    annotationManager,
    documentPath: options.documentPath,
    mode: options.mode,
  }) as Extension[];

  if (registry.skipped.length > 0) {
    console.warn('[features] disabled:', registry.skipped);
  }

  // Baseline editing: everything an editor cannot function without.
  const baseExtensions = [
    history(),
    drawSelection(),
    dropCursor(),            // Visual support showing exactly where text/cursor drag layouts fall
    highlightActiveLine(),   // Highlights active rows; helps maintain context around blocks
    bracketMatching(),       // Seamless navigation for matching block tags like <note> or <tabs>
    EditorView.lineWrapping,
    search(),
    keymap.of([
      {
        key: 'Mod-Shift-f',
        run: () => {
          window.dispatchEvent(new CustomEvent('toggle-focus-mode'));
          return true;
        },
      },
      {
        key: 'Escape',
        run: () => {
          if (typeof document !== 'undefined' && document.body.getAttribute('data-focus-mode') === 'true') {
            window.dispatchEvent(new CustomEvent('toggle-focus-mode'));
            return true;
          }
          return false;
        },
      },
      ...searchKeymap,
      ...defaultKeymap,
      ...historyKeymap,
    ]),
    markdown({
      base: markdownLanguage,
      codeLanguages: languages,
      extensions: [Table],
    }),
    syntaxHighlighting(frontmatterHighlightStyle),
    // Font configuration isolated for fast, fluid dynamic resizing runtime swaps
    fontCompartment.of(createFontTheme(config.fontFamily, config.fontSize, config.lineHeight)),
    ...featureExtensions,
    ...extensions,
  ];

  const view = new EditorView({
    state: EditorState.create({
      doc: ytext.toString(),
      extensions: baseExtensions
    }),
    parent
  });

  let unobserveAnnotations: (() => void) | null = null;

  if (annotationManager) {
    // Initial sync transaction execution setup
    view.dispatch({
      effects: setAnnotationsEffect.of(annotationManager.getAnnotations())
    });

    // Capture reference to observer callback handler to avoid leaking closures
    const observerCallback = () => {
      // Defensive guard preventing updates to a detached or destroyed View instance
      if (!view.dom.isConnected) return;

      view.dispatch({
        effects: setAnnotationsEffect.of(annotationManager.getAnnotations())
      });
    };

    annotationManager.observe(observerCallback);

    // Store cleanup handle to invoke when tearing down the workspace module instance
    unobserveAnnotations = () => {
      if (typeof annotationManager.unobserve === 'function') {
        annotationManager.unobserve(observerCallback);
      }
    };
  }

  // Menu commands act on whichever editor is live.
  setActiveEditorView(view);

  return {
    view,
    fontCompartment,
    destroy: () => {
      if (unobserveAnnotations) unobserveAnnotations();
      clearActiveEditorView(view);
      view.destroy();
    },
    updateLintIssues: (issues: LintIssue[]) => {
      if (!view.dom.isConnected) return;
      view.dispatch({
        effects: setLintIssuesEffect.of(issues),
      });
    },
  };
}
