import type { BundledLanguage } from 'shiki';

/**
 * Syntax highlighting for a code fence. Languages load one at a time from `shiki/langs`.
 * Production uses `shiki/core` and the JavaScript engine. The package entry `shiki` also
 * evaluates the oniguruma bundle, so the first fence must not import it.
 * A test stub of `shiki` (codeToHtml + createCssVariablesTheme only) is honoured as-is.
 */
type Paint = (code: string, lang: string, transformers?: object[]) => Promise<string>;

const THEME = { name: 'idx', variablePrefix: '--shiki-', fontStyle: true } as const;

let pending: Promise<Paint> | null = null;

export function loadHighlighter(): Promise<Paint> {
  pending ??= import.meta.env.PROD ? loadFine() : import('shiki').then((mod) => mountDev(mod));
  return pending;
}

/** ticket 2014: the languages agents write most. The first fence of each used to stall a click for about 100 ms. */
const WARM: ReadonlyArray<readonly [lang: string, sample: string]> = [
  // two steps for the biggest grammar, so no single idle turn is long
  ['typescript', 'export const a: number = 1; // c'],
  ['typescript', 'import { b } from "./b";\nexport interface A<T = string> { k?: T[] }\nexport async function f(p: string): Promise<A> { if (!p) throw new Error(`no ${p}`); return { k: [/x+/g, 1.5, null] }; } // c'],
  ['tsx', 'export const a = (x: number) => <p key="k">{`${x}`}</p>; // c'],
  ['bash', 'cd "$HOME" && ls -la | grep foo # c'],
  ['json', '{ "a": [1, true, null] }'],
  ['python', 'def f(x: int) -> str:\n    return f"{x}"  # c'],
];

/** Loads the highlighter and compiles the common grammars, one per idle turn, so no click pays for it. */
export function warmHighlighter(idle: (step: () => void) => void, from = 0): void {
  const next = WARM[from];
  if (next) idle(() => { void loadHighlighter().then((paint) => paint(next[1], next[0])).then(() => warmHighlighter(idle, from + 1), () => {}); });
}

async function loadFine(): Promise<Paint> {
  const [core, jsEngine, langs] = await Promise.all([
    import('shiki/core'),
    import('shiki/engine/javascript'),
    import('shiki/langs'),
  ]);
  const theme = core.createCssVariablesTheme(THEME);
  const createHighlighter = core.createBundledHighlighter({
    langs: langs.bundledLanguages,
    themes: {},
    engine: () => jsEngine.createJavaScriptRegexEngine(),
  });
  const { codeToHtml } = core.createSingletonShorthands(createHighlighter, {
    guessEmbeddedLanguages: core.guessEmbeddedLanguages,
  });
  return (code, lang, transformers) => codeToHtml(code, {
    lang: lang as BundledLanguage,
    theme,
    ...(transformers ? { transformers } : {}),
  });
}

type FineShiki = Pick<typeof import('shiki/core'), 'createBundledHighlighter' | 'createSingletonShorthands' | 'guessEmbeddedLanguages'>
  & Pick<typeof import('shiki'), 'createJavaScriptRegexEngine' | 'bundledLanguages'>;

function fineApi(mod: typeof import('shiki')): FineShiki | null {
  // A test stub of `shiki` throws when a missing export is read. That stub only has `codeToHtml`.
  try {
    const fine = mod as unknown as FineShiki;
    if (
      typeof fine.createBundledHighlighter === 'function'
      && typeof fine.createSingletonShorthands === 'function'
      && typeof fine.createJavaScriptRegexEngine === 'function'
      && fine.bundledLanguages
    ) return fine;
  } catch { /* stub */ }
  return null;
}

function mountDev(mod: typeof import('shiki')): Paint {
  const fine = fineApi(mod);
  if (fine) {
    const theme = mod.createCssVariablesTheme(THEME);
    const createHighlighter = fine.createBundledHighlighter({
      langs: fine.bundledLanguages,
      themes: {},
      engine: () => fine.createJavaScriptRegexEngine(),
    } as never);
    const { codeToHtml } = fine.createSingletonShorthands(createHighlighter, fine.guessEmbeddedLanguages
      ? { guessEmbeddedLanguages: fine.guessEmbeddedLanguages }
      : {});
    return (code, lang, transformers) => codeToHtml(code, { lang: lang as BundledLanguage, theme, transformers } as never);
  }
  const theme = mod.createCssVariablesTheme(THEME);
  return async (code, lang, transformers) => mod.codeToHtml(code, { lang: lang as BundledLanguage, theme, transformers } as never);
}
