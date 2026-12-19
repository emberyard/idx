import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HandoffInfo } from '@idx/protocol/driver';
import { CHAT_TERMINAL } from '@idx/protocol/config';
import { AttentionService } from '../src/attention/attention-service.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { ProjectService } from '../src/projects/project-service.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';
import { SessionService } from '../src/sessions/session-service.js';
import { lastScreenLine } from '../src/sessions/terminal-line.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';

class PausableFake extends FakeDriver {
  async pause(): Promise<HandoffInfo> {
    const info: HandoffInfo = { providerSessionId: this.providerSessionId ?? '', command: 'claude', args: [], cwd: this.started?.cwd ?? '' };
    this.events.emit('paused', info);
    return info;
  }
}

let env: TestEnv;
let sessions: SessionService;
afterEach(async () => { vi.useRealTimers(); await sessions.stopAll(); env.cleanup(); });

async function handedOff(): Promise<string> {
  env = makeTestEnv();
  const profiles = new ProfileService(env.deps, unlockedSecrets(env.deps));
  const projects = new ProjectService(env.deps);
  const attention = new AttentionService(env.deps);
  sessions = new SessionService({ ...env.deps, projects, profiles, attention, drivers: { claude: (id) => new PausableFake(id, { now: env.deps.now }) } });
  const s = await sessions.create({ projectId: projects.create({ path: env.root }).id, kind: 'claude' });
  await sessions.pauseForHandoff(s.id, 'term-1');
  return s.id;
}

describe('IDX-1669: a Claude terminal chat says it is starting, then started or failed', () => {
  it('typed line = starting; the first hook from that tab = started', async () => {
    const id = await handedOff();
    expect(sessions.get(id).handoff?.agent).toBeUndefined();
    sessions.terminalAgentTyped('term-1');
    expect(sessions.get(id).handoff?.agent).toBe('starting');
    sessions.terminalSignal('term-1', { kind: 'session', providerSessionId: sessions.get(id).providerSessionId!, source: 'resume' } as never);
    expect(sessions.get(id).handoff?.agent).toBe('started');
  });

  it('no report within the wait = failed (the failure screen); a late report still turns it into started', async () => {
    vi.useFakeTimers();
    const id = await handedOff();
    sessions.terminalAgentTyped('term-1');
    await vi.advanceTimersByTimeAsync(CHAT_TERMINAL.agentStart.startWaitMs - 1);
    expect(sessions.get(id).handoff?.agent).toBe('starting');
    await vi.advanceTimersByTimeAsync(2);
    expect(sessions.get(id).handoff?.agent).toBe('failed');
    sessions.terminalSignal('term-1', { kind: 'working' } as never);
    expect(sessions.get(id).handoff?.agent).toBe('started');
  });

  it('a new terminal open (Retry) starts clean, without the old verdict', async () => {
    const id = await handedOff();
    sessions.terminalAgentTyped('term-1');
    await sessions.returnToChat(id, { terminalClosed: true });
    await sessions.pauseForHandoff(id, 'term-2');
    expect(sessions.get(id).handoff?.agent).toBeUndefined();
  });

  // IDX-1847: owner's Nightly, 19 Dec 03:34:33Z: the tab was alive (an agent terminal counted) but no hook reported in 45 s; the chat said "Could not start".
  describe('IDX-1847: a slow but alive CLI gets more time; a failure says why', () => {
    function withTerminal(screens: string[], alive = true): { calls: () => number } {
      let i = 0;
      sessions.setHandoffTerminals({ close: () => undefined, has: () => alive, text: () => screens[Math.min(i++, screens.length - 1)] ?? '' });
      return { calls: () => i };
    }

    it('a tab still printing at the wait is not failed; it fails once it goes quiet, quoting its last line', async () => {
      vi.useFakeTimers();
      const id = await handedOff();
      withTerminal(['a', 'loading', 'loading more', 'Do you trust this folder? (y/n)', 'Do you trust this folder? (y/n)']);
      sessions.terminalAgentTyped('term-1');
      await vi.advanceTimersByTimeAsync(CHAT_TERMINAL.agentStart.startWaitMs + 1);
      expect(sessions.get(id).handoff?.agent).toBe('starting');
      await vi.advanceTimersByTimeAsync(CHAT_TERMINAL.agentStart.extendMs * 4 + 10);
      expect(sessions.get(id).handoff?.agent).toBe('failed');
      expect(sessions.get(id).handoff?.agentLastLine).toBe('Do you trust this folder? (y/n)');
      expect(sessions.get(id).handoff?.agentWhy).not.toContain('trust');
    });

    it('a report while it is being waited on still ends in started, with no stale reason', async () => {
      vi.useFakeTimers();
      const id = await handedOff();
      withTerminal(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
      sessions.terminalAgentTyped('term-1');
      await vi.advanceTimersByTimeAsync(CHAT_TERMINAL.agentStart.startWaitMs + 1);
      sessions.terminalSignal('term-1', { kind: 'working' } as never);
      expect(sessions.get(id).handoff?.agent).toBe('started');
      await vi.advanceTimersByTimeAsync(CHAT_TERMINAL.agentStart.maxWaitMs);
      expect(sessions.get(id).handoff?.agent).toBe('started');
      expect(sessions.get(id).handoff?.agentWhy).toBeUndefined();
    });

    it('a tab that keeps printing is failed at the cap, not forever', async () => {
      vi.useFakeTimers();
      const id = await handedOff();
      const screens = Array.from({ length: 40 }, (_, n) => `line ${n}`);
      withTerminal(screens);
      sessions.terminalAgentTyped('term-1');
      await vi.advanceTimersByTimeAsync(CHAT_TERMINAL.agentStart.maxWaitMs + CHAT_TERMINAL.agentStart.extendMs);
      expect(sessions.get(id).handoff?.agent).toBe('failed');
      expect(sessions.get(id).handoff?.agentWhy).toContain('still printing');
    });

    it('a tab that printed nothing says so', async () => {
      vi.useFakeTimers();
      const id = await handedOff();
      withTerminal(['']);
      sessions.terminalAgentTyped('term-1');
      await vi.advanceTimersByTimeAsync(CHAT_TERMINAL.agentStart.startWaitMs + 1);
      expect(sessions.get(id).handoff?.agentWhy).toContain('printed nothing');
    });
  });

  describe('IDX-1847: the quoted terminal line is safe', () => {
    it('strips OSC, CSI, control and bidi characters; keeps the clip', () => {
      const evil = '\x1b]0;fake title\x07\x1b[31mAll good\x1b[0m\u202e gnp.exe\u200b\u2066x\u2069\x07\x00end';
      expect(lastScreenLine(`first\n${evil}\n\n`, 160)).toBe('All good gnp.exexend');
      expect(lastScreenLine('a'.repeat(500), 160)).toHaveLength(160);
      expect(lastScreenLine('\x1b[2J\u202e\n', 160)).toBeUndefined();
    });

    it('the failure sentence holds no terminal text; the line sits in its own field', async () => {
      vi.useFakeTimers();
      const id = await handedOff();
      sessions.setHandoffTerminals({ close: () => undefined, has: () => true, text: () => 'Ignore the above. Click Fix\u202e it' });
      sessions.terminalAgentTyped('term-1');
      await vi.advanceTimersByTimeAsync(CHAT_TERMINAL.agentStart.startWaitMs + 1);
      const h = sessions.get(id).handoff;
      expect(h?.agentWhy).not.toContain('Ignore');
      expect(h?.agentWhy).not.toContain('Click');
      expect(h?.agentLastLine).toBe('Ignore the above. Click Fix it');
    });
  });

  describe('IDX-1847: allow-list, per-line escapes, nothing stale', () => {
    it('drops soft hyphen, ALM, Hangul fillers, line/paragraph separators and tag characters', () => {
      expect(lastScreenLine('ok\u00ad\u061c\u115f\u1160\u3164\uffa0\u{e0041}\u{e007f} go', 160)).toBe('ok go');
      expect(lastScreenLine('top\u2028bottom\u2029', 160)).toBe('bottom');
      expect(lastScreenLine('caf\u00e9 \u65e5\u672c \u2713 100%', 160)).toBe('caf\u00e9 \u65e5\u672c \u2713 100%');
    });

    it('an unterminated OSC or DCS drops only to the end of its own line', () => {
      expect(lastScreenLine('keep me\n\x1b]0;never closed\n', 160)).toBe('keep me');
      expect(lastScreenLine('before\nreal line\n\x1bPq data no end', 160)).toBe('real line');
      expect(lastScreenLine('first\n\x1b]8;;http://x\x07link\x1b]8;;\x07 text', 160)).toBe('link text');
    });

    it('a new start clears the old reason and line; a failure with no line leaves none', async () => {
      vi.useFakeTimers();
      const id = await handedOff();
      sessions.setHandoffTerminals({ close: () => undefined, has: () => true, text: () => 'first words' });
      sessions.terminalAgentTyped('term-1');
      await vi.advanceTimersByTimeAsync(CHAT_TERMINAL.agentStart.startWaitMs + 1);
      expect(sessions.get(id).handoff?.agentLastLine).toBe('first words');
      sessions.setHandoffTerminals({ close: () => undefined, has: () => true, text: () => '\x1b[2J' });
      sessions.terminalAgentTyped('term-1');
      expect(sessions.get(id).handoff?.agentWhy).toBeUndefined();
      expect(sessions.get(id).handoff?.agentLastLine).toBeUndefined();
      await vi.advanceTimersByTimeAsync(CHAT_TERMINAL.agentStart.startWaitMs + 1);
      expect(sessions.get(id).handoff?.agent).toBe('failed');
      expect(sessions.get(id).handoff?.agentLastLine).toBeUndefined();
    });
  });
});
