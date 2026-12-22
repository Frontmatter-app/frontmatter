import { invoke } from "../filesystem/tauriCommands";

export interface SpellCheckResult {
  available: boolean;
  misspelled: boolean;
  suggestions: string[];
}

export async function osSpellAvailable(): Promise<boolean> {
  try {
    return await invoke("spell_available");
  } catch {
    return false;
  }
}

export async function osSpellCheckWord(word: string): Promise<SpellCheckResult> {
  try {
    return await invoke("spell_check_word", { word });
  } catch {
    return { available: false, misspelled: false, suggestions: [] };
  }
}

export async function osSpellLearnWord(word: string): Promise<void> {
  await invoke("spell_learn_word", { word });
}

const WORD_CHAR_RE = /[\p{L}\p{M}'’]/u;
const APOSTROPHE_RE = /^['’]+|['’]+$/g;

/** Word under a document offset, for the spelling section of the context menu. */
export function wordAt(text: string, pos: number): { word: string; from: number; to: number } | null {
  if (pos < 0 || pos > text.length) return null;
  let from = pos;
  let to = pos;
  while (from > 0 && WORD_CHAR_RE.test(text[from - 1])) from -= 1;
  while (to < text.length && WORD_CHAR_RE.test(text[to])) to += 1;

  // Trim leading/trailing quotes/apostrophes so `'hello'` checks `hello` while
  // keeping internal contractions like `don't` intact.
  const rawSlice = text.slice(from, to);
  const leadMatch = rawSlice.match(/^['’]+/);
  const trailMatch = rawSlice.match(/['’]+$/);
  if (leadMatch) from += leadMatch[0].length;
  if (trailMatch && to - trailMatch[0].length >= from) to -= trailMatch[0].length;

  const cleaned = text.slice(from, to).replace(APOSTROPHE_RE, '');
  if (to <= from || !cleaned) return null;
  return { word: text.slice(from, to), from, to };
}
