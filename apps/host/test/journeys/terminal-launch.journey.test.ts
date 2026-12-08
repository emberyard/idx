import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakePty } from '@idx/salvage-pty/testing';
import { TerminalService, type TerminalServiceDeps } from '../../src/terminal/terminal-service.js';

// IDX-1635 journey: a Claude terminal chat on the chat's OWN account, against shells that behave like real login shells (silent for a while,
// banner in pieces, no bracketed-paste signal, dying at once). IDX-1665, 1667 and 1669 each passed because the fake shell was ready at once and
// the account was the default one. Invariants, for every shell and every way a tab can be launched:
//   1. the Claude line is typed once per launch, never into a shell that has not spoken yet (when it is given time to), never longer than a tty buffer takes;
//   2. every shell that gets the line runs with the chat account's env, not the default one.
const params = { terminalId: 't1', projectId: 'p1', cwd: '/proj', cols: 140, rows: 45 };
const handoff = { ...params, launch: { type: 'claude-handoff' as const, sessionId: 's1', remoteControl: false } };
const ACCT = '/accounts/second';
const profileEnv = async (id: string | undefined): Promise<Record<string, string>> => (id === 'acct' ? { CLAUDE_CONFIG_DIR: ACCT } : {});

function make(over: Partial<TerminalServiceDeps> = {}): TerminalService {
  return new TerminalService({
    spawn: FakePty.spawn, emit: () => {}, profileEnv,
    pauseChatForHandoff: async () => ({ providerSessionId: 'prov-1', cwd: '/proj', profileId: 'acct' }),
    home: '/home/me', shell: '/bin/zsh', baseEnv: { PATH: '/bin' }, exists: () => true, now: () => 1_000,
    timings: { launchDelayMs: 5, launchSettleMs: 20, launchReadyMaxMs: 400, launchPollMs: 1, flushMs: 1, quickDeathMs: 50 },
    ...over,
  });
}
const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));
const writes = (): { pty: number; text: string }[] => FakePty.spawned.flatMap((p, i) => p.written.map((text) => ({ pty: i, text })));

type Shell = { name: string; speak: (pty: (typeof FakePty.spawned)[number]) => Promise<void> };
const shells: Shell[] = [
  { name: 'ready at once (bracketed paste)', speak: async (p) => { p.emitData('\x1b[?2004h% '); } },
  { name: 'slow login shell: silent 60 ms, banner in pieces, then bracketed paste', speak: async (p) => { await tick(60); p.emitData('Last lo'); await tick(10); p.emitData('gin: today\r\n'); await tick(10); p.emitData('\x1b[?2004h% '); } },
  { name: 'no bracketed-paste signal: banner, then quiet', speak: async (p) => { await tick(30); p.emitData('Welcome\r\n$ '); } },
];
const paths: { name: string; run: (svc: TerminalService) => Promise<void>; launches: number }[] = [
  { name: 'new terminal chat', run: async (svc) => { await svc.open(handoff); }, launches: 1 },
  { name: 'Start this chat over', run: async (svc) => { await svc.open(handoff); await tick(450); await svc.rerun('t1', true); }, launches: 2 },
];

beforeEach(() => { FakePty.reset(); });

describe('IDX-1635 journey: Claude terminal launch', () => {
  for (const shell of shells) for (const path of paths) {
    it(`${path.name} on ${shell.name}: typed once per launch, after the shell spoke, on the chat's account`, async () => {
      const svc = make();
      const opening = path.run(svc);
      const speakers: Promise<void>[] = [];
      const seen = new Set<unknown>();
      const until = Date.now() + 1500;
      while (Date.now() < until && (writes().length < path.launches || speakers.length < path.launches)) {
        for (const p of FakePty.spawned) if (!seen.has(p)) { seen.add(p); speakers.push(shell.speak(p)); }
        await tick(5);
      }
      await opening; await Promise.all(speakers); await tick(80);
      const w = writes();
      expect(w, 'one line per launch').toHaveLength(path.launches);
      for (const x of w) {
        expect(x.text.length, 'a tty takes about 1 KB of typed input').toBeLessThan(400);
        expect(x.text).toContain('claude');
        expect(FakePty.spawned[x.pty]!.req.env.CLAUDE_CONFIG_DIR, 'the shell that got the line runs on the chat account').toBe(ACCT);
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
