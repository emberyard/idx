/**
 * ticket 1876: seeded random runs of the real store against a fake host with its own truth. The wire is one ordered queue of events and
 * answers (like the socket): the host computes an answer when it takes the call, and it arrives after every event sent before it. Chats open,
 * things happen, the socket drops (also during a catch-up, also twice in a row), the engine restarts with changes made meanwhile. Once quiet,
 * everything the window holds must equal the host, and the typed text and the reader's place must be untouched.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HISTORY } from '#config';
import type { HostClient, Message, Permission, Session } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeAttention, makeMessage, makePermission, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { createActions } from './actions';
import { flushSessionEvents } from './eventQueue';
import * as hydration from './hydrate';
import { draftMemory, scrollMemory } from './restoreMemory';
import { createIdxStore, type IdxStore } from './store';

const CHATS = ['s1', 's2', 's3', 's4', 's5', 's6'];
const P = 'p1';

function rng(seed: number): (n: number) => number {
  let a = seed >>> 0;
  return (n) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) % n);
  };
}

interface Truth {
  sessions: Map<string, Session>;
  messages: Map<string, Message[]>;
  /** Rows still being written: in a page, not stored, so a restart loses them. */
  partial: Set<string>;
  permissions: Map<string, Permission[]>;
  attention: ReturnType<typeof makeAttention>[];
  live: Set<string>;
}

function world(seed: number) {
  const roll = rng(seed);
  let ts = 1000;
  let n = 0;
  const msg = (sessionId: string, text: string): Message => makeMessage({ id: `m${++n}`, sessionId, role: 'assistant', parts: [textPart(text)], ts: ++ts });
  const truth: Truth = { sessions: new Map(), messages: new Map(), partial: new Set(), permissions: new Map(), attention: [], live: new Set() };
  for (const id of CHATS) {
    truth.sessions.set(id, makeSession({ id, projectId: P, title: id }));
    truth.messages.set(id, Array.from({ length: id === 's2' ? HISTORY.pageSize + 20 : 3 }, (_, i) => msg(id, `${id} ${i}`)));
    truth.permissions.set(id, []);
  }

  const inner = createFakeHost({
    'project.list': () => [makeProject({ id: P, kind: 'repo' })],
    'window.list': () => [{ id: 'w1', bounds: { x: 0, y: 0, width: 1, height: 1 }, projectIds: [P], activeProjectId: P, layout: {} } as never],
    'profile.list': () => [makeProfile()],
    'session.list': () => [...truth.sessions.values()].filter((s) => !s.archived),
    'session.liveIds': () => [...truth.live],
    'attention.list': () => truth.attention,
    'chatAgents.list': () => [],
    'session.messages': (p) => {
      const all = truth.messages.get(p.sessionId) ?? [];
      const older = p.beforeTs === undefined ? all : all.filter((m) => m.ts < p.beforeTs!);
      return { messages: older.slice(-(p.limit ?? HISTORY.pageSize)), pendingPermissions: truth.permissions.get(p.sessionId) ?? [] };
    },
  });

  // The socket.
  let up = true;
  let auto = true;
  let flaky = 0;
  let wire: Array<() => void> = [];
  let waiting = new Set<(e: unknown) => void>();
  const closed = () => Object.assign(new Error('Connection closed'), { code: -32000 });
  const deliver = (count: number) => { while (count-- > 0 && wire.length > 0) wire.shift()!(); };
  const client: HostClient = {
    ...inner,
    call: ((method: never, params: never) => {
      if (!up) return Promise.reject(closed());
      const fails = flaky > 0 && roll(100) < flaky;
      // Computed now (when the host takes the call), delivered in its turn.
      const answer = fails ? Promise.reject(new Error('busy')) : inner.call(method, params).then((v) => structuredClone(v));
      answer.catch(() => undefined);
      return new Promise((resolve, reject) => {
        waiting.add(reject);
        const send = () => { waiting.delete(reject); answer.then(resolve, reject); };
        if (auto) send(); else wire.push(send);
      });
    }) as HostClient['call'],
  };
  const emit = (event: never, payload: unknown) => {
    if (!up) return;
    const copy = structuredClone(payload) as never;
    wire.push(() => inner.emit(event, copy));
  };
  const session = (id: string, event: Record<string, unknown>) => emit('session.event' as never, { sessionId: id, ...event });
  const patch = (id: string, p: Partial<Session>) => {
    const next = { ...truth.sessions.get(id)!, ...p, lastEventAt: ++ts };
    truth.sessions.set(id, next);
    session(id, { type: 'session', session: next });
  };

  /** One thing happens in the host. */
  const happen = () => {
    const id = CHATS[roll(CHATS.length)]!;
    const rows = truth.messages.get(id)!;
    switch (roll(12)) {
      case 0: case 1: { const m = msg(id, `new ${n}`); rows.push(m); session(id, { type: 'message', message: m }); break; }
      case 2: { // a reply being written
        let m = rows.at(-1);
        if (!m || !truth.partial.has(m.id)) { m = msg(id, ''); rows.push(m); truth.partial.add(m.id); session(id, { type: 'message', message: m }); }
        const text = ` w${roll(1000)}`;
        rows[rows.length - 1] = { ...m, parts: [textPart((m.parts[0] as { text: string }).text + text)] };
        session(id, { type: 'delta', messageId: m.id, kind: 'text', text });
        break;
      }
      case 3: { const m = rows.at(-1); if (m) { truth.partial.delete(m.id); session(id, { type: 'message', message: m }); } break; }
      case 4: { const m = rows.pop(); if (m) { truth.partial.delete(m.id); session(id, { type: 'message_removed', messageId: m.id }); } break; }
      case 5: {
        const perm = makePermission({ id: `q${++n}`, sessionId: id });
        truth.permissions.get(id)!.push(perm);
        session(id, { type: 'permission', permission: perm });
        truth.attention = [...truth.attention.filter((a) => a.sessionId !== id), makeAttention({ sessionId: id })];
        emit('attention.changed' as never, { items: truth.attention });
        break;
      }
      case 6: {
        const perm = truth.permissions.get(id)!.shift();
        if (perm) session(id, { type: 'permission', permission: { ...perm, resolvedAs: 'allow' } });
        truth.attention = truth.attention.filter((a) => a.sessionId !== id);
        emit('attention.changed' as never, { items: truth.attention });
        break;
      }
      case 7: { const status = roll(2) ? 'working' : 'idle'; truth.sessions.set(id, { ...truth.sessions.get(id)!, status }); session(id, { type: 'status', status }); break; }
      case 8: patch(id, { title: `renamed ${++n}` }); break;
      case 9: if (roll(4) === 0) patch(id, { archived: id !== 's1' && !truth.sessions.get(id)!.archived }); break;
      case 10: { const on = roll(2) === 0; if (on) truth.live.add(id); else truth.live.delete(id); session(id, { type: 'live', live: on }); break; }
      default: if (roll(6) === 0) for (let i = 0; i < HISTORY.pageSize + 15; i++) { const m = msg(id, `burst ${i}`); rows.push(m); session(id, { type: 'message', message: m }); }
    }
  };

  return {
    roll, truth, client, happen, deliver,
    get up() { return up; },
    set auto(v: boolean) { auto = v; },
    set flaky(v: number) { flaky = v; },
    drop() {
      if (!up) return;
      up = false;
      wire = [];
      const rejects = waiting;
      waiting = new Set();
      rejects.forEach((r) => r(closed()));
      inner.setStatus('closed');
    },
    restart() {
      this.drop();
      // A new engine: what was being written is gone, no CLI runs, working chats are stopped.
      for (const [id, rows] of truth.messages) truth.messages.set(id, rows.filter((m) => !truth.partial.has(m.id)));
      truth.partial.clear();
      truth.live.clear();
      for (const [id, s] of truth.sessions) if (s.status === 'working') truth.sessions.set(id, { ...s, status: 'error' });
    },
    reconnect() {
      if (up) return;
      up = true;
      inner.setStatus('open');
      // What App did before ticket 1876, when this file is run against the old store (to show what it missed).
      const legacy = (hydration as unknown as { refresh?: (c: HostClient, s: IdxStore) => Promise<void> }).refresh;
      if (legacy) void legacy(client, this.store!);
    },
    store: null as IdxStore | null,
    wireLength: () => wire.length,
  };
}

const text = (m: Message) => `${m.id}:${m.parts.map((p) => ('text' in p ? p.text : p.type)).join('|')}`;

/** Every host-backed part against the host's truth. */
function differences(store: IdxStore, truth: Truth): string[] {
  const s = store.getState();
  const out: string[] = [];
  const check = (what: string, got: unknown, want: unknown) => { if (JSON.stringify(got) !== JSON.stringify(want)) out.push(`${what}: ${JSON.stringify(got)?.slice(-220)} != ${JSON.stringify(want)?.slice(-220)}`); };
  for (const id of CHATS) {
    const t = truth.sessions.get(id)!;
    const mine = s.sessions[id];
    if (t.archived) check(`${id} archived`, mine?.archived ?? true, true);
    else check(`${id} row`, mine && [mine.title, mine.status, mine.archived === true], [t.title, t.status, false]);
    check(`${id} live`, s.live[id] === true, truth.live.has(id));
    const rows = s.messages[id] ?? [];
    if (s.messagesLoad[id]) {
      check(`${id} load`, s.messagesLoad[id]!.status, 'ready');
      const all = truth.messages.get(id)!;
      // A window holds the newest rows without a hole: exactly the host's last `rows.length`.
      check(`${id} rows`, rows.map(text), all.slice(all.length - rows.length).map(text));
      if (rows.length < Math.min(all.length, HISTORY.pageSize)) out.push(`${id} holds only ${rows.length} of ${all.length}`);
      check(`${id} cards`, (s.permissions[id] ?? []).map((p) => p.id), truth.permissions.get(id)!.map((p) => p.id));
    } else check(`${id} leftovers`, rows.filter((m) => !truth.messages.get(id)!.some((x) => x.id === m.id)).map(text), []);
  }
  check('attention', s.attention.map((a) => a.sessionId).sort(), truth.attention.map((a) => a.sessionId).sort());
  return out;
}

async function run(seed: number): Promise<string[]> {
  const w = world(seed);
  const store = createIdxStore('w1');
  w.store = store;
  const off = await hydration.hydrate(w.client, store);
  const actions = createActions(w.client, store);
  const open = (id: string) => actions.selectSession(P, id);
  open('s2');
  draftMemory.set('s1', { text: 'typed and not sent', attachments: [] }, true);
  store.setState({ composerDrafts: { s3: 'half a thought' } });
  scrollMemory.set('s2', 420);
  await vi.advanceTimersByTimeAsync(200);
  w.auto = false;

  for (let step = 0; step < 220; step++) {
    const dice = w.roll(100);
    if (dice < 40) w.happen();
    else if (dice < 62) w.deliver(1 + w.roll(6));
    else if (dice < 70) open(CHATS[w.roll(CHATS.length)]!);
    else if (dice < 74) w.drop();
    else if (dice < 76) w.restart();
    else if (dice < 90) w.reconnect();
    else if (dice < 92) { w.flaky = 30; }
    else await vi.advanceTimersByTimeAsync(w.roll(700));
    await vi.advanceTimersByTimeAsync(1);
  }

  // Quiet: connected, nothing failing, everything delivered, retries run out.
  w.flaky = 0;
  w.drop();
  for (let i = 0; i < 5; i++) w.happen();
  w.reconnect();
  for (let i = 0; i < 80; i++) { w.deliver(1000); await vi.advanceTimersByTimeAsync(500); }
  flushSessionEvents();

  const found = differences(store, w.truth);
  if (draftMemory.get('s1')?.text !== 'typed and not sent') found.push('the typed draft changed');
  if (store.getState().composerDrafts.s3 !== 'half a thought') found.push('the parked draft changed');
  if (scrollMemory.get('s2') !== 420) found.push('the reader\'s place changed');
  off();
  return found;
}

describe('catch-up after drops and restarts (seeded)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const seeds = Array.from({ length: 40 }, (_, i) => i + 1);
  it.each(seeds)('seed %i: the window equals the host once quiet', async (seed) => {
    window.localStorage.clear();
    expect(await run(seed)).toEqual([]);
  });
});
