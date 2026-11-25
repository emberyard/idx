import { afterEach, describe, expect, it, vi } from 'vitest';
import { CursorAcpDriver } from '@idx/adapter-cursor';
import { GeminiAcpDriver } from '@idx/adapter-gemini';
import { GrokDriver } from '@idx/adapter-grok';
import { createKimiDriver } from '@idx/adapter-kimi';
import { createOpenCodeDriver } from '@idx/adapter-opencode';
import { createDshDriver } from '@idx/adapter-dsh';
import { createGeminiDriverFactory } from '../src/terminal/gemini-driver-factory.js';
import type { TerminalService } from '../src/terminal/terminal-service.js';
import { ShipStore } from '../src/git/ship-store.js';
import type { ShipHoldCheck } from '@idx/protocol/driver';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

/**
 * IDX-1411: a driver that keeps its own "Always allow" memory (the ACP drivers) is handed the chat's ship hold when the session service
 * makes it, so a held `git push` / `gh pr` write always reaches the host as a card. The check reads the stored hold flag on every call.
 */
describe('ship hold handed to a driver', () => {
  let env: SessionEnv | undefined;
  afterEach(() => { env?.cleanup(); env = undefined; });

  it('is the chat\'s own hold: held pushes read it live, other commands and an off hold never match', async () => {
    let check: ShipHoldCheck | undefined;
    const store: { current: ShipStore | null } = { current: null };
    env = makeSessionEnv({
      ship: { get: (id) => store.current?.get(id), remove: (id) => store.current?.remove(id) },
      configure: (d) => { (d as unknown as { setShipHold: (c: ShipHoldCheck) => void }).setShipHold = (c) => { check = c; }; },
    });
    store.current = new ShipStore(env.deps.db);
    const project = env.projects.create({ path: env.root });
    const s = await env.sessions.create({ projectId: project.id, kind: 'claude' });
    expect(check).toBeDefined();
    const push = { command: 'git push origin HEAD' };
    expect(check!('Bash', push)).toBeNull(); // hold off
    store.current.set(s.id, { shipHold: true });
    expect(check!('Bash', push)).not.toBeNull(); // hold on, read live
    expect(check!('Bash', { command: 'gh pr merge 12' })).not.toBeNull();
    expect(check!('Bash', { command: 'git status' })).toBeNull();
    store.current.set(s.id, { shipHold: false });
    expect(check!('Bash', push)).toBeNull();
  });
});

/**
 * IDX-1411: every REAL driver that keeps its own Always memory receives the check. The session service calls `setShipHold` on whatever its
 * factory made, so these build the drivers exactly as `start-host.ts` and `gemini-driver-factory.ts` do and watch where the check lands.
 */
describe('ship hold reaches every real driver kind', () => {
  const check: ShipHoldCheck = () => null;
  afterEach(() => { vi.restoreAllMocks(); });

  it('cursor and grok, made through the session service, get the check', async () => {
    const cursorSpy = vi.spyOn(CursorAcpDriver.prototype, 'setShipHold');
    const grokSpy = vi.spyOn(GrokDriver.prototype, 'setShipHold');
    const env = makeSessionEnv({
      cursor: (sid) => new CursorAcpDriver(sid, { cursorPath: () => Promise.reject(new Error('never started')) } as never),
      grokDriver: (sid) => new GrokDriver(sid, { grokPath: () => Promise.reject(new Error('never started')) } as never),
    });
    try {
      const project = env.projects.create({ path: env.root });
      for (const kind of ['cursor', 'grok'] as const) await env.sessions.create({ projectId: project.id, kind }).catch(() => undefined);
      expect(cursorSpy).toHaveBeenCalledTimes(1);
      expect(grokSpy).toHaveBeenCalledTimes(1);
      expect(typeof cursorSpy.mock.calls[0]![0]).toBe('function');
      expect(typeof grokSpy.mock.calls[0]![0]).toBe('function');
    } finally { env.cleanup(); }
  });

  it('the kimi, opencode, dsh and added-ACP harness drivers take the check', () => {
    const deps = { baseEnv: {}, clientVersion: 'test', cliVersion: () => undefined };
    const made = [
      createKimiDriver('s1', { ...deps, kimiPath: () => '/none' }),
      createOpenCodeDriver('s2', { ...deps, opencodePath: () => '/none' }),
      createDshDriver('s3', { ...deps, binaryPath: () => '/none' }),
    ];
    for (const d of made) expect(typeof d.setShipHold).toBe('function');
    const spy = vi.spyOn(Object.getPrototypeOf(made[0]!) as { setShipHold(c: ShipHoldCheck): void }, 'setShipHold');
    for (const d of made) d.setShipHold(check);
    expect(spy).toHaveBeenCalledTimes(made.length);
  });

  it('gemini: the REAL factory\'s session keeps the check and hands it to the Gemini ACP driver and to the agy harness it makes later', async () => {
    const acpSpy = vi.spyOn(GeminiAcpDriver.prototype, 'setShipHold');
    const agySpy = vi.spyOn(Object.getPrototypeOf(createKimiDriver('p', { baseEnv: {}, kimiPath: () => '/none' })) as { setShipHold(c: ShipHoldCheck): void }, 'setShipHold');
    const terminals = { openHandle: () => Promise.reject(new Error('no terminal')) } as unknown as TerminalService;
    let transport: 'acp' | 'agy-stream' = 'acp';
    const factory = createGeminiDriverFactory(terminals, {}, {
      path: () => Promise.reject(new Error('no gemini')),
      agyPath: () => Promise.reject(new Error('no agy')),
      choose: async () => transport,
    });
    const session = factory('g1') as unknown as { setShipHold(c: ShipHoldCheck): void; start(o: unknown): Promise<void>; stop(): Promise<void> };
    session.setShipHold(check); // the session service calls this right after the factory, before any inner driver exists
    expect(acpSpy).not.toHaveBeenCalled();
    await session.start({ cwd: '/tmp', mode: 'ask', profileEnv: {} }).catch(() => undefined); // no real CLI: the start fails after #pick made the driver
    expect(acpSpy).toHaveBeenCalledWith(check);
    await session.stop().catch(() => undefined);
    transport = 'agy-stream';
    await session.start({ cwd: '/tmp', mode: 'ask', profileEnv: {} }).catch(() => undefined);
    expect(agySpy).toHaveBeenCalledWith(check);
    await session.stop().catch(() => undefined);
  });
});
