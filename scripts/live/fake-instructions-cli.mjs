#!/usr/bin/env node
// Fake "which instructions does this CLI load" tool for the One brain live check (IDX-736). It follows ONLY what each vendor's docs say
// (docs/design/one-brain/inventory.md), so it proves the files IDX wrote resolve under those documented rules. It does not prove what the
// real CLIs do; that is the Mac check in the inventory.
//
//   node fake-instructions-cli.mjs <gemini|cursor|grok> <projectDir> <homeDir>      prints the loaded text (JSON {files, text})
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

const [cli, project, home] = process.argv.slice(2);
const files = [];
const read = (p) => { try { files.push(p); return readFileSync(p, 'utf8'); } catch { return ''; } };

/** `@path` on a line of its own, relative to the file that holds it (Gemini GEMINI.md and Claude CLAUDE.md both document this), depth capped. */
function expand(file, text, depth = 0) {
  if (depth > 4) return text;
  return text.split('\n').map((l) => {
    const m = /^@(\S+)\s*$/.exec(l.trim());
    if (!m) return l;
    const target = isAbsolute(m[1]) ? m[1] : resolve(dirname(file), m[1]);
    return existsSync(target) ? expand(target, read(target), depth + 1) : l;
  }).join('\n');
}
const withImports = (file) => { const t = read(file); return t ? expand(file, t) : ''; };

let out = '';
if (cli === 'gemini') {
  // Documented: ~/.gemini/GEMINI.md, then GEMINI.md in the workspace and its parents.
  const dirs = []; for (let d = resolve(project); ; d = dirname(d)) { dirs.unshift(d); if (dirname(d) === d) break; }
  out = [join(home, '.gemini', 'GEMINI.md'), ...dirs.map((d) => join(d, 'GEMINI.md'))].filter(existsSync).map(withImports).join('\n');
} else if (cli === 'cursor') {
  // Documented (editor): AGENTS.md, .cursor/rules/*.mdc with alwaysApply true; `@file` inside a rule adds that file (project-relative).
  const parts = [];
  if (existsSync(join(project, 'AGENTS.md'))) parts.push(read(join(project, 'AGENTS.md')));
  const rules = join(project, '.cursor', 'rules');
  if (existsSync(rules)) for (const f of readdirSync(rules).filter((n) => n.endsWith('.mdc'))) {
    const t = read(join(rules, f));
    if (!/^alwaysApply:\s*true\s*$/m.test(t)) continue;
    parts.push(t.split('\n').map((l) => { const m = /^@(\S+)\s*$/.exec(l.trim()); return m && existsSync(join(project, m[1])) ? read(join(project, m[1])) : l; }).join('\n'));
  }
  out = parts.join('\n');
} else if (cli === 'grok') {
  // Documented: AGENTS.md, CLAUDE.md, CLAUDE.local.md in the folder.
  out = ['AGENTS.md', 'CLAUDE.md', 'CLAUDE.local.md'].map((n) => join(project, n)).filter(existsSync).map(read).join('\n');
}
process.stdout.write(`${JSON.stringify({ files, text: out })}\n`);
