import { EditorView, Decoration, DecorationSet, WidgetType } from '@codemirror/view';
import { StateEffect, StateField, type Extension } from '@codemirror/state';
import { ingestImage } from '../../images/imageService';
import type { ImageContext } from '../../images/imageTypes';

interface UploadPlaceholder {
  id: string;
  pos: number;
  label: string;
}

const addUploadPlaceholder = StateEffect.define<UploadPlaceholder>();
const removeUploadPlaceholder = StateEffect.define<string>();

class UploadPlaceholderWidget extends WidgetType {
  constructor(readonly id: string, readonly label: string) {
    super();
  }
  eq(other: UploadPlaceholderWidget) {
    return other.id === this.id && other.label === this.label;
  }
  toDOM() {
    const el = document.createElement('div');
    el.className = 'cm-block-preview cm-image-upload-placeholder';
    el.style.cssText =
      'padding:10px 14px;border-radius:8px;border:1px dashed var(--editor-border, rgba(128,128,128,0.35));font-size:13px;opacity:0.75;margin:6px 0;';
    el.textContent = this.label;
    return el;
  }
}

const uploadPlaceholderField = StateField.define<{
  items: UploadPlaceholder[];
  decorations: DecorationSet;
}>({
  create() {
    return { items: [], decorations: Decoration.none };
  },
  update(value, tr) {
    let items = value.items.map((item) => ({
      ...item,
      pos: tr.changes.mapPos(item.pos),
    }));
    let changed = tr.docChanged;

    for (const effect of tr.effects) {
      if (effect.is(addUploadPlaceholder)) {
        items = [...items, effect.value];
        changed = true;
      } else if (effect.is(removeUploadPlaceholder)) {
        const next = items.filter((item) => item.id !== effect.value);
        if (next.length !== items.length) {
          items = next;
          changed = true;
        }
      }
    }

    if (!changed) return value;

    const decorations = Decoration.set(
      items
        .map((item) =>
          Decoration.widget({
            widget: new UploadPlaceholderWidget(item.id, item.label),
            block: true,
            side: 1,
          }).range(Math.min(item.pos, tr.state.doc.length)),
        )
        .sort((a, b) => a.from - b.from),
      true,
    );

    return { items, decorations };
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.decorations),
});

function imageFilesFrom(items: DataTransferItemList | null, files: FileList | null): File[] {
  const out: File[] = [];

  if (items) {
    for (const item of Array.from(items)) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) out.push(file);
      }
    }
  }

  // Dropped files arrive here rather than in `items` on some platforms.
  if (out.length === 0 && files) {
    for (const file of Array.from(files)) {
      if (file.type.startsWith('image/')) out.push(file);
    }
  }

  return out;
}

async function insertImages(
  view: EditorView,
  files: File[],
  getContext: () => ImageContext | null,
  at?: number,
): Promise<void> {
  const context = getContext();
  if (!context) return;

  const basePos = at ?? view.state.selection.main.head;

  for (const file of files) {
    if (!view.dom.isConnected) break;
    const id = crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    // Keep upload progress strictly local as a decoration so concurrent Yjs
    // edits, undo, or closing mid-upload never leave placeholder text behind.
    view.dispatch({
      effects: addUploadPlaceholder.of({
        id,
        pos: Math.min(basePos, view.state.doc.length),
        label: `Uploading ${file.name}…`,
      }),
    });

    try {
      const result = await ingestImage(file, context, file.name);
      if (!view.dom.isConnected) break;

      const currentItem = view.state
        .field(uploadPlaceholderField, false)
        ?.items.find((item) => item.id === id);
      const insertAt = Math.min(currentItem?.pos ?? basePos, view.state.doc.length);
      const markdown = `![${file.name.replace(/\.[^.]+$/, '')}](${result.url})\n`;

      view.dispatch({
        changes: { from: insertAt, insert: markdown },
        selection: { anchor: insertAt + markdown.length },
        effects: removeUploadPlaceholder.of(id),
      });
    } catch (err) {
      if (view.dom.isConnected) {
        view.dispatch({ effects: removeUploadPlaceholder.of(id) });
      }
      console.error('[images] Insert failed:', err);
    }
  }
}

/**
 * Paste and drag-drop of images into the editor.
 *
 * Both paths go through `ingestImage`, so they get the same validation,
 * downscaling, and content-addressed storage as every other route in.
 */
export function imageDropExtension(getContext: () => ImageContext | null): Extension {
  return [
    uploadPlaceholderField,
    EditorView.domEventHandlers({
      paste(event, view) {
        const files = imageFilesFrom(event.clipboardData?.items ?? null, null);
        if (files.length === 0) return false;
        event.preventDefault();
        void insertImages(view, files, getContext);
        return true;
      },

      drop(event, view) {
        const files = imageFilesFrom(
          event.dataTransfer?.items ?? null,
          event.dataTransfer?.files ?? null,
        );
        if (files.length === 0) return false;
        event.preventDefault();

        const at = view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? undefined;
        void insertImages(view, files, getContext, at);
        return true;
      },

      dragover(event) {
        if (event.dataTransfer?.types?.includes('Files')) {
          event.preventDefault();
          return true;
        }
        return false;
      },
    }),
  ];
}
