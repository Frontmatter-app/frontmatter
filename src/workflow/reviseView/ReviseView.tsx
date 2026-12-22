import React, { useCallback, useEffect, useMemo, useState } from "react";
import * as Y from "yjs";
import { openEditorContextMenu } from "../../components/EditorContextMenu";
import { useWorkspace } from "../../workspace/WorkspaceProvider";
import { useWorkspacePermissions } from "../../permissions/useRepoPermissions";
import { useReviseEditor } from "./useReviseEditor";
import { getContextFromYdoc } from "../../images/imageContext";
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
    handleRef,
    focusMode,
    setEditorReadOnly,
    handleAddNote,
  } = useReviseEditor(ydoc, documentId);

  const imageContext = useMemo(() => {
    if (!ydoc) return null;
    return getContextFromYdoc(ydoc);
  }, [ydoc]);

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

  const onContextMenu = useCallback(
    (e: React.MouseEvent) => {
      const view = handleRef.current?.view;
      if (!view) return;
      void openEditorContextMenu(view, e, {
        imageContext,
        onAddNote: (note, range) => handleAddNote(note, range),
      });
    },
    [handleRef, imageContext, handleAddNote],
  );

  return (
    <div
      onContextMenu={onContextMenu}
      className={`w-full min-h-full pb-32 frontmatter-editor-container ${focusMode ? "focus-mode-active" : ""}`}
    >
      <ReadOnlyNotice reason={readOnlyReason} />
      <div ref={containerRef} dir="auto" className="w-full min-h-[300px]" data-stage="revise" />
    </div>
  );
}
