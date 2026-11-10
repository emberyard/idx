// IDX-1154: one list of the test files that only guard appearance (scripts/ci/appearance-checks.json).
// A package's vitest config spreads appearanceTestConfig('<package dir>') into its `test` block:
//   IDX_APPEARANCE unset  -> the listed files are left out (this is the blocking run: `pnpm test`, the CI gate)
//   IDX_APPEARANCE=only   -> only the listed files run (the non-blocking `appearance` CI job, `pnpm test:appearance`)
//   IDX_APPEARANCE=all    -> everything runs, as before this change
import { readFileSync } from 'node:fs';
import { configDefaults } from 'vitest/config';

const LIST = JSON.parse(readFileSync(new URL('./appearance-checks.json', import.meta.url), 'utf8'));

/** Files of one package, relative to that package's directory. */
export function appearanceFiles(pkgDir) {
  const prefix = pkgDir.replace(/\/+$/, '') + '/';
  return LIST.files.filter((f) => f.startsWith(prefix)).map((f) => f.slice(prefix.length));
}

export function appearanceTestConfig(pkgDir, mode = process.env.IDX_APPEARANCE) {
  const files = appearanceFiles(pkgDir);
  if (mode === 'all') return {};
  if (mode === 'only') return { include: files, passWithNoTests: true };
  return { exclude: [...configDefaults.exclude, ...files] };
}

export const APPEARANCE_FILES = LIST.files;
