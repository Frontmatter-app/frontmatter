/**
 * Classifies workspace files by extension so opening a file in the explorer
 * routes it to the right handler instead of blindly importing binaries into
 * the document database as UTF-8 markdown.
 */

export type ExplorerFileKind = 'markdown' | 'text' | 'image' | 'unsupported';

const MARKDOWN_EXTENSIONS = new Set(['md', 'markdown', 'mdx', 'mkd']);
const IMAGE_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'avif', 'bmp', 'ico',
]);
const TEXT_EXTENSIONS = new Set(['txt', 'text']);

export function fileExtension(fileNameOrPath: string): string {
  const base = fileNameOrPath.split(/[\\/]/).pop() ?? fileNameOrPath;
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return '';
  return base.slice(dot + 1).toLowerCase();
}

export function classifyExplorerFile(fileNameOrPath: string): ExplorerFileKind {
  const ext = fileExtension(fileNameOrPath);
  if (MARKDOWN_EXTENSIONS.has(ext)) return 'markdown';
  if (IMAGE_EXTENSIONS.has(ext)) return 'image';
  if (TEXT_EXTENSIONS.has(ext)) return 'text';
  return 'unsupported';
}

export function isImageFile(fileNameOrPath: string): boolean {
  return classifyExplorerFile(fileNameOrPath) === 'image';
}

/**
 * Formats a markdown image reference using a workspace-relative path when
 * possible so links stay portable across machines.
 */
export function formatMarkdownImageLink(
  filePath: string,
  workspacePath: string | null,
): string {
  const normalizedFile = filePath.replace(/\\/g, '/');
  const fileName = normalizedFile.split('/').pop() ?? normalizedFile;
  const dot = fileName.lastIndexOf('.');
  const alt = dot > 0 ? fileName.slice(0, dot) : fileName;

  let href = normalizedFile;
  if (workspacePath) {
    const normalizedRoot = workspacePath.replace(/\\/g, '/').replace(/\/+$/, '');
    if (normalizedFile.startsWith(`${normalizedRoot}/`)) {
      href = `./${normalizedFile.slice(normalizedRoot.length + 1)}`;
    }
  }

  return `![${alt}](${href})`;
}
