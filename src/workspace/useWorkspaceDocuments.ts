/**
 * The documents in the current workspace.
 *
 * This used to merge two lists: the local SQLite index, and a live Firestore
 * subscription of "cloud documents" belonging to a user or a team. The second
 * one is gone — a document is a file in a git repository, so the workspace
 * folder already *is* the list — and with it went the merge, the group-id
 * filtering that decided which of a team's documents you were allowed to see,
 * and the `cloudDocumentIds` set that told the CRDT layer which documents to
 * push.
 *
 * What is left is a thin wrapper over local state. It stays a hook rather than
 * being inlined into `WorkspaceProvider` because `setLocalDocuments` is handed
 * to the fetch and operation layers, and having one owner of that state is
 * still worth a file.
 */
import { useState } from 'react';
import type { DocumentMeta } from '../types';

export function useWorkspaceDocuments() {
  const [documents, setDocuments] = useState<DocumentMeta[]>([]);

  return { documents, setDocuments };
}
