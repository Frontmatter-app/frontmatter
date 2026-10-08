import { describe, expect, it } from 'vitest';
import {
  buildLocalTree,
  isDescendantPath,
  walkTree,
  type ExplorerNode,
} from './explorerModel';
import type { DocumentMeta } from '../../types';
import type { FileNode } from '../../workspace/workspaceTypes';

const doc = (id: string, path: string, extra: Partial<DocumentMeta> = {}): DocumentMeta => ({
  id,
  title: path.split('/').pop() || id,
  content: '',
  stage: 'write',
  focus_mode: false,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  word_count: 0,
  ...extra,
});

const names = (node: ExplorerNode | null) => (node?.children ?? []).map(child => child.name);

const find = (root: ExplorerNode, name: string): ExplorerNode | undefined => {
  let found: ExplorerNode | undefined;
  walkTree(root, node => { if (!found && node.name === name) found = node; });
  return found;
};

describe('buildLocalTree', () => {
  const tree: FileNode = {
    name: 'workspace',
    path: '/w',
    is_dir: true,
    children: [
      { name: 'b.md', path: '/w/b.md', is_dir: false },
      { name: 'chapters', path: '/w/chapters', is_dir: true, children: [
        { name: 'one.md', path: '/w/chapters/one.md', is_dir: false },
      ] },
      { name: 'a.md', path: '/w/a.md', is_dir: false },
    ],
  };

  it('keys nodes by path rather than sibling position', () => {
    const built = buildLocalTree(tree)!;
    expect(built.key).toBe('local:/w');
    expect(find(built, 'one.md')!.key).toBe('local:/w/chapters/one.md');
  });

  it('puts directories first, then sorts by name', () => {
    expect(names(buildLocalTree(tree))).toEqual(['chapters', 'a.md', 'b.md']);
  });

  it('returns null without a directory tree', () => {
    expect(buildLocalTree(null)).toBeNull();
  });
});
