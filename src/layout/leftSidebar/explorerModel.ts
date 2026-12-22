/**
 * The explorer's node model.
 *
 * The sidebar once merged disk files and cloud documents into one tree of
 * `FileNode`, using magic prefixes on `path` (`__cloud__:`, `__cloud_dir__:`)
 * as a stand-in for a type tag. Every consumer then re-derived the node's kind
 * by sniffing that string, which is how destinations ended up unguarded, cloud
 * folders ended up unrenameable, and duplicate cloud paths ended up rendering
 * as indistinguishable twins.
 *
 * Here the kind is part of the type. A node knows which source owns it, and
 * `key` is a stable identity usable as both a React key and an expansion-state
 * key without colliding across sources — which is what keeps the seam open for
 * the second source, now that the Firestore one is gone.
 */

import type { FileNode } from '../../workspace/workspaceTypes';

/**
 * There is one source, and the type is still a union of one.
 *
 * The explorer is built to render several trees side by side, and the source
 * that used to sit beside this one read a Firestore collection. A
 * repository-backed pane is the shape that replaces it, so the seam stays;
 * collapsing it to a bare string now would only have to be undone.
 */
export type ExplorerSourceId = 'local';

export interface ExplorerNode {
  /** Stable, globally unique identity. Never derived from sibling position. */
  key: string;
  name: string;
  isDir: boolean;
  source: ExplorerSourceId;
  /** Absolute path on disk. Empty string for a source root. */
  path: string;
  children?: ExplorerNode[];
}

export const localNodeKey = (path: string) => `local:${path}`;

/** Directories first, then case-insensitive natural name order. */
function compareNodes(a: ExplorerNode, b: ExplorerNode): number {
  if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
  return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
}

function sortTree(node: ExplorerNode): ExplorerNode {
  if (!node.children) return node;
  return {
    ...node,
    children: node.children.map(sortTree).sort(compareNodes),
  };
}

/** Converts the directory tree Rust reports into explorer nodes. */
export function buildLocalTree(tree: FileNode | null): ExplorerNode | null {
  if (!tree) return null;

  const convert = (node: FileNode): ExplorerNode => ({
    key: localNodeKey(node.path),
    name: node.name,
    isDir: node.is_dir,
    source: 'local',
    path: node.path,
    children: node.is_dir ? (node.children ?? []).map(convert) : undefined,
  });

  return sortTree(convert(tree));
}

export function isDescendantPath(ancestor: string, candidate: string): boolean {
  if (!ancestor) return true;
  return candidate === ancestor || candidate.startsWith(`${ancestor}/`);
}

/** Depth-first walk, parents before children. */
export function walkTree(node: ExplorerNode, visit: (node: ExplorerNode) => void): void {
  visit(node);
  for (const child of node.children ?? []) walkTree(child, visit);
}

/**
 * Filters a tree by case-insensitive substring match against node names.
 * Keeps any folder that matches directly or contains a matching descendant.
 */
export function filterTree(node: ExplorerNode, rawQuery: string): ExplorerNode | null {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return node;

  const matches = node.name.toLowerCase().includes(query);
  if (!node.isDir) {
    return matches ? node : null;
  }

  const filteredChildren = (node.children ?? [])
    .map(child => filterTree(child, query))
    .filter((child): child is ExplorerNode => child !== null);

  if (matches || filteredChildren.length > 0) {
    return { ...node, children: matches && filteredChildren.length === 0 ? node.children : filteredChildren };
  }

  return null;
}
