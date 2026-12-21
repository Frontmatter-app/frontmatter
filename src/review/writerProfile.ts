import { create } from "zustand";

export interface RuleStats {
  accepted: number;
  dismissed: number;
}

export interface LearnedEdit {
  original: string;
  replacement: string;
  count: number;
}

export interface WriterProfileData {
  ruleStats: Record<string, RuleStats>;
  personalDictionary: string[];
  preferredEdits: LearnedEdit[];
}

const STORAGE_KEY = "frontmatter_writer_profile_v1";
const MAX_PREFERRED_EDITS = 200;
const AUTO_SUPPRESS_MIN_DISMISSALS = 5;
const AUTO_SUPPRESS_MAX_ACCEPT_RATE = 0.2;

export const EMPTY_WRITER_PROFILE: WriterProfileData = {
  ruleStats: {},
  personalDictionary: [],
  preferredEdits: [],
};

function readFromStorage(): WriterProfileData {
  try {
    if (typeof localStorage === "undefined") return cloneProfile(EMPTY_WRITER_PROFILE);
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return cloneProfile(EMPTY_WRITER_PROFILE);
    const parsed = JSON.parse(raw) as Partial<WriterProfileData>;
    return {
      ruleStats: parsed.ruleStats && typeof parsed.ruleStats === "object" ? parsed.ruleStats : {},
      personalDictionary: Array.isArray(parsed.personalDictionary)
        ? parsed.personalDictionary.filter((w): w is string => typeof w === "string")
        : [],
      preferredEdits: Array.isArray(parsed.preferredEdits) ? parsed.preferredEdits : [],
    };
  } catch {
    return cloneProfile(EMPTY_WRITER_PROFILE);
  }
}

function writeToStorage(data: WriterProfileData): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Storage full or unavailable; keep running in memory.
  }
}

function cloneProfile(data: WriterProfileData): WriterProfileData {
  return {
    ruleStats: { ...data.ruleStats },
    personalDictionary: [...data.personalDictionary],
    preferredEdits: [...data.preferredEdits],
  };
}

export function ruleConfidenceFromStats(stats: RuleStats | undefined): number {
  if (!stats) return 0.5;
  const total = stats.accepted + stats.dismissed;
  if (total === 0) return 0.5;
  // Laplace-smoothed acceptance rate so a single click never swings to 0 or 1.
  return (stats.accepted + 1) / (total + 2);
}

export function shouldAutoSuppressRule(stats: RuleStats | undefined): boolean {
  if (!stats) return false;
  if (stats.dismissed < AUTO_SUPPRESS_MIN_DISMISSALS) return false;
  const total = stats.accepted + stats.dismissed;
  return total > 0 && stats.accepted / total <= AUTO_SUPPRESS_MAX_ACCEPT_RATE;
}

interface WriterProfileStore {
  profile: WriterProfileData;
  recordAccepted: (rule: string, original?: string, replacement?: string) => void;
  recordDismissed: (rule: string, word?: string) => void;
  learnWord: (word: string) => void;
  forgetWord: (word: string) => void;
  isRuleAutoSuppressed: (rule: string) => boolean;
  ruleConfidence: (rule: string) => number;
  getAutoSuppressedRules: () => string[];
  getStyleHints: () => string[];
  resetProfile: () => void;
}

function updateAndPersist(
  set: (fn: (s: WriterProfileStore) => Partial<WriterProfileStore>) => void,
  updater: (prev: WriterProfileData) => WriterProfileData,
): void {
  set((state) => {
    const next = updater(state.profile);
    writeToStorage(next);
    return { profile: next };
  });
}

export const useWriterProfileStore = create<WriterProfileStore>((set, get) => ({
  profile: readFromStorage(),

  recordAccepted: (rule, original, replacement) => {
    updateAndPersist(set, (prev) => {
      const current = prev.ruleStats[rule] ?? { accepted: 0, dismissed: 0 };
      const ruleStats = {
        ...prev.ruleStats,
        [rule]: { ...current, accepted: current.accepted + 1 },
      };

      let preferredEdits = prev.preferredEdits;
      const orig = original?.trim();
      const repl = replacement?.trim();
      if (orig && repl && orig !== repl && orig.length <= 60 && repl.length <= 60) {
        const idx = preferredEdits.findIndex(
          (e) => e.original.toLowerCase() === orig.toLowerCase() && e.replacement === repl,
        );
        if (idx >= 0) {
          preferredEdits = preferredEdits.map((e, i) =>
            i === idx ? { ...e, count: e.count + 1 } : e,
          );
        } else {
          preferredEdits = [{ original: orig, replacement: repl, count: 1 }, ...preferredEdits].slice(
            0,
            MAX_PREFERRED_EDITS,
          );
        }
      }

      return { ...prev, ruleStats, preferredEdits };
    });
  },

  recordDismissed: (rule, word) => {
    updateAndPersist(set, (prev) => {
      const current = prev.ruleStats[rule] ?? { accepted: 0, dismissed: 0 };
      const ruleStats = {
        ...prev.ruleStats,
        [rule]: { ...current, dismissed: current.dismissed + 1 },
      };

      let personalDictionary = prev.personalDictionary;
      const clean = word?.trim().toLowerCase();
      if (clean && /^[\p{L}][\p{L}'’-]{0,40}$/u.test(clean) && !personalDictionary.includes(clean)) {
        personalDictionary = [...personalDictionary, clean];
      }

      return { ...prev, ruleStats, personalDictionary };
    });
  },

  learnWord: (word) => {
    const clean = word.trim().toLowerCase();
    if (!clean) return;
    updateAndPersist(set, (prev) => {
      if (prev.personalDictionary.includes(clean)) return prev;
      return { ...prev, personalDictionary: [...prev.personalDictionary, clean] };
    });
  },

  forgetWord: (word) => {
    const clean = word.trim().toLowerCase();
    updateAndPersist(set, (prev) => ({
      ...prev,
      personalDictionary: prev.personalDictionary.filter((w) => w !== clean),
    }));
  },

  isRuleAutoSuppressed: (rule) => shouldAutoSuppressRule(get().profile.ruleStats[rule]),

  ruleConfidence: (rule) => ruleConfidenceFromStats(get().profile.ruleStats[rule]),

  getAutoSuppressedRules: () =>
    Object.entries(get().profile.ruleStats)
      .filter(([, stats]) => shouldAutoSuppressRule(stats))
      .map(([rule]) => rule),

  getStyleHints: () => {
    const { personalDictionary, preferredEdits } = get().profile;
    const hints: string[] = [];
    if (personalDictionary.length > 0) {
      hints.push(`Preserve these preferred terms: ${personalDictionary.slice(0, 30).join(", ")}.`);
    }
    const topEdits = [...preferredEdits]
      .sort((a, b) => b.count - a.count)
      .slice(0, 12)
      .map((e) => `"${e.original}" -> "${e.replacement}"`);
    if (topEdits.length > 0) {
      hints.push(`Writer preferences: ${topEdits.join("; ")}.`);
    }
    return hints;
  },

  resetProfile: () => {
    const fresh = cloneProfile(EMPTY_WRITER_PROFILE);
    writeToStorage(fresh);
    set({ profile: fresh });
  },
}));
