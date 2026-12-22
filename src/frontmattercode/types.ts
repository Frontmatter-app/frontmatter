export type FrontmatterCodeLayout = 'split' | 'stacked' | 'editor' | 'preview';

export type FrontmatterCodeTheme = 'dark' | 'light' | 'minimal' | 'brutalist';

export type FrontmatterCodePreviewMode = 'auto' | 'live' | 'video';

export interface FrontmatterCodeFile {
  code: string;
  hidden?: boolean;
  readOnly?: boolean;
  highlightLines?: number[];
}

export interface FrontmatterCodeVideo {
  src: string;
  fallbackSrc?: string;
  poster?: string;
  loop?: boolean;
}

export interface FrontmatterCodeMeta {
  title?: string;
  activeFile?: string;
  entryHtml?: string;
  layout?: FrontmatterCodeLayout;
  theme?: FrontmatterCodeTheme;
  height?: number;
  hidden?: string[];
  readOnly?: string[];
  highlight?: number[] | string;
  console?: boolean | 'open';
  autoRun?: boolean;
  requires?: string[] | Record<string, string[]>;
  allow?: string | string[];
  video?: string | FrontmatterCodeVideo;
  previewMode?: FrontmatterCodePreviewMode;
}

export interface FrontmatterCodeExample {
  id?: string;
  title: string;
  files: Record<string, FrontmatterCodeFile>;
  activeFile?: string;
  entryHtml?: string;
  autoRun?: boolean;
  requires?: string[] | Record<string, string[]>;
  allow?: string | string[];
  video?: string | FrontmatterCodeVideo;
}

export interface FrontmatterCodeBlockSpec {
  /** Relative folder path from the document directory, e.g. `demos/counter`. */
  folder: string | null;
  layout?: FrontmatterCodeLayout;
  theme?: FrontmatterCodeTheme;
  height?: number;
  hidden: string[];
  highlightLines: number[];
  previewMode?: FrontmatterCodePreviewMode;
  browser?: string;
  browserVersion?: string;
  executable?: string;
  flags: string[];
  requires: string[];
  activeFile?: string;
  console?: boolean | 'open';
  /** Inline files parsed from inside the fence when no folder is provided. */
  inlineFiles: Record<string, string>;
}

export interface FrontmatterCodeLoadedFolder {
  meta: FrontmatterCodeMeta;
  /** All files in the folder (excluding `meta.json`), keyed by relative filename. */
  files: Record<string, string>;
}

/**
 * Port for reading, writing, and scaffolding sidecar demo folders.
 * Every UI widget talks to this port; never import a filesystem SDK directly
 * from a widget or React component.
 */
export interface FrontmatterCodeFolderPort {
  exists(folder: string): Promise<boolean>;
  readFolder(folder: string): Promise<FrontmatterCodeLoadedFolder>;
  writeFile(folder: string, fileName: string, content: string): Promise<void>;
  scaffoldDemo(folder: string, title?: string): Promise<FrontmatterCodeLoadedFolder>;
}
