import React, { useMemo } from 'react';
import { createPortal } from 'react-dom';
import * as Y from 'yjs';
import { EditorContextMenu } from '../../components/EditorContextMenu';
import { ReadOnlyNotice } from '../../components/ReadOnlyNotice';
import { SelectionToolbar } from '../../components/SelectionToolbar';
import { linkCommand } from '../../editor/formatting/commands';
import { useWriteEditor } from './useWriteEditor';
import { getContextFromYdoc } from '../../images/imageContext';
import { ingestImage } from '../../images/imageService';
import { showToast } from '../../lib/toast';

const WIDTH_MAP: Record<string, string> = { narrow: '560px', medium: '720px', wide: '900px', full: '100%' };

export function WriteView({ ydoc, documentId }: { ydoc: Y.Doc; documentId?: string }) {
  const {
    containerRef, handleRef, editorView, focusMode, readOnlyReason, contextMenuPos, hasSelection,
    settings, setContextMenuPos, selToolbar, setSelToolbar, handleAddNote,
    spellHit, handleReplaceWord,
  } = useWriteEditor(ydoc, documentId);

  const imageContext = useMemo(() => {
    if (!ydoc) return null;
    return getContextFromYdoc(ydoc);
  }, [ydoc]);

  const maxWidth = WIDTH_MAP[settings.editorWidth] || '720px';

  return (
    <div className={`w-full min-h-full pb-32 frontmatter-editor-container relative ${focusMode ? 'focus-mode-active' : ''}`}>
      <ReadOnlyNotice reason={readOnlyReason} />
      {/* `data-stage` is how the inline-preview interaction layer knows which
          stage it is in. Without it, `getStage()` returned null here and every
          click on an image was swallowed with the caret left where it was. */}
      <div className="w-full min-h-[300px]" data-stage="write">
        <div ref={containerRef} dir="auto" className="w-full min-h-[300px] mx-auto" style={{ maxWidth }} />
      </div>
      {createPortal(
        <EditorContextMenu
          position={contextMenuPos}
          hasSelection={hasSelection}
          onClose={() => setContextMenuPos(null)}
          onCopy={() => {
            if (!handleRef.current) return;
            const { from, to } = handleRef.current.view.state.selection.main;
            void navigator.clipboard.writeText(handleRef.current.view.state.sliceDoc(from, to)).catch(() => {
              showToast('Could not copy to the clipboard.');
            });
            setContextMenuPos(null);
          }}
          onCut={() => {
            if (!handleRef.current) return;
            const { from, to } = handleRef.current.view.state.selection.main;
            void navigator.clipboard.writeText(handleRef.current.view.state.sliceDoc(from, to)).catch(() => {
              showToast('Could not cut to the clipboard.');
            });
            handleRef.current.view.dispatch(handleRef.current.view.state.replaceSelection(''));
            handleRef.current.view.focus();
            setContextMenuPos(null);
          }}
          onPaste={async () => {
            const view = handleRef.current?.view;
            if (!view) return;
            try {
              if (navigator.clipboard?.read) {
                const items = await navigator.clipboard.read();
                for (const item of items) {
                  const imgType = item.types.find((t) => t.startsWith('image/'));
                  if (imgType && imageContext) {
                    const blob = await item.getType(imgType);
                    const ext = imgType.split('/')[1] || 'png';
                    const result = await ingestImage(blob, imageContext, `pasted.${ext}`);
                    const md = `![image](${result.url})`;
                    view.dispatch(view.state.replaceSelection(md));
                    view.focus();
                    setContextMenuPos(null);
                    return;
                  }
                }
              }
              const text = await navigator.clipboard.readText();
              view.dispatch(view.state.replaceSelection(text));
              view.focus();
            } catch {
              showToast('Could not read the clipboard.');
            }
            setContextMenuPos(null);
          }}
          onDelete={() => {
            if (!handleRef.current) return;
            const { from, to } = handleRef.current.view.state.selection.main;
            handleRef.current.view.dispatch({ changes: { from, to } });
            handleRef.current.view.focus();
            setContextMenuPos(null);
          }}
          onAddNote={(note) => {
            void handleAddNote(note);
            setContextMenuPos(null);
          }}
          onInsertLink={() => {
            if (handleRef.current) {
              linkCommand.apply(handleRef.current.view);
            }
            setContextMenuPos(null);
          }}
          spellWord={spellHit?.word}
          onReplaceWord={handleReplaceWord}
        />,
        document.body
      )}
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
