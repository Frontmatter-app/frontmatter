import type { ComponentType } from 'react';
import type {
  FrontmatterCodeExample,
  FrontmatterCodeFile,
  FrontmatterCodeLayout,
  FrontmatterCodeTheme,
} from './types';

export interface FrontmatterCodeComponentProps {
  example: FrontmatterCodeExample;
  layout?: FrontmatterCodeLayout;
  theme?: FrontmatterCodeTheme;
  themeOverrides?: Record<string, string>;
  height?: string | number;
  features?: {
    tabs?: 'auto' | boolean;
    steps?: boolean;
    addressBar?: 'auto' | boolean;
    console?: boolean | 'open';
    lineNumbers?: boolean;
    previewMode?: 'auto' | 'live' | 'video';
  };
  onFilesChange?: (files: Record<string, FrontmatterCodeFile>) => void;
}

export interface FrontmatterCodeModule {
  Playground: ComponentType<FrontmatterCodeComponentProps>;
}

let cachedModule: Promise<FrontmatterCodeModule | null> | null = null;
let resolvedModule: FrontmatterCodeModule | null | undefined;

export function getLoadedFrontmatterCodeModule(): FrontmatterCodeModule | null | undefined {
  return resolvedModule;
}

/**
 * Lazily loads `@frontmattercode/react` via `virtual:frontmattercode-react` only
 * when a document renders a `frontmattercode` block.
 */
export function loadFrontmatterCodeModule(): Promise<FrontmatterCodeModule | null> {
  if (!cachedModule) {
    cachedModule = (async () => {
      try {
        const mod = await import('virtual:frontmattercode-react');
        if (!mod || typeof mod.Playground !== 'function') {
          resolvedModule = null;
          return null;
        }
        resolvedModule = { Playground: mod.Playground };
        return resolvedModule;
      } catch {
        resolvedModule = null;
        return null;
      }
    })();
  }
  return cachedModule;
}

export function resetFrontmatterCodeLoaderCache(): void {
  cachedModule = null;
  resolvedModule = undefined;
}
