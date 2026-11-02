import { describe, expect, it } from 'vitest';
import { CLAUDE_PARITY, MODELS, SEND_MODE, SENDING, sendingCopy, sendingCopyFor, type SendingKind } from '../src/config.js';

const kinds = Object.keys(SEND_MODE) as SendingKind[];
/** Every sentence a CLI's copy can produce (functions called with a spread of arguments). */
const allStrings = (kind: SendingKind): string[] => {
  const c = sendingCopy(kind);
  return [c.name, c.hint, c.sendLabel, c.sendExplain, c.noNow ?? '', c.nowRefused, c.state.sent, c.state.sentNow, c.state.held, c.state.seen,
    c.state.queued(undefined), c.state.queued(0), c.state.queued(1), c.state.queued(4)];
};

describe('IDX-199 SENDING copy and priorities', () => {
  it('names the three behaviours the same everywhere', () => {
    expect(SENDING.names).toEqual({ send: 'Send', sendNow: 'Send now', redirect: 'Redirect' });
    expect(sendingCopy('claude').hint).toBe('↵ send · ⌘↵ interrupt');
    expect(sendingCopy('claude').hint).not.toContain('send now');
    for (const k of ['gemini', 'grok', 'cursor'] as const) expect(sendingCopy(k).hint).not.toContain('send now'); // no steering: the hint never promises it
  });
  it('uses the SDK priorities verified against the claude binary: next folds in at the next step, now cuts the reply being written', () => {
    expect(CLAUDE_PARITY.queuedPriority).toBe('next');
    expect(CLAUDE_PARITY.sendNowPriority).toBe('now');
  });
  it('every message state is plain and distinct', () => {
    for (const k of kinds) {
      const s = sendingCopy(k).state;
      const states = [s.sent, s.sentNow, s.held, s.seen, SENDING.state.waitingCard];
      expect(new Set(states).size).toBe(states.length);
    }
    expect(sendingCopy('gemini').state.held).toMatch(/Gemini/);
    expect(SENDING.blocked.sendAnywayDetail).toMatch(/Nothing is approved/);
  });
});

describe('IDX-505 per-CLI wording comes from one table and never names another CLI', () => {
  const label = (k: SendingKind): string => MODELS.providerLabel[k];
  it('the name is the existing provider label', () => {
    for (const k of kinds) expect(sendingCopy(k).name).toBe(label(k));
  });
  it.each(kinds)('%s: no sentence names another CLI', (k) => {
    for (const other of kinds.filter((o) => o !== k)) {
      for (const text of allStrings(k)) expect(text, `${k}: "${text}"`).not.toContain(label(other));
    }
  });
  it('the wording follows how the CLI really takes a message mid-turn', () => {
    expect(SEND_MODE).toEqual({ claude: 'steer', gemini: 'host-hold', grok: 'native-queue', cursor: 'host-hold' });
    expect(sendingCopy('claude').noNow).toBeUndefined();
    expect(sendingCopy('grok').state.queued(2)).toBe('Queued in Grok \u00b7 2 ahead');
    expect(sendingCopy('grok').state.queued(0)).toBe('Queued in Grok \u00b7 runs next');
    expect(sendingCopy('grok').state.held).not.toMatch(/cannot take/);
    expect(sendingCopy('grok').nowRefused).toMatch(/queues/);
    expect(sendingCopy('grok').withdrawable).toBe(false);
    expect(sendingCopy('gemini').withdrawable).toBe(true);
  });
  it('a kind with no chat sending of its own reads like Claude', () => {
    expect(sendingCopyFor('shell').name).toBe('Claude');
    expect(sendingCopyFor(undefined).name).toBe('Claude');
  });
});
