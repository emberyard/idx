import { describe, expect, it } from 'vitest';
import { PLAIN_FAILURE } from '@idx/protocol/config-plain-failure';
import { PLAIN_ERROR_FALLBACK, looksRaw, plainError, plainStop, plainText } from './plainError';

describe('plainError (ticket 1350): no raw error text on screen', () => {
  it('keeps a plain sentence and drops the Error: prefix and the stack', () => {
    expect(plainError(new Error('Host is not running'))).toBe(PLAIN_FAILURE.engine);
    expect(plainError(new Error('Error: The folder is gone\n    at x (file:///a.js:1:1)'))).toBe('The folder is gone');
  });
  it('gives the plain next step for codes, stacks, JSON, internal names and paths inside the app', () => {
    for (const raw of [
      '{"code":-32603,"message":"x"}',
      'session.list failed',
      'Cannot read properties of undefined (reading \'model\')',
      'failed at /Applications/IDX.app/Contents/Resources/app.asar/out/host/index.js:4:1',
    ]) expect(plainError(new Error(raw))).toBe(PLAIN_ERROR_FALLBACK);
    expect(plainError(undefined)).toBe(PLAIN_ERROR_FALLBACK);
    // ticket 2017: a failure of a known kind has its own sentence
    expect(plainError(new Error('SQLITE_BUSY: database is locked'))).toBe(PLAIN_FAILURE.locked);
    // a code a person can act on becomes its plain words, never the code
    expect(plainError(new Error('getaddrinfo ENOTFOUND api.anthropic.com'))).toBe(PLAIN_FAILURE.network);
    expect(plainError(new Error('EACCES'))).toBe('That file or folder is not allowed for this app.');
  });
  it('plainText keeps empty as empty; plainStop turns a CLI dump into the start-failure words', () => {
    expect(plainText('')).toBe('');
    expect(plainText('Signed out')).toBe('Signed out');
    expect(looksRaw('TypeError: x')).toBe(true);
    const s = plainStop("Start failed: Claude failed to start: Claude Code process exited with code 1. stderr: TypeError: Cannot read properties of undefined (reading 'model') at file:///opt/claude/cli.js:12:7");
    expect(s).toBe('The agent stopped right away. It started and then closed before you could use it.');
    expect(plainStop('The export stopped after the totals sheet.')).toBe('The export stopped after the totals sheet.');
  });
});
