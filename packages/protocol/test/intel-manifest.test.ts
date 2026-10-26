import { describe, expect, it } from 'vitest';
import { INTEL_MANIFEST } from '../src/config.js';
import { buildProjectManifest, buildRootManifest, isSafeAbsolutePath, isSafeRelativePath, readIntelManifest, shareablePointers } from '../src/intel-manifest.js';

const NOW = 1_700_000_000_000;
const project = (over: Record<string, unknown> = {}) => ({
  schema: 'intel-project', version: 1, generatedAt: NOW, project: { id: 'p1', name: 'Demo' },
  pointers: [{ id: 'readme', kind: 'docs', title: 'Overview', tag: 'shareable', ref: { type: 'file', path: 'README.md' } }],
  ...over,
});
const root = (over: Record<string, unknown> = {}) => ({
  schema: 'intel-root', version: 1, generatedAt: NOW,
  projects: [{ id: 'p1', name: 'Demo', folder: '/work/demo', manifest: 'projects/p1.json' }], pointers: [], ...over,
});
const errs = (v: unknown): string => { const r = readIntelManifest(v); return r.ok ? '' : r.errors.join(' | '); };

describe('referral manifest: defaults from the config table', () => {
  it('one pointer per default entry whose first candidate exists, plus the ask line', () => {
    const have = new Set(['README.md', 'docs/', 'docs/adr/', 'test/', 'tests/', '.claude/skills/']);
    const m = buildProjectManifest({ id: 'p1', name: 'Demo', now: NOW, exists: (p) => have.has(p) });
    expect(m.pointers.map((p) => p.id)).toEqual(['overview', 'docs', 'decisions', 'tests', 'claude-rules', 'ask']);
    expect(m.pointers.find((p) => p.id === 'tests')!.ref).toEqual({ type: 'file', path: 'tests/' });
    expect(m.pointers.find((p) => p.id === 'decisions')!.ref).toEqual({ type: 'file', path: 'docs/adr/' });
    expect(readIntelManifest(JSON.stringify(m))).toMatchObject({ ok: true, level: 'project' });
  });
  it('an empty project still gets a valid manifest: only the ask line', () => {
    const m = buildProjectManifest({ id: 'p1', name: 'Demo', now: NOW, exists: () => false });
    expect(m.pointers.map((p) => p.id)).toEqual([INTEL_MANIFEST.copy.askId]);
    expect(readIntelManifest(m).ok).toBe(true);
  });
  it('every table default is itself valid and no candidate is unsafe', () => {
    const all = new Set<string>(INTEL_MANIFEST.projectPointers.flatMap((d) => d.candidates));
    const m = buildProjectManifest({ id: 'p1', name: 'Demo', now: NOW, exists: (p) => all.has(p) });
    expect(readIntelManifest(m)).toMatchObject({ ok: true });
    for (const d of INTEL_MANIFEST.projectPointers) for (const c of d.candidates) expect(isSafeRelativePath(c)).toBe(true);
    expect(new Set(INTEL_MANIFEST.projectPointers.map((d) => d.id)).size).toBe(INTEL_MANIFEST.projectPointers.length);
  });
  it('the root manifest carries the opted-in projects and no personal pointers', () => {
    const r = buildRootManifest({ now: NOW, projects: [{ id: 'p1', name: 'Demo', folder: '/work/demo', manifest: 'projects/p1.json' }] });
    expect(r.pointers).toEqual([]);
    expect(readIntelManifest(JSON.stringify(r))).toMatchObject({ ok: true, level: 'root' });
  });
  it('only shareable pointers are handed on', () => {
    const m = buildProjectManifest({ id: 'p1', name: 'Demo', now: NOW, exists: (p) => p === '.claude/rules/' || p === 'README.md' });
    expect(shareablePointers(m).map((p) => p.id)).toEqual(['overview', 'ask']);
  });
});

describe('referral manifest: the reader rejects wrong shapes', () => {
  it('accepts a good project and a good root manifest, from text or an object', () => {
    expect(readIntelManifest(project())).toMatchObject({ ok: true, level: 'project' });
    expect(readIntelManifest(JSON.stringify(root()))).toMatchObject({ ok: true, level: 'root' });
  });
  it('rejects non-objects, broken JSON and oversize text', () => {
    for (const v of [null, 5, [], 'nope', '{', '[]', undefined]) expect(readIntelManifest(v).ok).toBe(false);
    expect(errs('x'.repeat(INTEL_MANIFEST.limits.bytesMax + 1))).toMatch(/larger/);
  });
  it('rejects an unknown schema name and unknown versions (newer and older)', () => {
    expect(errs(project({ schema: 'other' }))).toMatch(/schema must be/);
    expect(errs(project({ version: 2 }))).toMatch(/newer/);
    expect(errs(project({ version: 0 }))).toMatch(/not supported/);
    expect(errs(project({ version: '1' }))).toMatch(/version/);
  });
  it('rejects missing and extra fields (strict)', () => {
    expect(errs(project({ pointers: undefined }))).toMatch(/pointers/);
    expect(errs(project({ extra: true }))).toMatch(/extra|Unrecognized/i);
    const bad = project({ pointers: [{ id: 'a', kind: 'docs', title: 'T', tag: 'shareable', ref: { type: 'file', path: 'a', extra: 1 } }] });
    expect(readIntelManifest(bad).ok).toBe(false);
  });
  it('rejects a bad kind, tag, id, title and a wrong ref type', () => {
    const ptr = (over: Record<string, unknown>) => project({ pointers: [{ id: 'a', kind: 'docs', title: 'T', tag: 'shareable', ref: { type: 'file', path: 'a.md' }, ...over }] });
    expect(readIntelManifest(ptr({})).ok).toBe(true);
    for (const over of [{ kind: 'secrets' }, { tag: 'public' }, { id: 'Bad Id' }, { id: '' }, { title: '' }, { title: 'x'.repeat(200) }, { ref: { type: 'ftp', path: 'a' } }, { ref: { type: 'file' } }, { ref: 'a.md' }, { note: 5 }]) {
      expect(readIntelManifest(ptr(over)).ok, JSON.stringify(over)).toBe(false);
    }
  });
  it('rejects paths that leave the project: absolute, parent, home, backslash, control characters', () => {
    const at = (path: string) => project({ pointers: [{ id: 'a', kind: 'docs', title: 'T', tag: 'shareable', ref: { type: 'file', path } }] });
    for (const p of ['/etc/passwd', '../x', 'a/../../x', '~/notes', 'a\\b', 'a\u0000b', 'C:/x', '']) expect(readIntelManifest(at(p)).ok, p).toBe(false);
    expect(readIntelManifest(at('docs/a b.md')).ok).toBe(true);
  });
  it('accepts only https URLs', () => {
    const at = (url: string) => project({ pointers: [{ id: 'a', kind: 'tickets', title: 'T', tag: 'shareable', ref: { type: 'url', url } }] });
    expect(readIntelManifest(at('https://example.com/browse')).ok).toBe(true);
    for (const u of ['http://example.com', 'javascript:alert(1)', 'file:///etc/passwd', 'example.com', '']) expect(readIntelManifest(at(u)).ok, u).toBe(false);
  });
  it('rejects duplicate pointer ids, too many pointers, and a root with a relative folder or unsafe manifest path', () => {
    const p = { id: 'a', kind: 'docs', title: 'T', tag: 'shareable', ref: { type: 'file', path: 'a' } };
    expect(errs(project({ pointers: [p, p] }))).toMatch(/unique/);
    const many = Array.from({ length: INTEL_MANIFEST.limits.pointersMax + 1 }, (_, i) => ({ ...p, id: `p${i}` }));
    expect(readIntelManifest(project({ pointers: many })).ok).toBe(false);
    const proj = (over: Record<string, unknown>) => root({ projects: [{ id: 'p1', name: 'Demo', folder: '/work/demo', manifest: 'projects/p1.json', ...over }] });
    expect(readIntelManifest(proj({})).ok).toBe(true);
    for (const over of [{ folder: 'work/demo' }, { folder: '/work/../etc' }, { manifest: '/abs.json' }, { manifest: '../x.json' }, { name: '' }]) expect(readIntelManifest(proj(over)).ok, JSON.stringify(over)).toBe(false);
    expect(errs(root({ projects: [root().projects[0], root().projects[0]] }))).toMatch(/unique/);
  });
  it('a project manifest is not accepted where the shape is root and the reverse', () => {
    expect(readIntelManifest({ ...project(), schema: 'intel-root' }).ok).toBe(false);
    expect(readIntelManifest({ ...root(), schema: 'intel-project' }).ok).toBe(false);
  });
  it('path helpers', () => {
    expect(isSafeAbsolutePath('/a/b')).toBe(true);
    expect(isSafeAbsolutePath('a/b')).toBe(false);
    expect(isSafeRelativePath('a/b.md')).toBe(true);
    expect(isSafeRelativePath('a/..')).toBe(false);
  });
});
