import { describe, expect, it, vi } from 'vitest';
import { AgentPresence } from '../src/profiles/agent-presence.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { makeTestEnv, unlockedSecrets } from './helpers.js';

/**
 * Ticket 1384: which built-in agents can run on this Mac. A Mac with only Claude and Gemini; Grok switched off by the person; Codex
 * missing; Cursor hanging on `--version`; Kimi broken. All looked at once, each capped, nothing for a switched-off agent.
 */
const never = () => new Promise<boolean>(() => undefined);

describe('agent presence', () => {
  it('looks at every agent at once; a hanging one is capped and counts as unknown (never hidden); an off one is never probed', async () => {
    const grok = vi.fn(async () => true);
    const changed = vi.fn();
    const started: string[] = [];
    const probe = (name: string, r: () => Promise<boolean>) => () => { started.push(name); return r(); };
    const p = new AgentPresence({
      capMs: 50,
      probes: {
        claude: probe('claude', async () => true),
        gemini: probe('gemini', async () => true),
        codex: probe('codex', async () => false),
        kimi: probe('kimi', async () => { throw new Error('exit 1'); }),
        cursor: probe('cursor', never),
        grok,
      },
      off: (a) => a === 'grok',
      changed,
    });
    expect(p.state('codex')).toBe('unknown');
    expect(p.usable('codex')).toBe(true);
    const t0 = Date.now();
    await p.refresh();
    expect(Date.now() - t0).toBeLessThan(1_000);
    // all started before any finished: in parallel
    expect(started.sort()).toEqual(['claude', 'codex', 'cursor', 'gemini', 'kimi']);
    expect(grok).not.toHaveBeenCalled();
    expect(p.snapshot().agents).toEqual({ claude: 'ready', gemini: 'ready', codex: 'missing', kimi: 'unknown', cursor: 'unknown', grok: 'off' });
    expect(p.usable('codex')).toBe(false);
    expect(p.usable('cursor')).toBe(true);
    expect(p.usable('kimi')).toBe(true);
    expect(changed).toHaveBeenCalledTimes(1);
    // Same answer again: nothing is re-sent.
    await p.refresh();
    expect(changed).toHaveBeenCalledTimes(1);
    // A Settings check that finds Codex installed now.
    p.record('codex', true);
    expect(p.usable('codex')).toBe(true);
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('a slow look keeps the last known answer', async () => {
    let first = true;
    const p = new AgentPresence({ capMs: 30, probes: { codex: () => (first ? Promise.resolve(false) : never()) } });
    await p.refresh();
    first = false;
    await p.refresh();
    expect(p.state('codex')).toBe('missing');
  });

  it('profile.list marks the accounts of an agent that cannot run; every account stays listed', () => {
    const env = makeTestEnv();
    try {
      const gone = new Set(['codex', 'grok', 'cursor', 'kimi', 'opencode', 'dsh', 'antigravity']);
      const profiles = new ProfileService(env.deps, unlockedSecrets(env.deps), { agentUsable: (a) => !gone.has(a) });
      const list = profiles.listPublic();
      const mark = (id: string) => list.find((p) => p.id === id)?.available;
      expect(mark('personal')).toBeUndefined();
      expect(mark('gemini')).toBeUndefined();
      for (const id of ['codex', 'grok', 'cursor', 'kimi', 'opencode', 'dsh']) expect(mark(id), id).toBe(false);
      expect(list.find((p) => String(p.kind).startsWith('antigravity'))?.available).toBe(false);
    } finally { env.cleanup(); }
  });
});
