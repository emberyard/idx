import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * First-paint budget for the renderer entry (IDX-1168).
 * When `apps/renderer/dist` exists, the HTML entry script must stay within 5% of the measured raw size.
 * CI shards do not run `vite build`, so the same test also walks the static import graph from `main.tsx`
 * and fails if a deferred surface is reachable without a dynamic `import()`.
 *
 * `ENTRY_CHUNK_RAW_BYTES` is the measured raw size of that entry script (`index-DdDcTbPB.js`, gzip 438978).
 * `TerminalView` is on this graph on purpose: the chat column mounts it with the front chat, so `terminal.open`
 * starts in the same turn as on dev. xterm stays in `default-registry`, behind `createLazyRegistry`.
 */
export const ENTRY_CHUNK_RAW_BYTES = 1_437_833;
const SLACK = 1.05;

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(HERE, '..');
const DIST = resolve(HERE, '../../dist');

/** Modules that must not be in the eager graph. A dynamic `import()` is allowed. */
const FORBIDDEN_FILES = [
  'panel/BrowserView.tsx',
  'panel/DiffView.tsx',
  'panel/TerminalPanel.tsx',
  'panel/TerminalDrawer.tsx',
  'terminal/default-registry.ts',
  'settings/SettingsView.tsx',
  'settings/pages/index.ts',
  'review/ChangesView.tsx',
  'activity/ActivityPage.tsx',
  'schedules/ScheduledPage.tsx',
  'activity/CostRegion.tsx',
  'activity/TimeRegion.tsx',
  'chat/MermaidBlock.tsx',
];

/** Package specifiers that must not be static imports from the eager graph. */
const FORBIDDEN_SPEC = /^(shiki($|\/)|mermaid($|\/)|katex($|\/)|rehype-katex($|\/)|remark-math($|\/)|@xterm\/)/;

type Needed = '*' | Set<string>;

function entryAsset(): { raw: number; gzip: number; file: string } | null {
  const htmlPath = join(DIST, 'index.html');
  if (!existsSync(htmlPath)) return null;
  const html = readFileSync(htmlPath, 'utf8');
  const m = /<script type="module"[^>]*src="\.\/assets\/(index-[^"]+\.js)"/.exec(html);
  if (!m?.[1]) throw new Error('dist/index.html has no entry script');
  const file = join(DIST, 'assets', m[1]);
  const buf = readFileSync(file);
  return { raw: buf.length, gzip: gzipSync(buf).length, file: m[1] };
}

function resolveSpec(fromFile: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  const base = resolve(dirname(fromFile), spec);
  const exts = ['.ts', '.tsx', '.mts', '.js', '.mjs', '.css'];
  if (existsSync(base) && statSync(base).isFile()) return base;
  for (const ext of exts) if (existsSync(base + ext)) return base + ext;
  for (const ext of ['.ts', '.tsx']) {
    const index = join(base, 'index' + ext);
    if (existsSync(index)) return index;
  }
  return null;
}

function stripComments(code: string): string {
  let out = '';
  let i = 0;
  while (i < code.length) {
    const c = code[i]!;
    const n = code[i + 1];
    if (c === '/' && n === '/') {
      while (i < code.length && code[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && n === '*') {
      i += 2;
      while (i < code.length && !(code[i] === '*' && code[i + 1] === '/')) i++;
      i += 2;
      out += ' ';
      continue;
    }
    if (c === '"' || c === '\'' || c === '`') {
      const q = c;
      out += c;
      i++;
      while (i < code.length) {
        if (code[i] === '\\') { out += code[i]! + (code[i + 1] ?? ''); i += 2; continue; }
        out += code[i];
        if (code[i] === q) { i++; break; }
        i++;
      }
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

function braceNames(body: string, which: 'local' | 'exported'): string[] {
  const names: string[] = [];
  for (const part of body.split(',')) {
    const bit = part.trim();
    if (!bit || bit.startsWith('type ')) continue;
    const sides = bit.split(/\s+as\s+/);
    const local = sides[0]!.trim();
    const exported = (sides[1] ?? sides[0]!).trim();
    const name = which === 'local' ? local : exported;
    if (name) names.push(name);
  }
  return names;
}

function clauseNames(clause: string): Needed {
  if (clause.includes('*')) return '*';
  const names = new Set<string>();
  const brace = /\{([\s\S]*)\}/.exec(clause);
  if (brace?.[1]) for (const name of braceNames(brace[1], 'local')) names.add(name);
  const before = clause.replace(/\{[\s\S]*\}/, '').replace(/,/g, '').trim();
  if (before && before !== 'type') names.add('default');
  return names;
}

interface Edge { spec: string; kind: 'body' | 'reexport' | 'side'; names: Needed; exported?: string[] }

function scan(code: string): { edges: Edge[]; body: boolean } {
  const src = stripComments(code);
  const edges: Edge[] = [];
  const re = /(?:^|\n)[ \t]*(import|export)\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const rest = src.slice(m.index + (m[1] === '\n' || m[0].startsWith('\n') ? 1 : 0)).replace(/^[ \t]*/, '');
    if (m[1] === 'import' || rest.startsWith('import')) {
      if (/^import\s*\(/.test(rest)) continue;
      const side = /^import\s+['"]([^'"]+)['"]/.exec(rest);
      if (side?.[1]) { edges.push({ spec: side[1], kind: 'side', names: '*' }); continue; }
      const full = /^import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"]/.exec(rest);
      if (!full?.[1] || !full[2]) continue;
      if (/^type\b/.test(full[1])) continue;
      const names = clauseNames(full[1]);
      if (names !== '*' && names.size === 0) continue;
      edges.push({ spec: full[2], kind: 'body', names });
      continue;
    }
    const exp = /^export\s+(type\s+)?(\*|\{[\s\S]*?\})\s+from\s+['"]([^'"]+)['"]/.exec(rest);
    if (!exp?.[2] || !exp[3] || exp[1]) continue;
    if (exp[2] === '*') { edges.push({ spec: exp[3], kind: 'reexport', names: '*' }); continue; }
    const inner = exp[2].slice(1, -1);
    edges.push({
      spec: exp[3],
      kind: 'reexport',
      names: new Set(braceNames(inner, 'local')),
      exported: braceNames(inner, 'exported'),
    });
  }
  const leftover = src
    .replace(/(?:^|\n)[ \t]*import\b[\s\S]*?\sfrom\s+['"][^'"]+['"]\s*;?/g, '\n')
    .replace(/(?:^|\n)[ \t]*import\s+['"][^'"]+['"]\s*;?/g, '\n')
    .replace(/(?:^|\n)[ \t]*export\s+(?:type\s+)?(?:\*|\[[\s\S]*?\]|\{[\s\S]*?\})\s+from\s+['"][^'"]+['"]\s*;?/g, '\n')
    .replace(/(?:^|\n)[ \t]*export\s+(?:type\s+)?\{[\s\S]*?\}\s*;?/g, '\n');
  return { edges, body: /\S/.test(leftover) };
}

function covers(have: Needed | undefined, need: Needed): boolean {
  if (!have) return false;
  if (have === '*') return true;
  if (need === '*') return false;
  for (const n of need) if (!have.has(n)) return false;
  return true;
}

function unite(a: Needed | undefined, b: Needed): Needed {
  if (!a) return b;
  if (a === '*' || b === '*') return '*';
  const out = new Set(a);
  for (const n of b) out.add(n);
  return out;
}

function wantedFrom(edge: Edge, needed: Needed, takeAll: boolean): Needed | null {
  if (edge.kind !== 'reexport') return edge.names;
  if (takeAll || needed === '*') return edge.names;
  if (edge.names === '*') return needed;
  const exported = edge.exported ?? [];
  const local = [...edge.names];
  const out = new Set<string>();
  for (let i = 0; i < exported.length; i++) {
    if (needed.has(exported[i]!)) out.add(local[i] ?? exported[i]!);
  }
  return out.size === 0 ? null : out;
}

function relOf(file: string): string {
  return file.startsWith(SRC) ? file.slice(SRC.length + 1) : file;
}

function walkEager(): { hits: string[]; reached: Set<string> } {
  const root = join(SRC, 'main.tsx');
  const seen = new Map<string, Needed>();
  const hits: string[] = [];
  const reached = new Set<string>();
  const visit = (file: string, needed: Needed, chain: string[]) => {
    if (covers(seen.get(file), needed)) return;
    seen.set(file, unite(seen.get(file), needed));
    const rel = relOf(file);
    reached.add(rel);
    if (FORBIDDEN_FILES.includes(rel)) hits.push(`${rel} via ${chain.concat(rel).join(' → ')}`);
    let parsed: ReturnType<typeof scan>;
    try { parsed = scan(readFileSync(file, 'utf8')); } catch { return; }
    const takeAll = needed === '*' || parsed.body;
    for (const edge of parsed.edges) {
      const pass = wantedFrom(edge, needed, takeAll);
      if (!pass || (pass !== '*' && pass.size === 0)) continue;
      if (FORBIDDEN_SPEC.test(edge.spec)) hits.push(`${edge.spec} via ${chain.concat(rel).join(' → ')}`);
      const next = resolveSpec(file, edge.spec);
      if (!next || next.endsWith('.css')) continue;
      visit(next, pass, chain.concat(rel));
    }
  };
  visit(root, '*', []);
  return { hits, reached };
}

describe('renderer entry chunk budget', () => {
  it('keeps deferred surfaces off the static graph from main.tsx', () => {
    const { hits } = walkEager();
    expect(hits, hits.join('\n')).toEqual([]);
  });

  it('mounts TerminalView with the first window and keeps xterm off that graph', () => {
    const { reached } = walkEager();
    expect(reached.has('terminal/TerminalView.tsx')).toBe(true);
    expect(reached.has('terminal/default-registry.ts')).toBe(false);
  });

  it('fails when the built entry script grows past the measured size by more than 5%', () => {
    const asset = entryAsset();
    if (!asset) return;
    const limit = Math.floor(ENTRY_CHUNK_RAW_BYTES * SLACK);
    expect(asset.raw, `${asset.file} raw ${asset.raw} gzip ${asset.gzip}, limit ${limit}`).toBeLessThanOrEqual(limit);
  });
});
