import { describe, expect, it } from 'vitest';
import { INCIDENTS, failureClassOf, incidentCode } from '../src/config-incidents.js';

// IDX-1853: a failure's code names what happened, from classes the app already knows; unknown only when nothing matches.
describe('failureClassOf', () => {
  const cases: [string, { message?: string; code?: string; kind?: never }, string][] = [
    ['driver quota code', { code: 'quota', message: 'x' }, 'limit'],
    ['driver rate_limit code', { code: 'rate_limit' }, 'limit'],
    ['limit words, no code', { message: "You've hit your limit · resets 4pm" }, 'limit'],
    ['claude auth code', { code: 'authentication_failed' }, 'auth'],
    ['signed out words', { message: 'Not logged in · Please run /login' }, 'auth'],
    ['network code', { code: 'network' }, 'network'],
    ['network words', { message: 'request failed: ECONNRESET' }, 'network'],
    ['claude process exit', { message: 'Claude Code process exited with code 1' }, 'cli-exited'],
    ['driver exited code', { code: 'exited', message: 'closed' }, 'cli-exited'],
    ['model refused', { message: 'There\'s an issue with the selected model (x). It may not exist or you may not have access to it.' }, 'model'],
    ['model not available', { message: 'The model is not available for this account' }, 'model'],
    ['trust refused', { message: 'The agent declined to trust the folder' }, 'trust'],
    ['cli missing', { message: 'spawn claude ENOENT' }, 'cli-missing'],
    ['timeout', { message: 'The request timed out' }, 'timeout'],
    ['hung start', { message: 'Grok did not answer within 15 seconds, so IDX stopped it.' }, 'timeout'],
    ['plan refused', { message: "Claude Code can't use your subscription right now" }, 'refused'],
    ['context', { code: 'context_window' }, 'context'],
    ['truly unknown', { message: 'something strange happened' }, 'unknown'],
    ['nothing at all', {}, 'unknown'],
  ];
  for (const [name, f, want] of cases) it(name, () => expect(failureClassOf(f)).toBe(want));

  it('a specific phrase beats the generic "exited" class', () => {
    expect(failureClassOf({ message: 'process exited with code 1: usage limit reached' })).toBe('limit');
  });
  it('the start kind decides when given, and every class is a storable code', () => {
    expect(failureClassOf({ message: 'x', kind: 'trust' })).toBe('trust');
    expect(failureClassOf({ message: 'x', kind: 'unknown' })).toBe('unknown');
    for (const c of ['limit', 'auth', 'network', 'cli-exited', 'model', 'trust', 'cli-missing', 'timeout', 'refused', 'resume-failed', 'no-copy']) {
      expect(incidentCode(`failure.${c}`)).toBe(`failure.${c}`);
    }
    expect(INCIDENTS.codeMaxChars).toBeGreaterThan(20);
  });
  it('never returns message text', () => {
    expect(failureClassOf({ message: 'secret-token-abc usage limit' })).not.toContain('secret');
  });
});
