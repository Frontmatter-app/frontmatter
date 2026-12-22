import React, { useCallback, useMemo } from 'react';
import * as Y from 'yjs';
import { openEditorContextMenu } from '../../components/EditorContextMenu';
import { ReadOnlyNotice } from '../../components/ReadOnlyNotice';
import { SelectionToolbar } from '../../components/SelectionToolbar';
import { useWriteEditor } from './useWriteEditor';
import { getContextFromYdoc } from '../../images/imageContext';

const WIDTH_MAP: Record<string, string> = { narrow: '560px', medium: '720px', wide: '900px', full: '100%' };

export function WriteView({ ydoc, documentId }: { ydoc: Y.Doc; documentId?: string }) {
  const {
    containerRef, handleRef, editorView, focusMode, readOnlyReason,
    settings, selToolbar, setSelToolbar, handleAddNote,
  } = useWriteEditor(ydoc, documentId);

  const imageContext = useMemo(() => {
    if (!ydoc) return null;
    return getContextFromYdoc(ydoc);
  }, [ydoc]);

  const maxWidth = WIDTH_MAP[settings.editorWidth] || '720px';

  const onContextMenu = useCallback(
    (e: React.MouseEvent) => {
      const view = handleRef.current?.view;
      if (!view) return;
      void openEditorContextMenu(view, e, {
        imageContext,
        allowReferenceInsert: true,
        onAddNote: (note, range) => handleAddNote(note, range),
        onBeforeOpen: () => setSelToolbar(null),
      });
    },
    [handleRef, imageContext, handleAddNote, setSelToolbar],
  );

  return (
    <div
      onContextMenu={onContextMenu}
      className={`w-full min-h-full pb-32 frontmatter-editor-container relative ${focusMode ? 'focus-mode-active' : ''}`}
    >
      <ReadOnlyNotice reason={readOnlyReason} />
      {/* `data-stage` is how the inline-preview interaction layer knows which
          stage it is in. Without it, `getStage()` returned null here and every
          click on an image was swallowed with the caret left where it was. */}
      <div className="w-full min-h-[300px]" data-stage="write">
        <div ref={containerRef} dir="auto" className="w-full min-h-[300px] mx-auto" style={{ maxWidth }} />
      </div>
      {selToolbar && editorView && (
        <SelectionToolbar
          view={editorView}
          from={selToolbar.from}
          to={selToolbar.to}
          onClose={() => setSelToolbar(null)}
          documentId={documentId}
          imageContext={imageContext}
        />
      )}
    </div>
  );
}
