import {
  Blocks,
  Eye,
  GitBranch,
  Palette,
  Sparkles,
  Type,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export interface SettingsCategorySpec {
  id: string;
  label: string;
  /** Searchable summary for the category. */
  description: string;
  icon: LucideIcon;
  /** Extra search terms that do not appear in the label. */
  keywords?: string[];
}

export interface SettingsGroupSpec {
  id: string;
  label: string;
  categories: SettingsCategorySpec[];
}

export const SETTINGS_NAV: SettingsGroupSpec[] = [
  {
    id: 'workspace',
    label: 'Workspace',
    categories: [
      {
        id: 'editor',
        label: 'Editor',
        description: 'Autosave, layout, typography, and writing tools.',
        icon: Type,
        keywords: [
          'general',
          'autosave',
          'width',
          'font',
          'size',
          'line height',
          'typewriter',
          'spellcheck',
          'grammar',
          'dialect',
          'autocorrect',
          'smart punctuation',
          'track changes',
          'provenance',
        ],
      },
      {
        id: 'preview',
        label: 'Live Preview',
        description: 'How Markdown renders as you write.',
        icon: Eye,
        keywords: ['markdown', 'math', 'katex', 'mermaid', 'diagram', 'inline'],
      },
      {
        id: 'appearance',
        label: 'Appearance',
        description: 'Language, themes, icon style, and custom colour overrides.',
        icon: Palette,
        keywords: ['language', 'locale', 'i18n', 'translation', 'dark', 'light', 'theme', 'icon', 'colour', 'color', 'accent', 'highlight', 'palette'],
      },
      {
        id: 'localModel',
        label: 'Local Model',
        description: 'Offline GGUF models, language, and adaptive writing profile.',
        icon: Sparkles,
        keywords: ['llm', 'ai', 'llama', 'gguf', 'grammar', 'language', 'multilingual', 'profile'],
      },
    ],
  },
  {
    id: 'system',
    label: 'System',
    categories: [
      {
        id: 'versionControl',
        label: 'Version Control',
        description: 'Git integration, commits, and remotes.',
        icon: GitBranch,
        keywords: ['git', 'commit', 'branch', 'remote', 'push', 'pull'],
      },
      {
        id: 'advanced',
        label: 'Advanced',
        description: 'Enable or disable optional app features and extensions.',
        icon: Blocks,
        keywords: [
          'features',
          'modules',
          'flags',
          'toggle',
          'disable',
          'enable',
          'frontmattercode',
          'playground',
          'drawing',
          'metrics',
          'activity',
          'references',
          'annotations',
          'focus',
          'inline preview',
        ],
      },
    ],
  },
];

/** Returns the visible settings categories. */
export function visibleSettingsNav(
  groups: SettingsGroupSpec[] = SETTINGS_NAV,
): SettingsGroupSpec[] {
  return groups.filter((group) => group.categories.length > 0);
}

function categoryMatches(category: SettingsCategorySpec, query: string): boolean {
  const haystack = [category.label, category.description, ...(category.keywords ?? [])]
    .join(' ')
    .toLowerCase();
  return haystack.includes(query);
}

/**
 * Narrows the navigation to categories matching `query`.
 *
 * An empty or whitespace-only query leaves the navigation untouched, so search
 * never hides everything just because the field was focused.
 */
export function searchSettingsNav(
  groups: SettingsGroupSpec[],
  query: string,
): SettingsGroupSpec[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return groups;

  return groups
    .map((group) => ({
      ...group,
      categories: group.categories.filter((category) => categoryMatches(category, needle)),
    }))
    .filter((group) => group.categories.length > 0);
}

/** All categories across every group, in display order. */
export function flattenCategories(groups: SettingsGroupSpec[]): SettingsCategorySpec[] {
  return groups.flatMap((group) => group.categories);
}

export function findCategory(
  groups: SettingsGroupSpec[],
  id: string,
): SettingsCategorySpec | undefined {
  return flattenCategories(groups).find((category) => category.id === id);
}

/**
 * Picks the category to show.
 *
 * Falls back to the first available one when the stored selection has been
 * filtered away — by a search, or by a plan that no longer includes it.
 */
export function resolveActiveCategory(
  groups: SettingsGroupSpec[],
  requested: string | undefined,
): string | undefined {
  if (requested && findCategory(groups, requested)) return requested;
  return flattenCategories(groups)[0]?.id;
}
