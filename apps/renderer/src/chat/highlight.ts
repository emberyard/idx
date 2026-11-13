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
