import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { methods } from '@idx/protocol/schemas';
import { RpcErrorCode } from '@idx/protocol/rpc';
import type { RpcServer } from '@idx/protocol/rpc/server';
import { registerCoreHandlers } from '../src/router.js';
import { SettingsService } from '../src/settings/settings-service.js';
import { WindowService } from '../src/windows/window-service.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

type AnyHandler = (params: unknown, client: { clientId: number }) => unknown;

function wire() {
  env = makeSessionEnv();
  const handlers = new Map<string, AnyHandler>();
  const server = { handle: (m: string, h: AnyHandler) => { handlers.set(m, h); } } as unknown as Pick<RpcServer, 'handle'>;
  registerCoreHandlers(server, { ...env, windows: new WindowService(env.deps), settings: new SettingsService(env.deps) }, { version: '0.0.0-test', now: env.deps.now });
  const call = async (m: string, p: unknown) => handlers.get(m)!(methods[m as keyof typeof methods].params.parse(p), { clientId: 1 });
  return { handlers, call };
}

describe('registerCoreHandlers', () => {
  it('registers every method except terminal.* and files.*', () => {
    const { handlers } = wire();
    const expected = Object.keys(methods).filter((m) => !m.startsWith('terminal.') && !m.startsWith('files.')).sort();
    expect([...handlers.keys()].sort()).toEqual(expected);
  });

  it('serves the subsystem D additions: empty catalogues without a live session, NotFound for a turn without snapshots', async () => {
    const { call } = wire();
    expect(await call('session.commands', { projectId: 'p1' })).toEqual([]);
    expect(await call('session.models', { profileId: 'personal' })).toEqual([]);
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await expect(call('session.diff', { sessionId: s.id, messageId: 'turn:none' })).rejects.toMatchObject({ code: RpcErrorCode.NotFound });
  });

  it('answers ping and version', async () => {
    const { call } = wire();
    expect(await call('host.ping', {})).toEqual({ pong: true, ts: 1000 });
    expect(await call('host.version', {})).toEqual({ version: '0.0.0-test', protocol: 1 });
  });

  it('stops live sessions before promoting a sandbox', async () => {
    const { call } = wire();
    const sandbox = await env.projects.createSandbox({ name: 'promo' });
    const s = await env.sessions.create({ projectId: sandbox.id, kind: 'claude' });
    const dest = join(env.root, 'Code');
    mkdirSync(dest);
    const promoted = await call('project.promote', { id: sandbox.id, destDir: dest });
    expect(promoted).toMatchObject({ kind: 'repo', path: join(dest, 'promo') });
    expect(env.sessions.isLive(s.id)).toBe(false);
    expect(env.lastDriver().calls.at(-1)?.method).toBe('stop');
  });
});

describe('IDX-9 routes', () => {
  it('quick-starts a chat, renames projects and round-trips settings', async () => {
    const { call } = wire();
    const r = methods['session.quickStart'].result.parse(await call('session.quickStart', {}));
    expect(r.session.projectId).toBe(r.project.id);
    expect(await call('project.rename', { id: r.project.id, name: 'Notes' })).toMatchObject({ name: 'Notes' });
    expect(await call('settings.get', {})).toEqual({ sandboxCleanupDays: 14 });
    expect(await call('settings.set', { sandboxCleanupDays: 3 })).toEqual({ sandboxCleanupDays: 3 });
    expect(await call('settings.get', {})).toEqual({ sandboxCleanupDays: 3 });
  });
});
