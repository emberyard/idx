import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakePty } from '@idx/salvage-pty/testing';
import { TerminalStore } from '@idx/salvage-pty';
import { TerminalService, type TerminalServiceDeps } from '../../src/terminal/terminal-service.js';

// IDX-1635 journey: a Claude terminal chat on the chat's OWN account, against shells that behave like real login shells (silent for a while,
// banner in pieces, no bracketed-paste signal, dying at once). IDX-1665, 1667 and 1669 each passed because the fake shell was ready at once and
// the account was the default one. Invariants, for every shell and every way a tab can be launched:
//   1. the Claude line is typed once per launch, only into a shell that has already printed something (given time to), and is short enough for a tty;
//   2. the shell that gets the line runs with the chat account's env, not the default one.
const params = { terminalId: 't1', projectId: 'p1', cwd: '/proj', cols: 140, rows: 45 };
const handoff = { ...params, launch: { type: 'claude-handoff' as const, sessionId: 's1', remoteControl: false } };
const ACCT = '/accounts/second';
const ACCT2 = '/accounts/third';
const profileEnv = async (id: string | undefined): Promise<Record<string, string>> => (id === 'acct' ? { CLAUDE_CONFIG_DIR: ACCT } : id === 'acct2' ? { CLAUDE_CONFIG_DIR: ACCT2 } : {});
let profile = 'acct';
const tmp: string[] = [];
afterAll(() => { for (const d of tmp) rmSync(d, { recursive: true, force: true }); });

function make(over: Partial<TerminalServiceDeps> = {}): TerminalService {
  return new TerminalService({
    spawn: FakePty.spawn, emit: () => {}, profileEnv,
    pauseChatForHandoff: async () => ({ providerSessionId: 'prov-1', cwd: '/proj', profileId: profile, fresh: true }),
    home: '/home/me', shell: '/bin/zsh', baseEnv: { PATH: '/bin' }, exists: () => true, now: () => 1_000,
    timings: { launchDelayMs: 5, launchSettleMs: 20, launchReadyMaxMs: 400, launchPollMs: 1, flushMs: 1, quickDeathMs: 50 },
    ...over,
  });
}
const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));
const writes = (): { pty: number; text: string }[] => FakePty.spawned.flatMap((p, i) => p.written.map((text) => ({ pty: i, text })));
type Pty = (typeof FakePty.spawned)[number];

const shells: { name: string; speak: (say: (d: string) => void) => Promise<void> }[] = [
  { name: 'a shell slow to start (silent 60 ms, banner in pieces, then bracketed paste)', speak: async (say) => { await tick(60); say('Last lo'); await tick(10); say('gin: today\r\n'); await tick(10); say('\x1b[?2004h% '); } },
  { name: 'a shell with no bracketed-paste signal (banner, then quiet)', speak: async (say) => { await tick(40); say('Welcome\r\n$ '); } },
];
const paths: { name: string; run: () => Promise<void>; launches: number; dirs: string[] }[] = [
  { name: 'new terminal chat', run: async () => { await make().open(handoff); }, launches: 1, dirs: [ACCT] },
  {
    name: 'Start this chat over after the chat moved to another account',
    run: async () => { const svc = make(); await svc.open(handoff); await tick(450); profile = 'acct2'; await svc.rerun('t1', true); },
    launches: 2, dirs: [ACCT, ACCT2],
  },
  {
    name: 'restore after a relaunch, then Resume (the tab was a plain shell before the chat was known)',
    run: async () => {
      const dir = mkdtempSync(join(tmpdir(), 'idx-1635-')); tmp.push(dir);
      const store = new TerminalStore(join(dir, 'terminals'), { maxChars: 100_000, maxAgeMs: 1e12, maxEntries: 50 });
      const first = make({ store });
      await first.open(handoff, { persist: true });
      await tick(30); first.shutdown(); FakePty.reset();
      const second = make({ store, pauseChatForHandoff: async () => ({ providerSessionId: 'prov-1', cwd: '/proj', profileId: 'acct' }) });
      await second.open(handoff, { persist: true });
      await second.rerun('t1');
    },
    launches: 1, dirs: [ACCT],
  },
];

beforeEach(() => { FakePty.reset(); profile = 'acct'; });

describe('IDX-1635 journey: Claude terminal launch', () => {
  for (const shell of shells) for (const path of paths) {
    it(`${path.name}, on ${shell.name}: typed once per launch, after the shell spoke, on the chat's account`, async () => {
      const opening = path.run();
      const speakers: Promise<void>[] = [];
      const seen = new Set<Pty>();
      let spoke = 0; let spokeAtFirstWrite = -1;
      const until = Date.now() + 2500;
      for (;;) {
        if (spokeAtFirstWrite < 0 && writes().length > 0) spokeAtFirstWrite = spoke;
        if (Date.now() >= until || (writes().length >= path.launches && speakers.length >= path.launches)) break;
        for (const p of FakePty.spawned) if (!seen.has(p)) { seen.add(p); speakers.push(shell.speak((d) => { spoke++; p.emitData(d); })); }
        await tick(1);
      }
      await opening; await Promise.all(speakers); await tick(80);
      const w = writes();
      expect(w, 'one line per launch').toHaveLength(path.launches);
      expect(spokeAtFirstWrite, 'the line was typed into a shell that had printed nothing yet').toBeGreaterThan(0);
      for (const [i, x] of w.entries()) {
        expect(x.text.length, 'a tty takes about 1 KB of typed input').toBeLessThan(400);
        expect(x.text).toContain('claude');
        expect(FakePty.spawned[x.pty]!.req.env.CLAUDE_CONFIG_DIR, 'the shell that got the line runs on the chat account').toBe(path.dirs[i]);
      }
    });
  }

  it('a shell that dies at once, twice, never gets the line more than once in total', async () => {
    const svc = make();
    await svc.open(handoff);
    await vi.waitFor(() => expect(writes()).toHaveLength(1));
    FakePty.spawned[0]!.emitExit(1);
    await tick(10);
    FakePty.spawned.at(-1)!.emitExit(1);
    await tick(150);
    expect(writes()).toHaveLength(1);
  });
});
