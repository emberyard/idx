import type { UUID } from 'node:crypto';
import type { SDKSessionInfo } from '@anthropic-ai/claude-agent-sdk';
import type { CommandInfo, DriverMessage, DriverPermission, HandoffInfo, InitInfo, StatusEvent } from '@idx/protocol/driver';
import { ClaudeDriver, type ClaudeDriverConfig } from '../src/driver.js';
import type { SessionStoreFns } from '../src/transport.js';
import type { FakeTransport } from './fake-transport.js';

export const idN = (n: number): UUID => `00000000-0000-4000-a000-${String(n).padStart(12, '0')}` as UUID;

export function fakeSessions(known: SDKSessionInfo[] = []): SessionStoreFns {
  return {
    listSessions: async () => known,
    getSessionInfo: async (id: string) => known.find((s) => s.sessionId === id),
    getSessionMessages: async () => [],
  };
}

export function makeDriver(t: FakeTransport, over: Partial<ClaudeDriverConfig> = {}) {
  let n = 0;
  const driver = new ClaudeDriver({
    sessionId: 'idx-s1', claudeExecutable: '/opt/claude-test', baseEnv: { PATH: '/usr/bin' },
    terminalOnlyCommands: ['login', 'memory'], pauseGraceMs: 50, query: t.query, sessions: fakeSessions(),
    newId: () => idN(++n), now: () => 1000, readFile: async () => Buffer.from('img'), ...over,
  });
  const seen = {
    messages: [] as DriverMessage[], statuses: [] as StatusEvent[], permissions: [] as DriverPermission[],
    resolved: [] as Array<{ id: string; resolvedAs: string }>, providerIds: [] as string[], inits: [] as InitInfo[],
    deltas: [] as string[], checkpoints: [] as Array<{ messageId: string; checkpointId: string }>,
    commands: [] as CommandInfo[][], suggestions: [] as string[][], paused: [] as HandoffInfo[], failures: [] as string[],
  };
  driver.events.on('message', (m) => seen.messages.push(m));
  driver.events.on('status', (s) => seen.statuses.push(s));
  driver.events.on('permission', (p) => seen.permissions.push(p));
  driver.events.on('permissionResolved', (r) => seen.resolved.push(r));
  driver.events.on('providerSession', (p) => seen.providerIds.push(p.providerSessionId));
  driver.events.on('init', (i) => seen.inits.push(i));
  driver.events.on('delta', (d) => seen.deltas.push(d.text));
  driver.events.on('checkpoint', (c) => seen.checkpoints.push(c));
  driver.events.on('commands', (c) => seen.commands.push(c));
  driver.events.on('suggestions', (s) => seen.suggestions.push(s));
  driver.events.on('paused', (p) => seen.paused.push(p));
  driver.events.on('failure', (f) => seen.failures.push(f.message));
  return { driver, seen };
}

export const startOpts = { cwd: '/tmp/proj', mode: 'ask' as const, profileEnv: {} };
