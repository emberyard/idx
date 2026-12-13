import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { render } from '@testing-library/react';
import { createRequire } from 'node:module';
import { createRpcClient, type WebSocketLike } from '@idx/protocol/rpc';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { startHost, type RunningHost } from '../../host/src/index.js';
import { FakeDriver } from '../../host/src/testing.js';
import type { ModelInfo, Profile, Session } from '../src/host/rpc';
import { createHostClient, type ReconnectingHostClient } from '../src/host/client';
import { hydrate } from '../src/store/hydrate';
import { IdxProvider } from '../src/store/context';
import { createActions } from '../src/store/actions';
import { createIdxStore, type IdxStore } from '../src/store/store';
import { startAccountMetaFeed, useAccountMeta } from '../src/accounts/meta';

// IDX-1635 step 2: the renderer journey harness. The REAL host (startHost: database, session service, limit service, account service, RPC
// server on a loopback socket) with a FakeDriver as the only fake, the REAL renderer client over a real WebSocket, the REAL `hydrate` and
// the real components. Nothing in the store is written by hand: sessions, messages, profiles, usage and the model list all arrive over RPC.

// `ws` is the protocol package's own dependency (the renderer does not list it): load it from there, as the host does.
const NodeSocket = (createRequire(join(process.cwd(), '../../packages/protocol/package.json'))('ws') as { WebSocket: new (url: string) => unknown }).WebSocket;

export const MODELS: ModelInfo[] = [
  { value: 'opus', displayName: 'Opus 5.5', description: '', resolvedModel: 'claude-opus-5-5' } as ModelInfo,
  { value: 'fable', displayName: 'Fable 5.2', description: '', resolvedModel: 'claude-fable-5-2' } as ModelInfo,
];

export interface Journey {
  host: RunningHost;
  client: ReconnectingHostClient;
  store: IdxStore;
  projectId: string;
  /** Every FakeDriver the host made, newest last (a chat's CLI). */
  drivers: FakeDriver[];
  user: ReturnType<typeof userEvent.setup>;
  profiles: Profile[];
  /** A chat made over RPC and put in front of the window. */
  newChat(opts?: { profileId?: string; model?: string }): Promise<Session>;
  /** Enter in the message box: the renderer's own send path, for the chat in front. */
  send(text: string): Promise<unknown>;
  /** A second Claude account, made before the window opens (the host's own profile service; no CLI is asked, so no probe runs). */
  addAccount(label: string): Promise<Profile>;
  /** The rate-limit report a chat's CLI prints, through that chat's own driver and the host's own account signals. */
  report(driverIndex: number, info: Record<string, unknown>): void;
  /** The host's own copy of a chat (what the next send would use). */
  hostChat(id: string): Promise<Session>;
  /** Mount a real component inside the real provider. */
  mount(ui: ReactElement): ReturnType<typeof render>;
  close(): Promise<void>;
}

export async function bootJourney(): Promise<Journey> {
  const dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-journey-')));
  const projectDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-journey-proj-')));
  const drivers: FakeDriver[] = [];
  const host = await startHost({
    dataDir, eagerResume: 0, log: () => undefined,
    drivers: { claude: (sessionId) => { const d = new FakeDriver(sessionId, { autoReply: true }); d.models = MODELS.map((m) => ({ value: m.value, displayName: m.displayName, description: '' })) as never; drivers.push(d); return d; } },
  });
  // jsdom's global WebSocket is a different Event world from node's; the node `ws` client is what the e2e tests use too. Same wire, same createRpcClient.
  const client = createHostClient({ port: host.port, token: host.token }, { socket: (url) => new NodeSocket(url) as WebSocketLike, rpc: (sock) => createRpcClient(sock) as never });
  await waitOpen(client);
  const project = await client.call('project.create', { path: projectDir });
  const store = createIdxStore('w1');
  const stopFeed = startAccountMetaFeed(client);
  let profiles = await client.call('profile.list', {});
  const user = userEvent.setup();
  const chats: Record<string, string> = {};
  let off: (() => void) | undefined;
  let booted = false;

  const registerWindow = async (): Promise<void> => {
    await (client as unknown as { call(m: string, p: unknown): Promise<unknown> }).call('window.register', { id: 'w1', bounds: { x: 0, y: 0, width: 1200, height: 800 }, projectIds: [project.id], activeProjectId: project.id, layout: { activeSessionByProject: { ...chats } } });
  };
  const journey: Journey = {
    host, client, store, projectId: project.id, drivers, user, profiles,
    async newChat(opts = {}) {
      const s = await client.call('session.create', { projectId: project.id, kind: 'claude', permissionMode: 'ask', profileId: opts.profileId ?? profiles.find((x) => x.provider === 'claude')!.id, ...(opts.model ? { model: opts.model } : {}) });
      chats[project.id] = s.id;
      await registerWindow();
      if (off) off();
      off = await hydrate(client, store); // the app's own boot: what a window does when it opens onto this chat
      booted = true;
      journey.profiles = profiles = await client.call('profile.list', {});
      return s;
    },
    async addAccount(label) {
      const p = await host.context.profiles.create('claude-subscription', label);
      journey.profiles = profiles = await client.call('profile.list', {});
      return profiles.find((x) => x.id === p.id)!;
    },
    report: (i, info) => { drivers[i]!.events.emit('usage', info); },
    send: (text) => createActions(client, store).send({ text, attachments: [], mode: 'send' }),
    hostChat: async (id) => (await client.call('session.list', { projectId: project.id })).find((x) => x.id === id)!,
    mount: (ui) => render(<IdxProvider store={store} client={client}>{ui}</IdxProvider>),
    async close() {
      off?.(); stopFeed(); client.close();
      await host.close();
      rmSync(dataDir, { recursive: true, force: true }); rmSync(projectDir, { recursive: true, force: true });
      useAccountMeta.setState({ usage: {}, details: {}, loaded: false });
      void booted;
    },
  };
  return journey;
}

function waitOpen(client: ReconnectingHostClient): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('the journey host did not accept the socket')), 5000);
    const off = client.onStatus((s) => { if (s === 'open') { clearTimeout(t); off(); resolve(); } });
  });
}

/** Wait for a condition on the page or the store; one clear failure, never a hang. */
export async function until<T>(what: string, fn: () => T | undefined | null | false, ms = 4000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`journey timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 15));
  }
}
