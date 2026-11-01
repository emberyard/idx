import { describe, expect, it } from 'vitest';
import { SHARED_INSTRUCTIONS as S } from '../src/config-shared-instructions.js';
import { importTarget, pickSource, planTarget, renderBlock, renderCursorRule, scanSecrets, sharedStatus, takeBack, targetFor } from '../src/shared-instructions.js';

const gemini = targetFor('gemini', 'project');
const cursor = targetFor('cursor', 'project');
const text = (src = 'CLAUDE.md') => ({ block: renderBlock(importTarget('project', src, '/x')), rule: renderCursorRule(src) });

describe('IDX-736 shared instructions: planning', () => {
  it('picks the first source that exists, CLAUDE.md before AGENTS.md', () => {
    expect(pickSource('project', (r) => r === 'AGENTS.md' || r === 'CLAUDE.md')).toBe('CLAUDE.md');
    expect(pickSource('project', (r) => r === '.claude/CLAUDE.md')).toBe('.claude/CLAUDE.md');
    expect(pickSource('user', () => false)).toBeNull();
  });

  it('creates GEMINI.md with an import and nothing else', () => {
    const p = planTarget(gemini, null, text());
    expect(p.action).toBe('create');
    expect(p.after).toContain('@./CLAUDE.md');
    expect(p.after.startsWith(S.markers.begin)).toBe(true);
  });

  it('appends after the person\'s own text and leaves it byte for byte', () => {
    const mine = '# My Gemini notes\nBe brief.\n';
    const p = planTarget(gemini, mine, text());
    expect(p.action).toBe('append');
    expect(p.after.startsWith(mine)).toBe(true);
    expect(p.removed).toEqual([]);
  });

  it('is unchanged when the block is current and an update when the source moved', () => {
    const first = planTarget(gemini, null, text()).after;
    expect(planTarget(gemini, first, text()).action).toBe('unchanged');
    const moved = planTarget(gemini, first, text('.claude/CLAUDE.md'));
    expect(moved.action).toBe('update');
    expect(moved.after).toContain('@./.claude/CLAUDE.md');
    expect(moved.removed.join('\n')).toContain('@./CLAUDE.md');
  });

  it('blocks on unpaired markers and on a huge file', () => {
    expect(planTarget(gemini, `${S.markers.begin}\nmine`, text()).action).toBe('blocked');
    expect(planTarget(gemini, 'x'.repeat(S.maxFileBytes + 1), text()).action).toBe('blocked');
  });

  it('user scope imports the absolute path', () => {
    expect(importTarget('user', '.claude/CLAUDE.md', '/Users/r/.claude/CLAUDE.md')).toBe('/Users/r/.claude/CLAUDE.md');
    expect(renderBlock('/Users/r/.claude/CLAUDE.md')).toContain('@/Users/r/.claude/CLAUDE.md');
  });

  it('never replaces a Cursor rule the person wrote', () => {
    const p = planTarget(cursor, '---\nalwaysApply: true\n---\nmy rule\n', text());
    expect(p.action).toBe('blocked');
    const own = planTarget(cursor, null, text()).after;
    expect(planTarget(cursor, own, text()).action).toBe('unchanged');
    expect(planTarget(cursor, own, text('AGENTS.md')).action).toBe('update');
  });
});

describe('IDX-736 shared instructions: status and takeback', () => {
  const base = { target: gemini, source: 'CLAUDE.md', sourceProblem: null };
  it('says in sync / out of date / not set up', () => {
    const cur = planTarget(gemini, null, text()).after;
    expect(sharedStatus({ ...base, plan: planTarget(gemini, cur, text()) }).status).toBe('in-sync');
    expect(sharedStatus({ ...base, plan: planTarget(gemini, cur, text('AGENTS.md')) }).status).toBe('out-of-date');
    expect(sharedStatus({ ...base, plan: planTarget(gemini, null, text()) }).status).toBe('not-set-up');
    expect(sharedStatus({ ...base, plan: planTarget(gemini, 'a', text()) }).status).toBe('not-set-up');
  });
  it('no source is not set up; a problem or an unavailable target is not available', () => {
    expect(sharedStatus({ ...base, source: null, plan: null }).status).toBe('not-set-up');
    expect(sharedStatus({ ...base, sourceProblem: 'big', plan: null }).status).toBe('not-available');
    expect(sharedStatus({ target: targetFor('grok', 'user'), source: 'CLAUDE.md', sourceProblem: null, plan: null }).status).toBe('not-available');
  });
  it('Grok is in sync only when it can read the source itself', () => {
    const grok = targetFor('grok', 'project');
    expect(sharedStatus({ target: grok, source: 'CLAUDE.md', sourceProblem: null, plan: null }).status).toBe('in-sync');
    expect(sharedStatus({ target: grok, source: 'AGENTS.md', sourceProblem: null, plan: null }).status).toBe('in-sync');
    expect(sharedStatus({ target: grok, source: '.claude/CLAUDE.md', sourceProblem: null, plan: null }).status).toBe('not-available');
  });
  it('takes back only the block, the file if the app made it, or the owned rule file', () => {
    const mine = '# mine\n';
    const added = planTarget(gemini, mine, text()).after;
    const t = takeBack(gemini, added, false);
    expect(t.text).toBe(mine);
    expect(t.deleteFile).toBe(false);
    const made = planTarget(gemini, null, text()).after;
    expect(takeBack(gemini, made, true).deleteFile).toBe(true);
    expect(takeBack(cursor, planTarget(cursor, null, text()).after, true).deleteFile).toBe(true);
    expect(takeBack(cursor, 'mine', true).changed).toBe(false);
  });
});

describe('IDX-736 shared instructions: secrets', () => {
  it('reports kind and line, never the text', () => {
    const found = scanSecrets('hello\nkey = sk-abcdefghijklmnopqrstuvwxyz123456\n-----BEGIN RSA PRIVATE KEY-----');
    expect(found.map((f) => f.id).sort()).toEqual(['api-key', 'private-key']);
    expect(JSON.stringify(found)).not.toContain('sk-abc');
  });
  it('leaves ordinary instructions alone', () => {
    expect(scanSecrets('# Rules\nUse pnpm. Never commit the password file.\n')).toEqual([]);
  });
});
