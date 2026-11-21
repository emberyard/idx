import { describe, expect, it } from 'vitest';
import { APP_MEMORY } from '../src/config-memory.js';
import {
  channelForAgent, claudeProjectLoaded, composePreface, instructionPlan, maskMemoryText, normalizeMemory, searchMemory, suggestLines,
  type InstructionRead,
} from '../src/app-memory.js';

const read = (over: Partial<InstructionRead> & Pick<InstructionRead, 'rel' | 'scope'>): InstructionRead => ({
  exists: true, tooLarge: false, unreadable: false, text: 'be brief', ...over,
});

describe('memory preface', () => {
  it('masks a key and refuses a note that is only a key', () => {
    const mixed = maskMemoryText('the token is sk-abcdefghijklmnopqrstuvwxyz and the build uses pnpm');
    expect(mixed.masked).toBe(1);
    expect(mixed.refused).toBe(false);
    expect(mixed.text).not.toContain('sk-abcdefghijklmnopqrstuvwxyz');
    expect(mixed.text).toContain('pnpm');
    const only = maskMemoryText('sk-abcdefghijklmnopqrstuvwxyz');
    expect(only.refused).toBe(true);
  });

  it('claude names the files it loads and does not paste them; grok copies the user file', () => {
    const files = [
      read({ scope: 'you', rel: '.claude/CLAUDE.md', text: 'user rules' }),
      read({ scope: 'project', rel: 'CLAUDE.md', text: 'project rules' }),
      read({ scope: 'project', rel: 'AGENTS.md', text: 'agents' }),
    ];
    const claude = instructionPlan('claude', files);
    expect(claude.map((f) => f.how)).toEqual(['loaded-by-agent', 'loaded-by-agent']);
    expect(claude.map((f) => f.path)).toEqual(['.claude/CLAUDE.md', 'CLAUDE.md']);
    expect(claudeProjectLoaded(['CLAUDE.md', 'AGENTS.md'])).toEqual(['CLAUDE.md']);
    expect(claudeProjectLoaded(['AGENTS.md'])).toEqual(['AGENTS.md']);
    const grok = instructionPlan('grok', files);
    expect(grok.find((f) => f.scope === 'you')).toMatchObject({ how: 'preface', body: 'user rules' });
    expect(grok.find((f) => f.path === 'CLAUDE.md')?.how).toBe('loaded-by-agent');
    const gemini = instructionPlan('gemini', [read({ scope: 'project', rel: 'GEMINI.md', text: 'gemini rules' })]);
    expect(gemini[0]).toMatchObject({ how: 'preface', body: 'gemini rules' });
  });

  it('a shell is handed nothing; a preface lists notes and names a file that could not be read', () => {
    expect(channelForAgent('shell')).toBe('none');
    expect(channelForAgent('claude')).toBe('system-prompt');
    expect(channelForAgent('dsh')).toBe('preface');
    const text = composePreface(
      [{ id: 'a', scope: 'you', text: 'the mascot is a red fox' }, { id: 'b', scope: 'project', text: 'use pnpm' }],
      [{ scope: 'project', path: 'CLAUDE.md', how: 'unreadable' }],
    );
    expect(text.text).toContain(APP_MEMORY.preface.notesHeader);
    expect(text.text).toContain('You\n- the mascot is a red fox');
    expect(text.text).toContain('This project\n- use pnpm');
    expect(text.text).toContain('CLAUDE.md: could not be read');
    expect(text.itemIds).toEqual(['a', 'b']);
  });

  it('caps the notes and says how many more are on the page', () => {
    const items = Array.from({ length: APP_MEMORY.prefaceItemMax + 3 }, (_, i) => ({ id: String(i), scope: 'you' as const, text: `note ${i}` }));
    const text = composePreface(items, []);
    expect(text.itemIds).toHaveLength(APP_MEMORY.prefaceItemMax);
    expect(text.text).toContain('3 more notes are on the Memory page.');
  });

  it('suggests a remembered line and a decision, and drops a secret, a fence and a repeat', () => {
    const taken = new Set([normalizeMemory('use pnpm')]);
    const lines = suggestLines(
      'Remember that the mascot is a red fox\nplease remember sk-abcdefghijklmnopqrstuvwxyz\n```\nremember that this is code\n```\nWe decided that the port is 9.',
      'Always run the checks before you finish.\nRemember that use pnpm',
      taken,
    );
    expect(lines.map((l) => l.text)).toContain('the mascot is a red fox');
    expect(lines.find((l) => l.kind === 'decision')?.text).toBe('the port is 9.');
    expect(lines.some((l) => l.text.includes('sk-'))).toBe(false);
    expect(lines.some((l) => l.text.includes('this is code'))).toBe(false);
    expect(lines.some((l) => l.text === 'use pnpm')).toBe(false);
    expect(lines.some((l) => l.text.startsWith('Always run'))).toBe(true);
  });

  it('search keeps a note only when every word is in it', () => {
    const items = [{ text: 'red fox mascot', sourceTitle: null }, { text: 'blue door', sourceTitle: 'fox' }];
    expect(searchMemory(items, 'red fox').map((i) => i.text)).toEqual(['red fox mascot']);
    expect(searchMemory(items, 'fox').map((i) => i.text)).toEqual(['red fox mascot', 'blue door']);
  });
});
