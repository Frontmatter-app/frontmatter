import { StateEffect } from '@codemirror/state';
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';
import { refreshInlinePreviewEffect } from './settingsRefresh';
import { buildInlineDecorations } from './inlineDecorationBuilders';
import {
  getActiveLineSpans,
  LineSpan,
  lineSpanSetsOverlap,
  lineSpansKey,
} from './markdownAnalysis';

const flushPointerSelectionEffect = StateEffect.define<void>();

export const inlineMarkPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    atomicRanges: DecorationSet;
    reactiveSpans: LineSpan[];
    activeSpans: LineSpan[];
    activeKey: string;

    private view: EditorView;
    private pointerSelecting = false;
    private pendingPointerFlush = false;
    private frozenActiveSpans: LineSpan[] | null = null;

    private onMouseDown = (event: MouseEvent) => {
      if (event.button === 0 && (event.buttons & 1) === 1 && !event.metaKey && !event.ctrlKey) {
        this.pointerSelecting = true;
        this.frozenActiveSpans = this.activeSpans;
      }
    };

    private onPointerEnd = () => {
      if (!this.pointerSelecting) return;
      this.pointerSelecting = false;
      this.frozenActiveSpans = null;
      if (this.pendingPointerFlush && this.view.dom.isConnected) {
        this.pendingPointerFlush = false;
        this.view.dispatch({ effects: flushPointerSelectionEffect.of() });
      }
    };

    private onMouseMove = (event: MouseEvent) => {
      if (this.pointerSelecting && (event.buttons & 1) === 0) {
        this.onPointerEnd();
      }
    };

    constructor(view: EditorView) {
      this.view = view;
      this.activeSpans = getActiveLineSpans(view.state);
      this.activeKey = lineSpansKey(this.activeSpans);
      const built = buildInlineDecorations(view, this.activeSpans);
      this.decorations = built.decorations;
      this.atomicRanges = built.atomicRanges;
      this.reactiveSpans = built.reactiveSpans;

      view.contentDOM.addEventListener('mousedown', this.onMouseDown);
      window.addEventListener('mouseup', this.onPointerEnd, true);
      window.addEventListener('blur', this.onPointerEnd);
      window.addEventListener('dragend', this.onPointerEnd, true);
      window.addEventListener('mousemove', this.onMouseMove, true);
    }

    update(update: ViewUpdate) {
      const settingsChanged = update.transactions.some((tr) =>
        tr.effects.some((effect) => effect.is(refreshInlinePreviewEffect)),
      );
      const pointerFlushed = update.transactions.some((tr) =>
        tr.effects.some((effect) => effect.is(flushPointerSelectionEffect)),
      );
      const treeChanged = syntaxTree(update.state) !== syntaxTree(update.startState);

      if (update.docChanged || settingsChanged) {
        this.pointerSelecting = false;
        this.frozenActiveSpans = null;
        this.pendingPointerFlush = false;
      }

      const nextActiveSpans = getActiveLineSpans(update.state);
      const nextActiveKey = lineSpansKey(nextActiveSpans);
      const activeLinesChanged = nextActiveKey !== this.activeKey || pointerFlushed;

      // While dragging a mouse selection across formatted lines, keep inline
      // syntax hidden/expanded state frozen until `mouseup` so hidden link URLs
      // and markers never pop open underneath the moving pointer.
      if (this.pointerSelecting && !update.docChanged && !settingsChanged) {
        if (activeLinesChanged) this.pendingPointerFlush = true;
        if (!update.viewportChanged && !treeChanged) return;

        const built = buildInlineDecorations(update.view, this.frozenActiveSpans ?? this.activeSpans);
        this.decorations = built.decorations;
        this.atomicRanges = built.atomicRanges;
        this.reactiveSpans = built.reactiveSpans;
        return;
      }

      if (
        !update.docChanged &&
        !update.viewportChanged &&
        !activeLinesChanged &&
        !settingsChanged &&
        !treeChanged
      ) {
        return;
      }

      // If only the selection moved, and neither the lines it left nor the
      // lines it entered contain any inline-preview syntax, zero decorations
      // can change — skip rebuilding and skip `requestMeasure()`.
      if (
        !update.docChanged &&
        !update.viewportChanged &&
        !settingsChanged &&
        !treeChanged &&
        activeLinesChanged
      ) {
        const prevTouchedReactive = lineSpanSetsOverlap(this.activeSpans, this.reactiveSpans);
        const nextTouchedReactive = lineSpanSetsOverlap(nextActiveSpans, this.reactiveSpans);
        this.activeSpans = nextActiveSpans;
        this.activeKey = nextActiveKey;
        if (!prevTouchedReactive && !nextTouchedReactive) {
          return;
        }
      } else {
        this.activeSpans = nextActiveSpans;
        this.activeKey = nextActiveKey;
      }

      const built = buildInlineDecorations(update.view, this.activeSpans);
      this.decorations = built.decorations;
      this.atomicRanges = built.atomicRanges;
      this.reactiveSpans = built.reactiveSpans;

      if (activeLinesChanged) {
        update.view.requestMeasure();
      }
    }

    destroy() {
      this.view.contentDOM.removeEventListener('mousedown', this.onMouseDown);
      window.removeEventListener('mouseup', this.onPointerEnd, true);
      window.removeEventListener('blur', this.onPointerEnd);
      window.removeEventListener('dragend', this.onPointerEnd, true);
      window.removeEventListener('mousemove', this.onMouseMove, true);
    }
  },
  {
    decorations: (value) => value.decorations,
    provide: (plugin) =>
      EditorView.atomicRanges.of((view) => {
        const value = view.plugin(plugin);
        return value ? value.atomicRanges : Decoration.none;
      }),
  },
);
