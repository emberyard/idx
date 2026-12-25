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
  ['typescript', 'import { b } from "./b";\nexport interface A<T = string> { k?: T[] }\nexport async function f(p: string): Promise<A> { if (!p) throw new Error(`no ${p}`); return { k: [/x+/g, 1.5, null] }; } // c'],
  ['tsx', 'export const a = (x: number) => <p key="k">{`${x}`}</p>; // c'],
  ['bash', 'cd "$HOME" && ls -la | grep foo # c'],
  ['json', '{ "a": [1, true, null] }'],
  ['python', 'def f(x: int) -> str:\n    return f"{x}"  # c'],
];

/** Most of a first fence's cost is the engine compiling a grammar's patterns, all in one go. Here: one job per pattern, to spread out. */
let compileJobs: (lang: string) => Promise<Array<() => void>> = () => Promise.resolve([]);

/** How long one idle turn compiles for: short, so a key or click in between is answered at once. */
const WARM_SLICE_MS = 8;

/** Loads the highlighter and compiles the common grammars a few patterns per idle turn, so no click pays for it. */
export async function warmHighlighter(idle: (step: () => void) => void): Promise<void> {
  const turn = (): Promise<void> => new Promise((resolve) => idle(() => resolve()));
  await turn();
  const paint = await loadHighlighter();
  for (const [lang, sample] of WARM) {
    const jobs = await compileJobs(lang);
    for (let i = 0; i < jobs.length;) {
      await turn();
      const until = performance.now() + WARM_SLICE_MS;
      while (i < jobs.length && performance.now() < until) jobs[i++]!();
    }
    await turn();
    await paint(sample, lang);
  }
}

/** Every `match` and `begin` pattern written in a grammar. */
function patternsIn(node: unknown, found: Set<string>): Set<string> {
  if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      if ((key === 'match' || key === 'begin') && typeof value === 'string') found.add(value);
      else patternsIn(value, found);
    }
  }
  return found;
}

async function loadFine(): Promise<Paint> {
  const [core, jsEngine, langs] = await Promise.all([
    import('shiki/core'),
    import('shiki/engine/javascript'),
    import('shiki/langs'),
  ]);
  const theme = core.createCssVariablesTheme(THEME);
  const regexes = new Map<string, RegExp | Error>();
  const engine = jsEngine.createJavaScriptRegexEngine({ cache: regexes });
  compileJobs = async (lang) => {
    const load = langs.bundledLanguages[lang as BundledLanguage];
    if (!load) return [];
    return [...patternsIn((await load()).default, new Set())].map((pattern) => () => {
      try {
        engine.createScanner([pattern]);
        const re = regexes.get(pattern);
        if (re instanceof RegExp) { re.lastIndex = 0; re.exec('const a = 1; // c'); } // the browser compiles on first use
      } catch { /* a pattern only its grammar can complete: compiled when used */ }
    });
  };
  const createHighlighter = core.createBundledHighlighter({
    langs: langs.bundledLanguages,
    themes: {},
    engine: () => engine,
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
