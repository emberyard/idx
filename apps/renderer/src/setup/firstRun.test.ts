import { describe, expect, it } from 'vitest';
import type { ClaudeCheck, CursorCheck, GeminiCheck, GrokCheck } from '../host/rpc';
import { cliStates, isFreshInstall, readyClis, type FirstRunChecks } from './firstRun';

// ticket 517: fakes for every CLI state. A check that failed to answer is "unknown", never "not installed".
const ok: FirstRunChecks = {
  claude: { found: true, path: '/x/claude', source: 'common', version: '2.1.295', signedIn: true, tried: [] } as ClaudeCheck,
  codex: { found: true, binary: 'codex', version: '0.170.0', signedIn: true, tried: [] } as CursorCheck,
  gemini: { found: true, version: '0.63.0', auth: 'api-key', agyFound: true, agy: { where: 'terminal', signedIn: true, version: '1.4.2' }, tried: [] } as GeminiCheck,
  grok: { found: true, version: '1.0.67', auth: 'login', tried: [] } as GrokCheck,
  cursor: { found: true, binary: 'cursor-agent', version: '2026.10.22-27dcf5f', signedIn: true, tried: [] } as CursorCheck,
  kimi: { found: true, binary: 'kimi', version: '0.20.1', signedIn: true, tried: [] } as CursorCheck,
  opencode: { found: true, binary: 'opencode', version: '2.2.5', signedIn: true, tried: [] } as CursorCheck,
  dsh: { found: true, version: '0.2.2', keyFound: true, enabled: false, tried: [] },
};
const by = (c: FirstRunChecks) => Object.fromEntries(cliStates(c).map((x) => [x.id, x.state]));

describe('ticket 517: first-run CLI states', () => {
  it('everything installed and signed in is ready', () => {
    expect(by(ok)).toEqual({ claude: 'ok', codex: 'ok', gemini: 'ok', antigravity: 'ok', grok: 'ok', cursor: 'ok', kimi: 'ok', opencode: 'ok', dsh: 'ok' });
    expect(readyClis(cliStates(ok))).toEqual(['claude', 'codex', 'gemini', 'antigravity', 'grok', 'cursor', 'kimi', 'opencode', 'dsh']);
  });
  it('a CLI that is not installed reads missing, the rest are unaffected', () => {
    const s = by({ ...ok, grok: { found: false, auth: 'none', tried: [] } as GrokCheck, claude: { found: false, signedIn: null, tried: [] } as unknown as ClaudeCheck, gemini: { ...ok.gemini!, found: false, agyFound: false, agy: undefined } });
    expect(s).toMatchObject({ claude: 'missing', gemini: 'missing', antigravity: 'missing', grok: 'missing', cursor: 'ok' });
  });
  it('signed out reads signed-out and is not offered as a default', () => {
    const c: FirstRunChecks = { ...ok, claude: { ...ok.claude!, signedIn: false } as ClaudeCheck, gemini: { ...ok.gemini!, auth: 'none', agy: { where: 'terminal', signedIn: false } } as GeminiCheck, cursor: { ...ok.cursor!, signedIn: false } as CursorCheck, grok: { ...ok.grok!, auth: 'none' } as GrokCheck };
    expect(by(c)).toEqual({ claude: 'signed-out', codex: 'ok', gemini: 'signed-out', antigravity: 'signed-out', grok: 'signed-out', cursor: 'signed-out', kimi: 'ok', opencode: 'ok', dsh: 'ok' });
    expect(readyClis(cliStates(c))).toEqual(['codex', 'kimi', 'opencode', 'dsh']);
  });
  it('a sign-in the CLI did not report is unknown, not signed out', () => {
    expect(by({ ...ok, claude: { ...ok.claude!, signedIn: null } as ClaudeCheck }).claude).toBe('unknown');
  });
  it('an old Cursor build is flagged and not offered', () => {
    const s = cliStates({ ...ok, cursor: { ...ok.cursor!, version: '2025.01.02-abcdef0' } as CursorCheck });
    expect(s.find((x) => x.id === 'cursor')?.state).toBe('old-build');
  });
  it('checks the host could not answer are unknown (never missing)', () => {
    expect(by({ claude: null, gemini: null, grok: null, cursor: null, kimi: null, opencode: null, dsh: null })).toEqual({ claude: 'unknown', codex: 'unknown', gemini: 'unknown', antigravity: 'unknown', grok: 'unknown', cursor: 'unknown', kimi: 'unknown', opencode: 'unknown', dsh: 'unknown' });
  });
  it('ticket 1438: Codex is read (signed in = ready, too old = old build, missing = missing)', () => {
    expect(by(ok).codex).toBe('ok');
    expect(by({ ...ok, codex: { ...ok.codex!, tooOld: true } }).codex).toBe('old-build');
    expect(by({ ...ok, codex: { ...ok.codex!, found: false } }).codex).toBe('missing');
  });
  it('only a brand-new data folder is fresh', () => {
    expect(isFreshInstall(0, 0)).toBe(true);
    expect(isFreshInstall(1, 0)).toBe(false);
    expect(isFreshInstall(0, 3)).toBe(false);
  });
});
