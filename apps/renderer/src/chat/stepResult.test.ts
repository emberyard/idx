import { describe, expect, it } from 'vitest';
import { commandHint, lastLines, markedExitCode, stepResult } from './stepResult';

describe('IDX-1599 stepResult: a tick never means "not known"', () => {
  it('a known exit code decides: 0 passed, non-zero failed', () => {
    expect(stepResult({ exitCode: 0 })).toBe('passed');
    expect(stepResult({ exitCode: 1 })).toBe('failed');
    expect(stepResult({ exitCode: 0, text: 'FAILED' })).toBe('passed');
  });
  it('no exit code: an explicit failure marker in the last lines = failed', () => {
    expect(stepResult({ text: 'PASS a\nFAILED (3) total 614.6s\nCommand failed with exit code 1\nEXIT 1' })).toBe('failed');
    expect(stepResult({ text: 'ran\nEXIT 2' })).toBe('failed');
    expect(stepResult({ text: 'done, exit code 3' })).toBe('failed');
    expect(stepResult({ text: 'Command failed' })).toBe('failed');
  });
  it('no exit code, no marker = unknown (never passed)', () => {
    expect(stepResult({ text: 'all good\nEXIT 0' })).toBe('unknown');
    expect(stepResult({ text: '' })).toBe('unknown');
    expect(stepResult({})).toBe('unknown');
    expect(stepResult({ exitCode: null, text: 'exit code 0' })).toBe('unknown');
  });
  it('reads the exit code a marker names', () => {
    expect(markedExitCode('x\nEXIT 1')).toBe(1);
    expect(markedExitCode('Command failed with exit code 4')).toBe(4);
    expect(markedExitCode('EXIT 0')).toBeNull();
    expect(markedExitCode('nothing')).toBeNull();
  });
  it('keeps the newest lines only', () => {
    expect(lastLines('a\nb\nc\n\n', 2)).toBe('b\nc');
  });
});

describe('IDX-1599 commandHint: first plain words, never a variable or a flag list', () => {
  it('names the program and its first plain word', () => {
    expect(commandHint('pnpm check:pr --no-fetch')).toBe('pnpm check:pr');
    expect(commandHint('# comment\nset -e\ngrep -n foo file')).toBe('grep');
  });
  it('never shows shell variables', () => {
    expect(commandHint('pnpm --dir $W check:pr')).toBe('pnpm');
    expect(commandHint('$W/run.sh')).toBe('');
  });
  it('is short', () => {
    expect(commandHint('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa bbb').length).toBeLessThanOrEqual(28);
  });
});
