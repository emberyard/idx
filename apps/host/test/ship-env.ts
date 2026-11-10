import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { makeShipRepo, type ShipRepo } from '../../../scripts/live/fixtures/ship-repo.mjs';
import { GitService } from '../src/git/git-service.js';
import { PlanBook } from '../src/git/plan-book.js';
import { ShipRunner, type RunCall } from '../src/git/git-run.js';
import { ShipStore } from '../src/git/ship-store.js';
import { buildShipHost } from '../src/git/ship-wiring.js';
import { PrService, type Timers } from '../src/links/pr-service.js';
import type { FakeDriver } from '../src/sessions/fake-driver.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

/**
 * IDX-1166 lane C: a chat over the scratch repository of `scripts/live/fixtures/ship-repo.mjs` (a LOCAL bare remote, a FAKE gh), the real
 * session service with a fake driver, and the real ship services. Nothing here reaches a network or the real GitHub.
 */

export interface ShipEnv {
  env: SessionEnv;
  fx: ShipRepo;
  sid: string;
  driver: FakeDriver;
  store: ShipStore;
  plans: PlanBook;
  runner: ShipRunner;
  calls: RunCall[];
  git: GitService;
  pr: PrService;
  prEvents: Array<{ sessionId: string; pr: unknown; checks: unknown[]; unavailable?: string }>;
  sent: Array<{ text: string; delivery?: string }>;
  notifies: Array<{ sessionId: string; number: number; failing: number; sha: string }>;
  /** The title of another chat that is working in the folder (null = none). */
  other: { title: string | null };
  timers: { pending: number; fire(): void };
  focused: Set<string>;
  /** One Claude-like turn that edited `files` (paths relative to the repo): the summary row that lists them. */
  turn(files: string[], reply?: string): void;
  cleanup(): void;
}

export async function makeShipEnv(opts: { identity?: boolean; ghBinary?: string } = {}): Promise<ShipEnv> {
  const fx = makeShipRepo(opts.identity === undefined ? {} : { identity: opts.identity });
  // No author or committer name from the environment: the identity check reads git config and these.
  if (opts.identity === false) for (const k of ['GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL', 'EMAIL']) delete fx.env[k];
  const store: { current: ShipStore | null } = { current: null };
  const env = makeSessionEnv({ ship: { get: (id) => store.current?.get(id), remove: (id) => store.current?.remove(id) } });
  store.current = new ShipStore(env.deps.db);
  const project = env.projects.create({ path: fx.repo });
  const s = await env.sessions.create({ projectId: project.id, kind: 'claude' });
  const driver = env.lastDriver();
  const calls: RunCall[] = [];
  const runner = new ShipRunner({ ghBinary: () => opts.ghBinary ?? fx.ghBinary, env: fx.env, onCall: (c) => calls.push(c) });
  const plans = new PlanBook(env.deps.now);
  const focused = new Set<string>();
  const host = buildShipHost({ sessions: env.sessions, links: { chat: () => null }, focused: (id) => focused.has(id) });
  const sent: ShipEnv['sent'] = [];
  const other: ShipEnv['other'] = { title: null };
  const notifies: ShipEnv['notifies'] = [];
  const shipHost = { ...host, otherWriter: () => other.title, send: async (id: string, input: { text: string; delivery?: 'queue' | 'now' | undefined }) => { sent.push({ text: input.text, ...(input.delivery ? { delivery: input.delivery } : {}) }); return { messageId: `m-${sent.length}` }; } };
  const git = new GitService({ db: env.deps.db, now: env.deps.now, log: () => undefined, host: shipHost, runner, store: store.current, plans, env: fx.env });
  const prEvents: ShipEnv['prEvents'] = [];
  let armed: Array<() => void> = [];
  const timers: Timers = { set: (fn) => { armed.push(fn); return fn; }, clear: (t) => { armed = armed.filter((f) => f !== t); } };
  const pr = new PrService({
    db: env.deps.db, now: env.deps.now, log: () => undefined, host: shipHost, runner, core: git.core, store: store.current, plans, timers, notify: (n) => notifies.push(n),
    broadcast: (_e, p) => { prEvents.push({ sessionId: p.sessionId, pr: p.pr, checks: p.checks, ...(p.unavailable === undefined ? {} : { unavailable: p.unavailable }) }); },
  });
  let n = 0;
  return {
    env, fx, sid: s.id, driver, store: store.current, plans, runner, calls, git, pr, prEvents, sent, notifies, other, focused,
    timers: { get pending() { return armed.length; }, fire: () => { const f = armed.shift(); f?.(); } },
    turn: (files, reply = 'I changed the files.') => {
      n += 1;
      const id = `turn:ship${n}`;
      driver.events.emit('message', { id: `p${n}`, sessionId: s.id, role: 'user', parts: [{ type: 'text', text: `do ${n}` }], ts: Date.now() + 10 * n });
      for (const f of files) { mkdirSync(dirname(join(fx.repo, f)), { recursive: true }); writeFileSync(join(fx.repo, f), `edited by turn ${n}\n`); }
      driver.events.emit('message', { id: `a${n}`, sessionId: s.id, role: 'assistant', parts: [{ type: 'text', text: reply }], ts: Date.now() + 10 * n + 2 });
      driver.events.emit('message', { id, sessionId: s.id, role: 'system', ts: Date.now() + 10 * n + 5, parts: [{ type: 'worked', durationMs: 5, toolCount: 1 }, { type: 'files_changed', files: files.map((f) => ({ path: join(fx.repo, f), add: 1, del: 0 })) }] });
    },
    cleanup: () => { env.cleanup(); fx.cleanup(); },
  };
}
