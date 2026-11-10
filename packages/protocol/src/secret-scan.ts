import { REVIEW } from './config-review.js';
import type { SecretFinding } from './schemas/review.js';

/**
 * IDX-1166 (wave 5, spec section 7): the secret check that runs before a commit. Pure: no I/O, browser-safe.
 *
 * `paths` = the files about to be committed; `patch` = the unified diff of what would be committed. Order of findings is fixed, so two
 * runs on the same input agree: first the files named like secrets (in the order of `paths`), then the added lines of the patch (file by
 * file, line by line; on one line the seed patterns in the order of `REVIEW.secretPatterns`). One finding per file, line and kind. Only
 * added lines are read: a secret being removed is not a finding. Each finding shows the match masked like `links-service.ts` `mask` (a file named like a secret shows its own name: a name is not the secret).
 */

const compiled = REVIEW.secretPatterns.map((p) => ({ ...p, rx: new RegExp(p.re, p.flags.includes('g') ? p.flags : `${p.flags}g`) }));
const nameRules = REVIEW.secretNames.map((n) => ({ name: n.name, rx: new RegExp(n.re) }));

/** The same masking the Jira token uses: the last four characters, or nothing when the value is short. */
export const maskSecret = (v: string): string => (v.length >= 8 ? `••••${v.slice(-4)}` : '••••');

const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/** A file whose NAME says it holds secrets: `APPROVALS.secretNames`, `.env` and `.env.*`, except `.env.example` and `.env.sample`. */
export function secretNameOf(path: string): string | null {
  const base = baseName(path);
  if (REVIEW.secretExceptions.includes(base)) return null;
  const full = path.startsWith('/') ? path : `/${path}`;
  for (const r of nameRules) if (r.rx.test(full)) return r.name;
  return null;
}

/** The new-side line numbers of the added lines of each file of a unified diff. */
function* addedLines(patch: string): Generator<{ path: string; line: number; text: string }> {
  let path = '';
  let next = 0;
  let inHunk = false;
  for (const raw of patch.split('\n')) {
    if (raw.startsWith('diff --git ')) { inHunk = false; path = ''; continue; }
    if (!inHunk && raw.startsWith('+++ ')) {
      const p = raw.slice(4).trim();
      path = p === '/dev/null' ? '' : p.replace(/^b\//, '').replace(/^"|"$/g, '');
      continue;
    }
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (h) { inHunk = true; next = Number(h[1]); continue; }
    if (!inHunk || path === '') continue;
    if (raw.startsWith('+')) { yield { path, line: next, text: raw.slice(1) }; next += 1; }
    else if (raw.startsWith('-') || raw.startsWith('\\')) continue;
    else next += 1;
  }
}

export function secretScan(patch: string, paths: readonly string[]): SecretFinding[] {
  const out: SecretFinding[] = [];
  const seen = new Set<string>();
  const add = (f: SecretFinding): void => {
    const key = `${f.path}\0${f.line ?? ''}\0${f.kind}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(f);
  };
  for (const path of paths) {
    const name = secretNameOf(path);
    if (name !== null) add({ path, line: null, kind: name, match: baseName(path) });
  }
  const ticked = new Set(paths);
  for (const { path, line, text } of addedLines(patch)) {
    if (ticked.size > 0 && !ticked.has(path)) continue;
    for (const p of compiled) {
      p.rx.lastIndex = 0;
      const m = p.rx.exec(text);
      if (m) add({ path, line, kind: p.label, match: maskSecret(m[0]) });
    }
  }
  return out;
}
