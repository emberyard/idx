import { describe, expect, it } from 'vitest';
import { fileKindOf, langFor } from './fileKinds';

describe('one file viewer: kinds and languages come from one place (IDX-526)', () => {
  it('classifies the kinds the Files panel used to classify itself', () => {
    expect(fileKindOf('a.md')).toBe('markdown');
    expect(fileKindOf('a.MOV')).toBe('video');
    expect(fileKindOf('a.pdf')).toBe('pdf');
    expect(fileKindOf('a.ts')).toBe('code');
  });
  it('picks a highlight language by extension', () => {
    expect(langFor('src/a.tsx')).toBe('tsx');
    expect(langFor('x.PY')).toBe('python');
    expect(langFor('LICENSE')).toBeUndefined();
  });
});

describe('syntax colour for about fifty languages, by extension or whole name (ticket 1788)', () => {
  it('maps the common languages and names', () => {
    const cases: Record<string, string> = {
      'a.java': 'java', 'a.kt': 'kotlin', 'a.rb': 'ruby', 'a.php': 'php', 'a.c': 'c', 'a.cpp': 'cpp', 'a.cs': 'csharp', 'a.scala': 'scala', 'a.lua': 'lua', 'a.dart': 'dart',
      'a.ex': 'elixir', 'a.hs': 'haskell', 'a.zig': 'zig', 'a.vue': 'vue', 'a.svelte': 'svelte', 'a.scss': 'scss', 'a.xml': 'xml', 'a.ps1': 'powershell', 'a.tf': 'terraform',
      'a.proto': 'proto', 'a.graphql': 'graphql', 'a.prisma': 'prisma', 'a.mts': 'typescript', 'a.jsonc': 'jsonc', 'a.diff': 'diff', 'a.ini': 'ini',
      'src/Dockerfile': 'dockerfile', 'Makefile': 'makefile', 'Gemfile': 'ruby', '.zshrc': 'zsh', '.env': 'dotenv', '.env.local': 'dotenv', 'CMakeLists.txt': 'cmake',
    };
    for (const [path, lang] of Object.entries(cases)) expect(langFor(path), path).toBe(lang);
    expect(Object.keys(cases).length).toBeGreaterThanOrEqual(30);
  });
  it('leaves what it does not know plain, and a bare word is never a language', () => {
    expect(langFor('LICENSE')).toBeUndefined();
    expect(langFor('go')).toBeUndefined();
    expect(langFor('notes.unknownext')).toBeUndefined();
  });
  it('every language it names is one the highlighter has', async () => {
    const { bundledLanguages } = await import('shiki/langs');
    const src = (await import('./fileKinds')).langFor;
    for (const p of ['a.java', 'a.m', 'a.mm', 'a.vim', 'a.sol', 'a.hcl', 'a.sass', 'a.tex', 'a.glsl', 'a.wgsl', 'a.nix', 'a.jl', 'a.erl', 'a.clj', 'a.ml', 'a.gradle', 'a.plist', 'a.cmd', 'a.env', 'a.properties', 'a.cmake', 'a.pl', 'a.r']) {
      expect(bundledLanguages, p).toHaveProperty(src(p)!);
    }
  });
});
