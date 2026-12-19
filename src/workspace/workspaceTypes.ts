
export const isPathInside = (parent: string, child: string) => {
  const parentNormalized = parent.replace(/\/+$/, '');
  const childNormalized = child.replace(/\/+$/, '');
  if (childNormalized === parentNormalized) return true;
  return childNormalized.startsWith(parentNormalized + '/');
};

export interface FileNode {
  name: string;
  path: string;
  is_dir: boolean;
  children?: FileNode[];
}

export interface WorkspaceContextType {
  documents: import('../types').DocumentMeta[];
  openTabs: string[];
  currentDocumentId: string | null;
  workspacePath: string | null;
  isInitializing: boolean;
  directoryTree: FileNode | null;
  refreshDirectoryTree: () => Promise<void>;
  /** Re-reads the workspace's documents from the local database. */
  refreshDocuments: () => Promise<unknown>;
  openWorkspace: () => void;
  openDocument: (id: string) => void;
  closeDocument: (id: string) => void;
  createDocument: (title?: string) => Promise<void>;
  createBlankDocument: (title?: string) => Promise<string | null>;
  openExternalDocument: () => Promise<void>;
  deleteDocument: (id: string) => Promise<void>;
  openFileFromPath: (path: string) => Promise<void>;
  createFileInWorkspace: (parentDir: string, name: string) => Promise<void>;
  createFolderInWorkspace: (parentDir: string, name: string) => Promise<void>;
  deleteFileOrFolderFromWorkspace: (path: string) => Promise<void>;
  activeHeading: string | null;
  setActiveHeading: (heading: string | null) => void;
  activeVersionId: string | null;
  setActiveVersionId: (id: string | null) => void;
  activeAnnotationId: string | null;
  setActiveAnnotationId: (id: string | null) => void;
  activeSuggestionId: string | null;
  setActiveSuggestionId: (id: string | null) => void;
  showHidden: boolean;
  toggleShowHidden: () => void;
}
