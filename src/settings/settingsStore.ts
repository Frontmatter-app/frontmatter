import { create } from "zustand";
import type { CommitPolicy } from "../forge/commitPolicy";
import type { ReviewTier } from "../review/reviewTiers";
import {
  DEFAULT_LANGUAGE,
  isSupportedLanguage,
  setAppLanguage,
  type LanguageCode,
} from "../i18n";
import {
  updateThemeConfig, 
  githubLightDefault,
  githubLightHighContrast,
  githubLightColorblind,
  githubDarkDefault,
  githubDarkHighContrast,
  githubDarkColorblind,
  githubDarkDimmed,
  githubLightLegacy,
  githubDarkLegacy,
  EditorThemeConfig
} from "../editor/themes/themeConfig";



export type GitHubThemeId = 
  | "github_light_default"
  | "github_light_high_contrast"
  | "github_light_colorblind"
  | "github_dark_default"
  | "github_dark_high_contrast"
  | "github_dark_colorblind"
  | "github_dark_dimmed"
  | "github_light_legacy"
  | "github_dark_legacy"
  | "custom";

export interface LivePreviewElementSettings {
  headings: boolean;
  bold: boolean;
  italic: boolean;
  strikethrough: boolean;
  inlineCode: boolean;
  links: boolean;
  images: boolean;
  checkboxes: boolean;
  tables: boolean;
  fencedCode: boolean;
  math: boolean;
  diagrams: boolean;
  blockquotes: boolean;
  blockTags: boolean;
}

export type LivePreviewElementKey = keyof LivePreviewElementSettings;
export type LivePreviewHideSyntaxKey = Exclude<LivePreviewElementKey, "tables" | "fencedCode" | "diagrams">;
export type LivePreviewHideSyntaxSettings = Record<LivePreviewHideSyntaxKey, boolean>;

export interface LivePreviewSettings extends LivePreviewElementSettings {
  hideSyntax: LivePreviewHideSyntaxSettings;
}

export interface VersionControlSettings {
  enabled: boolean;
  /**
   * When an open document is committed to its repository automatically.
   *
   * Explicit by default, which is deliberately more conservative than
   * `DEFAULT_COMMIT_POLICY` in `forge/commitPolicy.ts`. That default describes a
   * document whose only home is the repository, where a flush on the last peer
   * leaving is what makes closing the room safe. A workspace document is also a
   * file on disk and a row in the local database, so nothing is at risk if it is
   * not committed — and a commit appearing in someone's repository because they
   * closed a tab is a surprise, not a convenience.
   */
  commitPolicy: CommitPolicy;
}

export interface Settings {
  language: LanguageCode;
  autoSave: boolean;
  themeType: GitHubThemeId;
  customColors: {
    textColor: string;
    backgroundColor: string;
    secondaryBgColor: string;
    noteBgColor: string;
    caretColor: string;
    selectionBgColor: string;
    linkColor: string;
  };
  fontFamily: string;
  fontSize: string;
  lineHeight: string;
  editorWidth: "narrow" | "medium" | "wide" | "full";
  typewriterMode: boolean;
  spellCheck: boolean;
  /** Offline grammar and spelling checking via Harper. */
  grammarCheck: boolean;
  /** Harper dialect. Native spell check follows the OS language on its own. */
  grammarDialect: "american" | "british" | "canadian" | "australian" | "indian";
  /** Highlight externally pasted text until edited. */
  showProvenance: boolean;
  /** Optional interactive playground blocks (```frontmattercode <folder>). */
  frontmatterCodeEnabled: boolean;
  /** Revise-mode autocorrect: typos, sentence capitalization, stray spacing. */
  autoCorrect: boolean;
  /** Revise-mode curly quotes, em dashes and ellipses. */
  smartPunctuation: boolean;
  /** When on, Revise records edits as suggestions instead of applying them. */
  trackChanges: boolean;
  /** Optional local llama.cpp grammar model (explicit opt-in; off by default). */
  localLlmEnabled: boolean;
  /** Active downloaded GGUF model ID when localLlmEnabled is true. */
  localLlmModelId: string | null;
  /** Language passed to the local grammar model ("auto" detects per paragraph). */
  localLlmLanguage: string;
  /** Local adaptive learning from accepted/dismissed rules and edits. */
  adaptiveLearning: boolean;
  /** Which review tiers Revise shows. Correctness only until the writer asks for more. */
  reviewTiers: ReviewTier[];
  /** Feature ids explicitly turned off in Advanced settings. */
  disabledFeatures: string[];
  iconStyle: "clean" | "minimal" | "bold";
  livePreview: LivePreviewSettings;
  versionControl: VersionControlSettings;
}

interface SettingsStore {
  settings: Settings;
  isSettingsOpen: boolean;
  activeSettingsCategory: string;
  updateSettings: (newSettings: Partial<Settings>) => void;
  openSettings: (category?: string) => void;
  closeSettings: () => void;
}

export const DEFAULT_LIVE_PREVIEW_HIDE_SYNTAX: LivePreviewHideSyntaxSettings = {
  headings: false,
  bold: false,
  italic: false,
  strikethrough: false,
  inlineCode: false,
  links: true,
  images: true,
  checkboxes: true,
  math: true,
  blockquotes: false,
  blockTags: true,
};

export const DEFAULT_LIVE_PREVIEW: LivePreviewSettings = {
  headings: true,
  bold: true,
  italic: true,
  strikethrough: true,
  inlineCode: true,
  links: true,
  images: true,
  checkboxes: true,
  tables: true,
  fencedCode: true,
  math: true,
  diagrams: true,
  blockquotes: true,
  blockTags: true,
  hideSyntax: { ...DEFAULT_LIVE_PREVIEW_HIDE_SYNTAX },
};

export const DEFAULT_VERSION_CONTROL: VersionControlSettings = {
  enabled: true,
  commitPolicy: 'explicit',
};

export const DEFAULT_SETTINGS: Settings = {
  language: DEFAULT_LANGUAGE,
  autoSave: true,
  themeType: "github_light_default",
  customColors: {
    textColor: githubLightDefault.textColor,
    backgroundColor: githubLightDefault.backgroundColor,
    secondaryBgColor: githubLightDefault.secondaryBgColor,
    noteBgColor: githubLightDefault.noteBgColor,
    caretColor: githubLightDefault.caretColor,
    selectionBgColor: githubLightDefault.selectionBgColor,
    linkColor: githubLightDefault.linkColor,
  },
  fontFamily: '"Inter", sans-serif',
  fontSize: "16px",
  lineHeight: "1.6",
  editorWidth: "medium",
  typewriterMode: false,
  spellCheck: true,
  grammarCheck: true,
  grammarDialect: "american",
  showProvenance: true,
  frontmatterCodeEnabled: true,
  autoCorrect: true,
  smartPunctuation: true,
  trackChanges: false,
  localLlmEnabled: false,
  localLlmModelId: null,
  localLlmLanguage: "auto",
  adaptiveLearning: true,
  reviewTiers: ["correctness"],
  disabledFeatures: [],
  iconStyle: "clean",
  livePreview: { ...DEFAULT_LIVE_PREVIEW },
  versionControl: { ...DEFAULT_VERSION_CONTROL },
};

export function applyThemeFromSettings(settings: Settings) {
  let themeObj: Partial<EditorThemeConfig> = {};
  switch (settings.themeType) {
    case "github_light_default":
      themeObj = { ...githubLightDefault };
      break;
    case "github_light_high_contrast":
      themeObj = { ...githubLightHighContrast };
      break;
    case "github_light_colorblind":
      themeObj = { ...githubLightColorblind };
      break;
    case "github_dark_default":
      themeObj = { ...githubDarkDefault };
      break;
    case "github_dark_high_contrast":
      themeObj = { ...githubDarkHighContrast };
      break;
    case "github_dark_colorblind":
      themeObj = { ...githubDarkColorblind };
      break;
    case "github_dark_dimmed":
      themeObj = { ...githubDarkDimmed };
      break;
    case "github_light_legacy":
      themeObj = { ...githubLightLegacy };
      break;
    case "github_dark_legacy":
      themeObj = { ...githubDarkLegacy };
      break;
    case "custom":
      themeObj = {
        ...githubLightDefault,
        textColor: settings.customColors.textColor,
        backgroundColor: settings.customColors.backgroundColor,
        secondaryBgColor: settings.customColors.secondaryBgColor,
        noteBgColor: settings.customColors.noteBgColor,
        caretColor: settings.customColors.caretColor,
        selectionBgColor: settings.customColors.selectionBgColor,
        linkColor: settings.customColors.linkColor,
      };
      break;
    default:
      themeObj = { ...githubLightDefault };
  }
  
  // Apply font + spacing settings
  themeObj.fontFamily = settings.fontFamily;
  themeObj.headingFontFamily = settings.fontFamily;
  themeObj.fontSize = settings.fontSize;
  themeObj.lineHeight = settings.lineHeight ?? "1.6";
  
  updateThemeConfig(themeObj);
}

const loadSettings = (): Settings => {
  try {
    const saved = localStorage.getItem("frontmatter_settings");
    if (saved) {
      const parsed = JSON.parse(saved);
      const merged = { ...DEFAULT_SETTINGS, ...parsed };
      // Deep merge nested livePreview object
      if (parsed.livePreview) {
        merged.livePreview = { ...DEFAULT_LIVE_PREVIEW, ...parsed.livePreview };
        merged.livePreview.hideSyntax = {
          ...DEFAULT_LIVE_PREVIEW_HIDE_SYNTAX,
          ...(parsed.livePreview.hideSyntax ?? {}),
        };
      }
      if (parsed.versionControl) {
        merged.versionControl = { ...DEFAULT_VERSION_CONTROL, ...parsed.versionControl };
      }
      if (!Array.isArray(parsed.disabledFeatures)) {
        merged.disabledFeatures = [];
      }
      if (!isSupportedLanguage(merged.language)) {
        merged.language = DEFAULT_LANGUAGE;
      }
      setAppLanguage(merged.language);
      // Apply theme on load
      applyThemeFromSettings(merged);
      return merged;
    }
  } catch (e) {
    console.error("Failed to load settings:", e);
  }
  setAppLanguage(DEFAULT_SETTINGS.language);
  // Apply default theme
  applyThemeFromSettings(DEFAULT_SETTINGS);
  return DEFAULT_SETTINGS;
};

export const useSettingsStore = create<SettingsStore>((set, get) => ({
  settings: loadSettings(),
  isSettingsOpen: false,
  activeSettingsCategory: "editor",
  openSettings: (category) => set({ isSettingsOpen: true, activeSettingsCategory: category || "editor" }),
  closeSettings: () => set({ isSettingsOpen: false }),
  updateSettings: (newSettings) => {
    set((state) => {
      const updated = { ...state.settings, ...newSettings };
      if (!isSupportedLanguage(updated.language)) {
        updated.language = DEFAULT_LANGUAGE;
      }
      try {
        localStorage.setItem("frontmatter_settings", JSON.stringify(updated));
      } catch (e) {}
      setAppLanguage(updated.language);
      applyThemeFromSettings(updated);
      return { settings: updated };
    });
  },

}));

// Helper functions for non-React contexts
export const getSettings = () => useSettingsStore.getState().settings;
export const updateSettings = (newSettings: Partial<Settings>) =>
  useSettingsStore.getState().updateSettings(newSettings);
export const isFeatureEnabled = (featureId: string): boolean =>
  !(useSettingsStore.getState().settings.disabledFeatures ?? []).includes(featureId);
