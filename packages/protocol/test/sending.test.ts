import { describe, expect, it } from 'vitest';
import { CLAUDE_PARITY, MODELS, QUEUED_WORD, SEND_MODE, SENDING, sendingCopy, sendingCopyFor, type SendingKind } from '../src/config.js';

const kinds = Object.keys(SEND_MODE) as SendingKind[];
/** Every sentence a CLI's copy can produce (functions called with a spread of arguments). */
const allStrings = (kind: SendingKind): string[] => {
  const c = sendingCopy(kind);
  return [c.name, c.hint, c.sendLabel, c.sendExplain, c.noNow ?? '', c.nowRefused, c.whyQueued, c.state.sent, c.state.sentNow, c.state.held, c.state.heldFor('1m'), c.state.seen,
    c.state.queued(undefined), c.state.queued(0), c.state.queued(1), c.state.queued(4)];
};

describe('IDX-199 SENDING copy and priorities', () => {
  it('names the three behaviours the same everywhere', () => {
    expect(SENDING.names).toEqual({ send: 'Send', sendNow: 'Send now', redirect: 'Redirect' });
    expect(sendingCopy('claude').hint).toBe('Enter adds to this reply · ⌘ Enter stops it and sends');
    expect(sendingCopy('claude').hint).not.toContain('send now');
    for (const k of ['gemini', 'grok', 'cursor'] as const) expect(sendingCopy(k).hint).not.toContain('send now'); // no steering: the hint never promises it
  });
  it('IDX-839 the composer hint is true for each agent: it never says queue where the agent cannot, and says what ⌘↵ does (it stops the reply)', () => {
    expect(sendingCopy('gemini').hint).toBe('Enter sends after this reply · ⌘ Enter stops it and sends');
    expect(sendingCopy('cursor').hint).toBe('Enter sends after this reply · ⌘ Enter stops it and sends');
    expect(sendingCopy('grok').hint).toBe('Enter queues it in Grok · ⌘ Enter stops it and sends');
    for (const k of kinds) {
      expect(sendingCopy(k).hint).not.toMatch(/interrupt/); // ⌘↵ is Redirect: it stops and sends; "interrupt" said neither
      if (SEND_MODE[k] !== 'native-queue') expect(sendingCopy(k).hint).not.toMatch(/queue/);
    }
  });
  it('IDX-839 one lifecycle in plain words: every waiting line starts with "Queued", says when it goes, and explains itself on hover', () => {
    for (const k of kinds) {
      const c = sendingCopy(k);
      expect(c.state.held.startsWith(QUEUED_WORD)).toBe(true);
      expect(c.state.queued(0).startsWith(QUEUED_WORD)).toBe(true);
      if (c.mode === 'steer') expect(c.state.sent.startsWith(QUEUED_WORD)).toBe(true);
      expect(c.state.heldFor('3m 10s')).toBe(`${c.state.held} (running 3m 10s)`);
      expect(c.whyQueued).toContain(c.name);
      expect(c.whyQueued).toMatch(/⌘↵ stops the reply/);
      expect(`${c.state.held} ${c.whyQueued}`).not.toMatch(/mid-turn/); // jargon gone from what the person reads
    }
    expect(sendingCopy('gemini').whyQueued).toMatch(/can't read a message while it works/);
    expect(SENDING.withdraw.tooLate('Gemini')).toMatch(/Too late/);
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
    expect(sendingCopy('gemini').whyQueued).toMatch(/Gemini/);
    expect(SENDING.blocked.sendAnywayDetail).toMatch(/Nothing is approved/);
  });
});

describe('IDX-505 per-agent wording comes from one table and never names another agent', () => {
  const label = (k: SendingKind): string => MODELS.providerLabel[k];
  it('the name is the existing provider label', () => {
    for (const k of kinds) expect(sendingCopy(k).name).toBe(label(k));
  });
  it.each(kinds)('%s: no sentence names another agent', (k) => {
    for (const other of kinds.filter((o) => o !== k)) {
      for (const text of allStrings(k)) expect(text, `${k}: "${text}"`).not.toContain(label(other));
    }
  });
  it('the wording follows how the agent really takes a message midway', () => {
    expect(SEND_MODE).toEqual({ claude: 'steer', codex: 'steer', gemini: 'host-hold', grok: 'native-queue', cursor: 'host-hold', kimi: 'host-hold', opencode: 'host-hold', dsh: 'host-hold' });
    expect(sendingCopy('claude').noNow).toBeUndefined();
    expect(sendingCopy('grok').state.queued(2)).toBe('Queued in Grok \u00b7 2 ahead');
    expect(sendingCopy('grok').state.queued(0)).toBe('Queued in Grok \u00b7 runs next');
    expect(sendingCopy('grok').whyQueued).not.toMatch(/can't read/);
    expect(sendingCopy('grok').nowRefused).toMatch(/queues/);
    expect(sendingCopy('grok').withdrawable).toBe(false);
    expect(sendingCopy('gemini').withdrawable).toBe(true);
  });
  it('a kind with no chat sending of its own reads like Claude', () => {
    expect(sendingCopyFor('shell').name).toBe('Claude');
    expect(sendingCopyFor(undefined).name).toBe('Claude');
  });
});
