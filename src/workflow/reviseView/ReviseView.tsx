import React, { useEffect, useState } from "react";
import * as Y from "yjs";
import { EditorContextMenu } from "../../components/EditorContextMenu";
import { useWorkspace } from "../../workspace/WorkspaceProvider";
import { useWorkspacePermissions } from "../../permissions/useRepoPermissions";
import { useReviseEditor } from "./useReviseEditor";
import { ReadOnlyNotice, readOnlyReasonFor, type ReadOnlyReason } from "../../components/ReadOnlyNotice";

export function ReviseView({
  ydoc,
  documentId,
}: {
  ydoc: Y.Doc;
  documentId: string;
}) {
  const { documents } = useWorkspace();
  const perms = useWorkspacePermissions();
  const [readOnlyReason, setReadOnlyReason] = useState<ReadOnlyReason | null>(null);
  const {
    containerRef,
    focusMode,
    contextMenuPos,
    hasSelection,
    setEditorReadOnly,
    handleCopy,
    handleCut,
    handlePaste,
    handleDelete,
    handleAddNote,
    handleInsertLink,
    handleReplaceWord,
    spellHit,
    onCloseContextMenu,
  } = useReviseEditor(ydoc, documentId);

  useEffect(() => {
    if (!documentId) {
      setReadOnlyReason(null);
      setEditorReadOnly(false);
      return;
    }
    const doc = documents.find((d: any) => d.id === documentId);
    // The file's path, not the old `filePermissions` group list: rules in
    // `.frontmatter/permissions.toml` match paths, and the team document those
    // group ids named no longer exists.
    const reason = readOnlyReasonFor({
      canWrite: perms.canReviseFile((doc as any)?.file_path),
    });

    setReadOnlyReason(reason);
    setEditorReadOnly(reason !== null);
  }, [documentId, documents, perms, setEditorReadOnly]);

  return (
    <div
      className={`w-full min-h-full pb-32 frontmatter-editor-container ${focusMode ? "focus-mode-active" : ""}`}
    >
      <ReadOnlyNotice reason={readOnlyReason} />
      <div ref={containerRef} dir="auto" className="w-full min-h-[300px]" data-stage="revise" />
      <EditorContextMenu
        position={contextMenuPos}
        hasSelection={hasSelection}
        onClose={onCloseContextMenu}
        onCopy={handleCopy}
        onCut={handleCut}
        onPaste={handlePaste}
        onAddNote={handleAddNote}
        onInsertLink={handleInsertLink}
        onDelete={handleDelete}
        spellWord={spellHit?.word}
        onReplaceWord={handleReplaceWord}
      />
    </div>
  );
}
