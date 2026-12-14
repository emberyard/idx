#!/usr/bin/env node
// IDX-517: shipped source must carry nothing personal to one person: names, e-mail addresses, personal domains, absolute
// /Users or /home paths, profile names. Scans the tracked source of the apps and packages (not tests, fixtures, docs, live
// harnesses or lock files) on CODE lines (comment lines are skipped: they are not shipped to a user's screen). A legitimate
// publisher identity goes in scripts/personal-strings.allow.json, with a reason. `node scripts/check-personal-strings.mjs`.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const EXT = /\.(ts|tsx|js|mjs|cjs|sh|html|css|json|plist)$/;
const SKIP = [/(^|\/)test\//, /\.test\.[jt]sx?$/, /(^|\/)fixtures?\//, /(^|\/)__tests__\//, /(^|\/)node_modules\//, /pnpm-lock\.yaml$/, /(^|\/)notices\//, /(^|\/)package\.json$/, /tsconfig[^/]*\.json$/, /changelog\.(ts|d\/)/, /^scripts\/live\//, /^docs\//, /\.snap$/];
// Shipped code only. scripts/ is developer and release tooling (never in the app), so it is not scanned.
const ROOTS = ['apps/', 'packages/'];

/** What counts as personal. `placeholder` paths (`/Users/r/`, `/Users/you/`) are examples in code, not a person. */
export const RULES = [
  { id: 'name', re: /rahul|\bsoni\b/i, what: 'a person’s name' },
  { id: 'personal-domain', re: /irahulsoni|only4values|airahulsoni/i, what: 'a personal domain' },
  { id: 'publisher', re: /emberyard/i, what: 'the publisher handle (allow-list it if it is the publisher identity)' },
  { id: 'users-path', re: /(?<![A-Za-z0-9._])\/Users\/(?!(r|you|me|x|a|name|user|username|someone|\$|<|\{)(\/|\b))[A-Za-z0-9._-]+/, what: 'an absolute /Users path' },
  { id: 'home-path', re: /(?<![A-Za-z0-9._])\/home\/(?!(user|you|me|x|name|runner|\$|<|\{)(\/|\b))[a-z][A-Za-z0-9._-]*/, what: 'an absolute /home path' },
  // IDX-1731: a real Tailscale tailnet name (`tail` + 6 hex with a letter); placeholders such as `tail1234` / `tail1` pass.
  { id: 'tailnet', re: /\btail(?=[0-9a-f]{0,5}[a-f])[0-9a-f]{6}\.ts\.net\b/i, what: 'a real tailnet name' },
  { id: 'email', re: /[A-Za-z0-9._%+-]+@(?!example\.|test\.|localhost|users\.noreply\.github\.com|anthropic\.com|idx\b)[A-Za-z0-9-]+\.(com|dev|io|net|org|in|co)\b/i, what: 'an e-mail address' },
];

const isCommentLine = (l) => /^\s*(\/\/|\*|\/\*|#(?!!))/.test(l);
const codePart = (l) => { const i = l.search(/\s\/\/\s/); return i >= 0 ? l.slice(0, i) : l; };

export function scan(files, allow, read = (f) => readFileSync(join(root, f), 'utf8')) {
  const hits = [];
  for (const f of files) {
    let text; try { text = read(f); } catch { continue; }
    const lines = text.split('\n');
    lines.forEach((raw, i) => {
      if (isCommentLine(raw)) return;
      const line = codePart(raw);
      for (const rule of RULES) {
        if (!rule.re.test(line)) continue;
        const ok = allow.some((a) => a.file === f && line.includes(a.text));
        if (!ok) hits.push({ file: f, line: i + 1, rule: rule.id, what: rule.what, text: raw.trim().slice(0, 140) });
      }
    });
  }
  return hits;
}

/** IDX-1731: every tracked file under apps/ and packages/, tests and fixtures included (the repo is public), for the rules that apply there. */
export function allTrackedFiles() {
  return execFileSync('git', ['-C', root, 'ls-files'], { encoding: 'utf8' }).split('\n')
    .filter((f) => f && ROOTS.some((r) => f.startsWith(r)) && EXT.test(f) && !/(^|\/)node_modules\//.test(f));
}

export function sourceFiles() {
  return execFileSync('git', ['-C', root, 'ls-files'], { encoding: 'utf8' }).split('\n')
    .filter((f) => f && ROOTS.some((r) => f.startsWith(r)) && EXT.test(f) && !SKIP.some((s) => s.test(f)) && f !== 'scripts/personal-strings.allow.json' && f !== 'scripts/check-personal-strings.mjs');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const allow = JSON.parse(readFileSync(join(root, 'scripts/personal-strings.allow.json'), 'utf8')).allow;
  const hits = scan(sourceFiles(), allow);
  if (hits.length === 0) { console.log(`check-personal-strings: clean (${sourceFiles().length} files)`); process.exit(0); }
  console.error(`check-personal-strings: ${hits.length} personal string(s) in shipped source. Remove or parametrize them, or add the line to scripts/personal-strings.allow.json with a reason:`);
  for (const h of hits) console.error(`  ${h.file}:${h.line}  [${h.rule}] ${h.what}\n      ${h.text}`);
  process.exit(1);
}
