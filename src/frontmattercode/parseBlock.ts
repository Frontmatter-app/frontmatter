import type {
  FrontmatterCodeBlockSpec,
  FrontmatterCodeFile,
  FrontmatterCodeLayout,
  FrontmatterCodeMeta,
  FrontmatterCodePreviewMode,
  FrontmatterCodeTheme,
} from './types';

const VALID_LAYOUTS = new Set<FrontmatterCodeLayout>(['split', 'stacked', 'editor', 'preview']);
const VALID_THEMES = new Set<FrontmatterCodeTheme>(['dark', 'light', 'minimal', 'brutalist']);
const VALID_PREVIEW_MODES = new Set<FrontmatterCodePreviewMode>(['auto', 'live', 'video']);

/**
 * Parses a line-highlight specification like `"4, 14-18"` or `[4, 14, 15]`
 * into a sorted, de-duplicated array of 1-based line numbers.
 */
export function parseLineHighlights(input: string | number[] | undefined): number[] {
  if (!input) return [];
  const lines = new Set<number>();

  if (Array.isArray(input)) {
    for (const num of input) {
      if (Number.isInteger(num) && num >= 1) lines.add(num);
    }
    return Array.from(lines).sort((a, b) => a - b);
  }

  for (const part of input.split(',')) {
    const token = part.trim();
    if (!token) continue;
    const range = /^(\d+)\s*-\s*(\d+)$/.exec(token);
    if (range) {
      const start = Number.parseInt(range[1], 10);
      const end = Number.parseInt(range[2], 10);
      const lo = Math.max(1, Math.min(start, end));
      const hi = Math.max(start, end);
      for (let i = lo; i <= hi && i - lo < 500; i++) lines.add(i);
    } else if (/^\d+$/.test(token)) {
      const n = Number.parseInt(token, 10);
      if (n >= 1) lines.add(n);
    }
  }

  return Array.from(lines).sort((a, b) => a - b);
}

const INLINE_FILE_MARKER = /^(?:\/\/|\/\*|<!--|#)\s*---\s*([^\s]+?)\s*---\s*(?:\*\/|-->)?\s*$/;

/**
 * Checks whether a code fence info string starts a `frontmattercode` block and
 * returns the optional sidecar folder path.
 */
export function parseBlockFenceInfo(info: string): { folder: string | null } | null {
  const trimmed = info.trim();
  if (!trimmed) return null;

  const match = /^(?:sandbox|play)(?:\s+(.*))?$/i.exec(trimmed);
  if (!match) return null;

  const rawFolder = match[1]?.trim() ?? '';
  if (!rawFolder) return { folder: null };

  const safeFolder = normalizeSafeFolder(rawFolder);
  return { folder: safeFolder };
}

/**
 * Normalizes a relative folder path and rejects traversal outside the
 * document directory (`..` segments or leading slashes / drive letters).
 */
export function normalizeSafeFolder(raw: string): string | null {
  const cleaned = raw.trim().replace(/^['"]|['"]$/g, '').replace(/\\/g, '/').replace(/\/+$/, '');
  if (!cleaned) return null;
  if (cleaned.startsWith('/') || /^[a-zA-Z]:/.test(cleaned)) return null;

  const segments = cleaned.split('/').filter(Boolean);
  if (segments.length === 0 || segments.some((seg) => seg === '..' || seg === '.')) {
    return null;
  }

  return segments.join('/');
}

function parseBool(value: string): boolean | undefined {
  const v = value.toLowerCase();
  if (v === 'true' || v === '1' || v === 'yes') return true;
  if (v === 'false' || v === '0' || v === 'no') return false;
  return undefined;
}

function parseInlineFiles(body: string): Record<string, string> {
  const lines = body.split('\n');
  const files: Record<string, string> = {};
  let currentName: string | null = null;
  let buffer: string[] = [];

  const flush = () => {
    if (currentName) {
      files[currentName] = buffer.join('\n').trimEnd() + '\n';
    }
    buffer = [];
  };

  for (const line of lines) {
    const marker = INLINE_FILE_MARKER.exec(line.trim());
    if (marker) {
      flush();
      currentName = marker[1];
      continue;
    }
    if (currentName) {
      buffer.push(line);
    }
  }
  flush();

  return files;
}

/**
 * Parses a fenced `frontmattercode` block's info string and body into a spec.
 */
export function parseFrontmatterCodeBlock(
  info: string,
  body: string,
): FrontmatterCodeBlockSpec | null {
  const header = parseBlockFenceInfo(info);
  if (!header) return null;

  const spec: FrontmatterCodeBlockSpec = {
    folder: header.folder,
    hidden: [],
    highlightLines: [],
    flags: [],
    requires: [],
    inlineFiles: {},
  };

  const inlineFiles = parseInlineFiles(body);
  if (Object.keys(inlineFiles).length > 0) {
    spec.inlineFiles = inlineFiles;
  }

  const lines = body.split('\n');
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (INLINE_FILE_MARKER.test(line)) break;

    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;

    const key = line.slice(0, colonIdx).trim().toLowerCase();
    const value = line.slice(colonIdx + 1).trim();
    if (!value) continue;

    switch (key) {
      case 'layout':
        if (VALID_LAYOUTS.has(value as FrontmatterCodeLayout)) {
          spec.layout = value as FrontmatterCodeLayout;
        }
        break;
      case 'preview-only':
      case 'previewonly': {
        const flag = parseBool(value);
        if (flag === true) spec.layout = 'preview';
        else if (flag === false && !spec.layout) spec.layout = 'split';
        break;
      }
      case 'theme':
        if (VALID_THEMES.has(value as FrontmatterCodeTheme)) {
          spec.theme = value as FrontmatterCodeTheme;
        }
        break;
      case 'height': {
        const parsed = Number.parseInt(value, 10);
        if (Number.isFinite(parsed) && parsed >= 120 && parsed <= 1600) {
          spec.height = parsed;
        }
        break;
      }
      case 'hidden':
        spec.hidden = value
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean);
        break;
      case 'highlight':
      case 'highlights':
        spec.highlightLines = parseLineHighlights(value);
        break;
      case 'preview':
        if (VALID_PREVIEW_MODES.has(value as FrontmatterCodePreviewMode)) {
          spec.previewMode = value as FrontmatterCodePreviewMode;
        }
        break;
      case 'browser':
        spec.browser = value;
        break;
      case 'flags':
        spec.flags = value
          .split(/\s+/)
          .map((item) => item.trim())
          .filter(Boolean);
        break;
      case 'requires':
        spec.requires = value
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean);
        break;
      case 'active':
      case 'activefile':
        spec.activeFile = value;
        break;
      case 'console':
        if (value === 'open') {
          spec.console = 'open';
        } else {
          const flag = parseBool(value);
          if (flag !== undefined) spec.console = flag;
        }
        break;
      default:
        break;
    }
  }

  return spec;
}

/**
 * Determines whether a file in a demo folder should run unseen in the
 * background (`hidden: true`).
 */
export function isHiddenBackgroundFile(
  fileName: string,
  meta: FrontmatterCodeMeta,
  blockHidden: readonly string[],
): boolean {
  const baseName = fileName.split('/').pop() ?? fileName;
  if (baseName.startsWith('_')) return true;
  if (meta.hidden?.includes(fileName) || meta.hidden?.includes(baseName)) return true;
  if (blockHidden.includes(fileName) || blockHidden.includes(baseName)) return true;
  return false;
}

/**
 * Builds the `PlaygroundExample.files` map expected by `@frontmattercode/react`.
 */
export function buildFrontmatterCodeFiles(
  rawFiles: Record<string, string>,
  meta: FrontmatterCodeMeta,
  blockHidden: readonly string[],
  blockHighlightLines: readonly number[] = [],
  activeFile?: string,
): Record<string, FrontmatterCodeFile> {
  const result: Record<string, FrontmatterCodeFile> = {};
  const readOnlySet = new Set(meta.readOnly ?? []);
  const targetActive = activeFile ?? meta.activeFile;
  const highlights =
    blockHighlightLines.length > 0
      ? [...blockHighlightLines]
      : parseLineHighlights(meta.highlight);

  for (const [name, code] of Object.entries(rawFiles)) {
    const hidden = isHiddenBackgroundFile(name, meta, blockHidden);
    const readOnly = readOnlySet.has(name);
    const applyHighlights = highlights.length > 0 && name === targetActive;
    result[name] = {
      code,
      ...(hidden ? { hidden: true } : {}),
      ...(readOnly ? { readOnly: true } : {}),
      ...(applyHighlights ? { highlightLines: highlights } : {}),
    };
  }

  return result;
}
