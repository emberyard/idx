import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const { scan, sourceFiles, allTrackedFiles, RULES } = (await import(new URL('../../../scripts/check-personal-strings.mjs', import.meta.url).href)) as {
  scan: (files: string[], allow: { file: string; text: string }[], read?: (f: string) => string) => { file: string; line: number; rule: string }[];
  sourceFiles: () => string[];
  allTrackedFiles: () => string[];
  RULES: { id: string; re: RegExp }[];
};
const files = (text: string, allow: { file: string; text: string }[] = []) => scan(['a.ts'], allow, () => text);

describe('IDX-517: personal strings check', () => {
  it('flags a name, a personal domain, a real user path and an e-mail in code', () => {
    expect(files("const a = 'Rahul';").map((h) => h.rule)).toEqual(['name']);
    expect(files("const u = 'https://irahulsoni.example';").map((h) => h.rule)).toContain('personal-domain');
    expect(files("const p = '/Users/jane/Library';").map((h) => h.rule)).toEqual(['users-path']);
    expect(files("const p = '/home/jane/work';").map((h) => h.rule)).toEqual(['home-path']);
    expect(files("const m = 'jane@acme.com';").map((h) => h.rule)).toEqual(['email']);
  });
  it('lets placeholders, comments and neutral relative paths through', () => {
    expect(files("const p = '/Users/r/a b.png'; const q = `/Users/${name}/x`; const h = '../home/page';")).toEqual([]);
    expect(files('// Rahul wrote this\n * /Users/jane/x\nconst ok = 1;')).toEqual([]);
    expect(files("const e = 'you@example.com';")).toEqual([]);
  });
  it('an allow-listed line passes only in its own file', () => {
    const allow = [{ file: 'a.ts', text: 'Copyright © 2026 Rahul Soni' }];
    expect(files("const c = 'Copyright © 2026 Rahul Soni';", allow)).toEqual([]);
    expect(scan(['b.ts'], allow, () => "const c = 'Copyright © 2026 Rahul Soni';").length).toBe(1);
  });
  it('IDX-1731: flags a real tailnet name, lets placeholders through', () => {
    const made = ['tail', 'ab12cd', '.ts.net'].join(''); // built here so this file does not hold one itself
    expect(files(`const g = 'https://box.${made}';`).map((h) => h.rule)).toEqual(['tailnet']);
    expect(files("const g = 'https://studio.tail1234.ts.net'; const h = 'mac.tail1.ts.net'; const i = 'x.tail000000.ts.net';")).toEqual([]);
  });
  it('IDX-1731: no tracked file under apps/ or packages/ (tests included: the repo is public) names a real tailnet', async () => {
    const { readFileSync: read } = await import('node:fs');
    const tailnet = RULES.find((r) => r.id === 'tailnet')!.re;
    const root = new URL('../../../', import.meta.url);
    const hits = allTrackedFiles().filter((f) => { try { return tailnet.test(read(new URL(f, root), 'utf8')); } catch { return false; } });
    expect(hits).toEqual([]);
  });
  it('the shipped source of this repo is clean', () => {
    const allow = JSON.parse(readFileSync(new URL('../../../scripts/personal-strings.allow.json', import.meta.url), 'utf8')).allow;
    expect(scan(sourceFiles(), allow)).toEqual([]);
    for (const a of allow) expect(a.why, a.text).toBeTruthy();
  });
});
