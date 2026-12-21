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

/** Word under a document offset, for the spelling section of the context menu. */
export function wordAt(text: string, pos: number): { word: string; from: number; to: number } | null {
  if (pos < 0 || pos > text.length) return null;
  let from = pos;
  let to = pos;
  while (from > 0 && /[A-Za-z']/.test(text[from - 1])) from -= 1;
  while (to < text.length && /[A-Za-z']/.test(text[to])) to += 1;
  if (to <= from) return null;
  return { word: text.slice(from, to), from, to };
}
