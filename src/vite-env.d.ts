/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_GITHUB_CLIENT_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

interface Window {
  __pendingScrollLine?: number;
}

declare module 'virtual:frontmattercode-react' {
  import type { ComponentType } from 'react';
  import type { FrontmatterCodeComponentProps } from './frontmattercode/loader';
  export const Playground: ComponentType<FrontmatterCodeComponentProps> | null;
}
