import { describe, expect, it } from 'vitest';
import { STEP_ROWS } from '#config';
import { liveOutputNote, outputTail, streamsOutput } from './liveOutput';

describe('ticket 1656 live output of a running command', () => {
  it('only a CLI that streams a tool\'s output is said to; unknown and the others say it arrives at the end', () => {
    expect(streamsOutput('grok')).toBe(true);
    for (const k of ['claude', 'gemini', 'cursor', 'opencode', 'codex', 'kimi', 'dsh', 'nope', undefined]) expect(streamsOutput(k)).toBe(false);
    expect(liveOutputNote('opencode')).toBe(STEP_ROWS.liveOutput.waiting);
    expect(liveOutputNote('claude')).toBe('Output arrives when the command ends.');
    expect(liveOutputNote('grok')).toBe(STEP_ROWS.liveOutput.noneYet);
  });
  it('the tail is the newest lines, and is capped in characters', () => {
    const text = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`).join('\n') + '\n';
    const tail = outputTail(text);
    expect(tail.split('\n')).toHaveLength(STEP_ROWS.liveOutput.tailLines);
    expect(tail.endsWith('line 40')).toBe(true);
    expect(outputTail('x'.repeat(STEP_ROWS.liveOutput.tailMaxChars * 2))).toHaveLength(STEP_ROWS.liveOutput.tailMaxChars);
  });
});
