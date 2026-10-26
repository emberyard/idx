import { describe, expect, it } from 'vitest';
import { INTEL_POINTERS } from '../src/config.js';
import { buildProjectManifest, buildRootManifest } from '../src/intel-manifest.js';
import { estimateTokens, planAgentsFile, removeAgentsBlock, renderAgentsBlock, renderRootStub } from '../src/intel-render.js';

const NOW = 1_700_000_000_000;
const HAVE = new Set(['README.md', 'docs/', 'tests/', '.claude/rules/']);
const manifest = buildProjectManifest({ id: 'p1', name: 'Demo', now: NOW, exists: (p) => HAVE.has(p) });
const block = renderAgentsBlock(manifest, { manifest: '/data/intel/projects/p1.json', rootStub: '/data/intel/ROOT.md' });
const { begin, end } = INTEL_POINTERS.markers;

describe('pointer block', () => {
  it('is delimited, pointers only, shareable only, and says how to ask for more', () => {
    expect(block.startsWith(begin)).toBe(true);
    expect(block.endsWith(end)).toBe(true);
    expect(block).toContain('`README.md`');
    expect(block).toContain('`docs/`');
    expect(block).toContain('/data/intel/projects/p1.json');
    expect(block).toContain('ask the user in the chat');
    expect(block).not.toContain('.claude/rules');
  });
  it('stays small (tokens counted)', () => {
    expect(estimateTokens(block)).toBeLessThan(400);
    expect(estimateTokens('abcd')).toBe(1);
    expect(estimateTokens('abcde')).toBe(2);
  });
  it('root stub lists opted-in projects, or says none', () => {
    expect(renderRootStub(buildRootManifest({ now: NOW, projects: [] }), 'projects')).toContain(INTEL_POINTERS.rootStub.none);
    const t = renderRootStub(buildRootManifest({ now: NOW, projects: [{ id: 'p1', name: 'Demo', folder: '/work/demo', manifest: 'p1.json' }] }), 'projects');
    expect(t).toContain('Demo: `/work/demo` (index: `projects/p1.json`)');
  });
});

describe('planAgentsFile never overwrites', () => {
  it('no file: create', () => {
    const p = planAgentsFile(null, block);
    expect(p).toMatchObject({ action: 'create', removed: [] });
    expect(p.after).toBe(`${block}\n`);
  });
  it('existing file: append after the user\'s text, which is kept byte for byte', () => {
    const mine = '# My rules\n\nDo not touch.\n';
    const p = planAgentsFile(mine, block);
    expect(p.action).toBe('append');
    expect(p.after.startsWith(mine)).toBe(true);
    expect(p.removed).toEqual([]);
    expect(p.added[0]).toBe(begin);
  });
  it('a second write is unchanged; a changed manifest replaces only the old block', () => {
    const mine = '# Mine\n';
    const once = planAgentsFile(mine, block).after;
    expect(planAgentsFile(once, block).action).toBe('unchanged');
    const next = renderAgentsBlock(buildProjectManifest({ id: 'p1', name: 'Demo', now: NOW, exists: () => true }), {});
    const upd = planAgentsFile(once + '\nTail by me\n', next);
    expect(upd.action).toBe('update');
    expect(upd.after.startsWith(mine)).toBe(true);
    expect(upd.after.endsWith('\nTail by me\n')).toBe(true);
    expect(upd.removed[0]).toBe(begin);
  });
  it('refuses unpaired markers and oversize files; writes nothing', () => {
    for (const t of [`x\n${begin}\nno end`, `${end}\n${begin}`, `${begin}\n${begin}\n${end}`]) expect(planAgentsFile(t, block)).toMatchObject({ action: 'blocked', after: t });
    const big = 'a'.repeat(INTEL_POINTERS.maxExistingBytes + 1);
    expect(planAgentsFile(big, block)).toMatchObject({ action: 'blocked', after: big });
  });
});

describe('removeAgentsBlock takes back only what was added', () => {
  const cases = ['# Mine\n', '# Mine', '# Mine\n\n', 'a\nb\n\nc\n', ''];
  for (const mine of cases) {
    it(`restores ${JSON.stringify(mine)} after an append`, () => {
      const after = planAgentsFile(mine, block).after;
      const r = removeAgentsBlock(after, mine === '' ? true : false);
      expect(r.changed).toBe(true);
      expect(r.text.trimEnd()).toBe(mine.trimEnd());
      if (mine.endsWith('\n')) expect(r.text).toBe(mine);
    });
  }
  it('a file the app created is deleted when only the block is left, kept when the user added text', () => {
    const created = planAgentsFile(null, block).after;
    expect(removeAgentsBlock(created, true)).toMatchObject({ changed: true, deleteFile: true, text: '' });
    expect(removeAgentsBlock(created, false)).toMatchObject({ deleteFile: false });
    expect(removeAgentsBlock(`${created}\nMy own lines\n`, true)).toMatchObject({ deleteFile: false, text: 'My own lines\n' });
  });
  it('no block: nothing changes; unpaired markers: blocked', () => {
    expect(removeAgentsBlock('plain\n', true)).toEqual({ changed: false, text: 'plain\n', deleteFile: false });
    expect(removeAgentsBlock(`x ${begin}`, true)).toMatchObject({ changed: false, blocked: expect.any(String) });
  });
});
