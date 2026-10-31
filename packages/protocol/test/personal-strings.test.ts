import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const { scan, sourceFiles } = (await import(new URL('../../../scripts/check-personal-strings.mjs', import.meta.url).href)) as {
  scan: (files: string[], allow: { file: string; text: string }[], read?: (f: string) => string) => { file: string; line: number; rule: string }[];
  sourceFiles: () => string[];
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
  it('the shipped source of this repo is clean', () => {
    const allow = JSON.parse(readFileSync(new URL('../../../scripts/personal-strings.allow.json', import.meta.url), 'utf8')).allow;
    expect(scan(sourceFiles(), allow)).toEqual([]);
    for (const a of allow) expect(a.why, a.text).toBeTruthy();
  });
});
