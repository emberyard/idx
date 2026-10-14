/**
 * Friendly model names from an id's shape (ticket 92; shared by the renderer and the host since IDX-155). Pure: reads
 * only words from `MODELS.gemini`, never a model id or list.
 */
import { MODELS } from './config.js';

/** ticket 92: what a Gemini-shaped id (`<brand>-<version>-<tier>[-<suffix>]`) says about itself. */
export interface GeminiName { label: string; tier: string; version: number[]; preview: boolean }

const titleCase = (w: string): string => (w === '' ? w : `${w[0]!.toUpperCase()}${w.slice(1)}`);

/**
 * ticket 92: a friendly name from a Gemini id's shape: `<brand>-3.1-pro-preview` → "Gemini 3.1 Pro · Preview". Pure; reads
 * only words from `MODELS.gemini`. Null for any other shape (the caller keeps the raw id).
 */
export function geminiModelName(id: string): GeminiName | null {
  const G = MODELS.gemini;
  const clean = id.trim().toLowerCase();
  for (const [word, brand] of G.brands) {
    if (!clean.startsWith(`${word}-`)) continue;
    const rest = clean.slice(word.length + 1);
    const v = /^(\d+(?:\.\d+)*)-(.+)$/.exec(rest);
    if (!v || v[1] === undefined || v[2] === undefined) return null;
    // Longest tier word first, so `flash-lite` is never read as `flash` + suffix `lite`.
    const known = [...G.tiers].sort((a, b) => b[0].length - a[0].length).find(([t]) => v[2] === t || v[2]!.startsWith(`${t}-`));
    // Any other leading word names the model (`<brand>-4-argon` → "Gemini 4 Argon"); it sorts after the known tiers.
    const first = v[2].split('-')[0]!;
    if (!known && !/^[a-z][a-z0-9]*$/.test(first)) return null;
    const tier: readonly [string, string] = known ?? ['', titleCase(first)];
    const head = known ? known[0] : first;
    const suffix = v[2] === head ? [] : v[2].slice(head.length + 1).split('-').filter((w) => w !== '');
    if (suffix.some((w) => !/^[a-z0-9]+$/.test(w))) return null;
    // Trailing number groups (a date like `06-05`) stay together on the word before them.
    const words: string[] = [];
    for (const w of suffix) {
      if (/^\d+$/.test(w) && words.length > 0) words[words.length - 1] = `${words[words.length - 1]}${/\d$/.test(words[words.length - 1]!) ? '-' : ' '}${w}`;
      else words.push(G.suffixLabels[w] ?? titleCase(w));
    }
    const label = [`${brand} ${v[1]} ${tier[1]}`, ...words].join(G.separator);
    return { label, tier: tier[0], version: v[1].split('.').map(Number), preview: suffix.includes(MODELS.previewWord) };
  }
  return null;
}

/**
 * ticket 166: "the agent picks" ids are never the model that answered: Claude's `default`, and Gemini's `auto` or the
 * router aliases `auto-<family>` (the 0.64 bundle lists `auto-gemini-3` / `auto-gemini-2.5`; a turn that never got the
 * router's resolved model reports one of them as its model).
 */
export function isAutoModel(id: string | undefined): boolean {
  if (id === undefined || id === '') return true;
  return id === MODELS.defaultAlias || id === MODELS.autoAlias || id.startsWith(`${MODELS.autoAlias}-`);
}
