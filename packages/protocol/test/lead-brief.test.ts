import { describe, expect, it } from 'vitest';
import { LEAD, isWorkerStartTool, leadPath, workersCap } from '../src/config-lead.js';
import { leadBrief, withoutBrief } from '../src/lead-brief.js';

describe('lead briefing', () => {
  it('keeps the goal, the later decisions, the files, the instructions and the memory pointer', () => {
    const text = leadBrief({
      messages: [
        { role: 'user', text: 'Build the parser' },
        { role: 'assistant', text: 'Reading src/parse.ts', paths: ['src/parse.ts'] },
        { role: 'user', text: 'Use the existing tokens' },
        { role: 'user', text: 'Leave the tests green' },
      ],
      instructions: 'Prefer small edits.',
      memory: ['pnpm, never npm'],
      memoryCount: 3,
    });
    expect(text).toContain('Goal: Build the parser');
    expect(text).toContain('- Use the existing tokens');
    expect(text).toContain('- Leave the tests green');
    expect(text).toContain('- src/parse.ts');
    expect(text).toContain('Prefer small edits.');
    expect(text).toContain(LEAD.memoryHead(3));
    expect(text).toContain('- pnpm, never npm');
    expect(text).toContain(LEAD.memoryPointer);
  });

  it('clips a long goal and a long whole, and says when there are no instructions', () => {
    const text = leadBrief({ messages: [{ role: 'user', text: 'g'.repeat(LEAD.goalChars + 40) }] });
    expect(text.startsWith('Goal: ')).toBe(true);
    expect(text.split('\n')[0]!.length).toBeLessThanOrEqual(`Goal: ${'g'.repeat(LEAD.goalChars)}`.length);
    expect(text).toContain(LEAD.noInstructions);
    const clipped = leadBrief({ messages: [{ role: 'user', text: 'x' }], instructions: 'i'.repeat(LEAD.instructionChars + 40) });
    expect(clipped).toContain(`${'i'.repeat(LEAD.instructionChars - 1)}…`);
    // File paths are the one part that is not clipped per line, so a long list is what hits the whole-briefing cap.
    const huge = leadBrief({
      messages: [{ role: 'user', text: 'x', paths: Array.from({ length: LEAD.files }, (_, i) => `src/${'p'.repeat(200)}-${i}.ts`) }],
    });
    expect(huge.length).toBeLessThanOrEqual(LEAD.totalChars);
    expect(huge.endsWith('…')).toBe(true);
  });
});

describe('who can lead', () => {
  it('names the agents that take the tool server, and a plain reason for the ones that cannot', () => {
    expect(leadPath('claude', false)).toEqual({ via: 'tools', cannot: null });
    expect(leadPath('grok', false)).toEqual({ via: 'tools', cannot: null });
    expect(leadPath('codex', false)).toEqual({ via: 'hand', cannot: LEAD.cannotCodex });
    expect(leadPath('claude', true)).toEqual({ via: 'hand', cannot: LEAD.cannotAntigravity });
    expect(leadPath('shell', false).via).toBe('hand');
  });

  it('recognises the start-worker tool under each agent\'s name for it', () => {
    expect(isWorkerStartTool('idx_worker_start')).toBe(true);
    expect(isWorkerStartTool('mcp__idx__idx_worker_start')).toBe(true);
    expect(isWorkerStartTool('idx_worker_stop')).toBe(false);
  });

  it('uses the default cap unless the stored value is a whole number in range', () => {
    expect(workersCap(undefined)).toBe(LEAD.capDefault);
    expect(workersCap(1.5)).toBe(LEAD.capDefault);
    expect(workersCap(0)).toBe(LEAD.capMin);
    expect(workersCap(99)).toBe(LEAD.capMax);
    expect(workersCap(3)).toBe(3);
  });
});

describe('IDX-1329 a worker answer as the person reads it', () => {
  const brief = leadBrief({ messages: [{ role: 'user', text: 'Plan the offline sync' }], instructions: 'Working rules: think in parallel.', memory: ['Use pnpm'], memoryCount: 1 });
  it('takes out a quoted briefing and the Task label, and keeps the answer around it', () => {
    expect(withoutBrief(`${brief}\n\nTask:\nWrite the tests`)).toBe('Write the tests');
    expect(withoutBrief(`Here is what I was asked.\n\n${brief}\n\nTask:\nWrite the tests\n\nAdded 12 tests.`)).toBe('Here is what I was asked.\n\nWrite the tests\n\nAdded 12 tests.');
    const shown = withoutBrief(`echo: ${brief}\n\nTask:\nWrite the tests`);
    for (const word of ['Goal:', 'Instructions:', 'Working rules', 'Project memory', LEAD.memoryPointer, 'Task:']) expect(shown).not.toContain(word);
  });
  it('takes out a briefing that was cut before its last line', () => {
    expect(withoutBrief(`Done.\n\n${brief.slice(0, brief.indexOf('Project memory'))}…`)).toBe('Done.');
  });
  it('leaves an answer with no briefing as it is', () => {
    expect(withoutBrief('Added 12 tests.\n\n2 files changed')).toBe('Added 12 tests.\n\n2 files changed');
    expect(withoutBrief('Goal: ship it by Friday.')).toBe('Goal: ship it by Friday.');
    expect(withoutBrief('')).toBe('');
  });
});
