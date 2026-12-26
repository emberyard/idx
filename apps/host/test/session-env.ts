import { LastUsedStore } from '../src/sessions/last-used.js';
import { join } from 'node:path';
import type { DriverRegistry, SessionDriver } from '@idx/protocol/driver';
import type { LimitStep } from '@idx/protocol/config-limit-continue';
import type { HostSettings } from '@idx/protocol/schemas';
import { AttentionService } from '../src/attention/attention-service.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { ProjectService } from '../src/projects/project-service.js';
import { RulesService } from '../src/rules/rules-service.js';
import { AppMemoryService } from '../src/memory/app-memory-service.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';
import { LimitContinueService } from '../src/sessions/limit-continue.js';
import { runHandover } from '../src/context/handover.js';
import { LimitResumeService } from '../src/sessions/resume-at-reset.js';
import { MasterService } from '../src/work/master-service.js';
import { AsksService } from '../src/work/asks-service.js';
import { MasterFresh } from '../src/work/master-fresh.js';
import { SessionService, type SessionServiceDeps } from '../src/sessions/session-service.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';
import type { SecretStore } from '../src/secrets/secret-store.js';

export interface SessionEnv extends TestEnv {
  rules?: RulesService;
  /** IDX-1587: set when the env was made with `master: true`. */
  master?: MasterService;
  /** IDX-1608: set when the env was made with `fresh: true` (needs `master: true`). */
  fresh?: MasterFresh;
  asks?: AsksService;
  appMemory?: AppMemoryService;
  made: FakeDriver[];
  profiles: ProfileService;
  secrets: SecretStore;
  projects: ProjectService;
  attention: AttentionService;
  sessions: SessionService;
  projectId: string;
  limitContinue?: LimitContinueService;
  limitResume?: LimitResumeService;
  lastDriver(): FakeDriver;
}

export function makeSessionEnv(opts: {
  /** ticket 1925: any other dependency a test stands in for. */
  deps?: Partial<SessionServiceDeps>;
  autoReply?: boolean; holdPrefix?: string; configure?: (d: FakeDriver) => void; claudeCli?: SessionServiceDeps['claudeCli'];
  /** IDX-63 */
  claudeDefaults?: SessionServiceDeps['claudeDefaults']; settings?: SessionServiceDeps['settings']; claudeSessions?: SessionServiceDeps['claudeSessions']; checkTranscripts?: boolean;
  /** IDX-67 */
  permissionPrefix?: string; metrics?: SessionServiceDeps['metrics'];
  /** IDX-496 */
  usage?: SessionServiceDeps['usage'];
  /** IDX-728 */
  labs?: SessionServiceDeps['labs'];
  /** IDX-747 */
  spendGate?: SessionServiceDeps['spendGate'];
  /** IDX-78 */
  accountSignals?: SessionServiceDeps['accountSignals'];
  /** ticket 166: also register a (fake) gemini driver. */
  gemini?: boolean;
  /** IDX-505: also register a (fake) grok driver that queues a mid-turn message itself. */
  grok?: boolean;
  /** IDX-459: also register this Cursor driver (the real CursorAcpDriver over the fake cursor-agent). */
  cursor?: DriverRegistry['cursor'];
  /** IDX-1167: also register this Codex driver (the real CodexDriver over the fake app-server). */
  codex?: DriverRegistry['codex'];
  /** IDX-552: also register this Grok driver (the real GrokDriver over a fake CLI). */
  grokDriver?: DriverRegistry['grok'];
  /** IDX-157 */
  lifecycle?: SessionServiceDeps['lifecycle'];
  /** IDX-234 */
  approvals?: SessionServiceDeps['approvals'];
  /** IDX-1587 (hand-off): also register a fake driver of each of these kinds (a reply to every message), so one test can start a Worker on every agent. */
  agents?: Array<SessionDriver['kind']>;
  /** IDX-1587: wires a real MasterService (Labs switch on) so `env.master.ensure` makes a master chat. */
  master?: boolean;
  /** IDX-1608: also wires the asks list and the fresh start of a coordinator chat (needs `master: true`); the end-of-turn check runs at once. */
  fresh?: boolean;
  /** IDX-547: wires a real RulesService over these (mutable) host settings; also registers fake cursor drivers. */
  rulesSettings?: HostSettings;
  /** Notes the app keeps. The home folder is inside the test root, never the developer's. */
  appMemory?: boolean;
  /** IDX-699 */
  workChanged?: () => void;
  /** IDX-1271 */
  chatLaunch?: SessionServiceDeps['chatLaunch'];
  /** Lead chats: a worker chat is known here so a later launch does not hand it the tool server. */
  orchestration?: SessionServiceDeps['orchestration'];
  /** An answers-only run answers a safe read and refuses a write before the chat's own mode. */
  answersOnly?: SessionServiceDeps['answersOnly'];
  /** IDX-707: the env `!` commands start from; never the developer's real one. */
  shellBaseEnv?: NodeJS.ProcessEnv;
  /** IDX-702: the branch the label rules see (default: none, so a test never shells out to git). */
  labelBranch?: SessionServiceDeps['labelBranch'];
  /** ticket 1864 */
  modelProbe?: SessionServiceDeps['modelProbe'];
  claudeVersion?: SessionServiceDeps['claudeVersion'];
  /** IDX-460: the chat memory record (scheduled after each turn). */
  memory?: SessionServiceDeps['memory'];
  /** IDX-827: remember what each CLI was last used with (a real store over the test db), and the account's model list. */
  lastUsed?: boolean; accountModels?: SessionServiceDeps['accountModels'];
  /** IDX-1166 lane C: the ship state the review reads (fix count, ship hold). */
  ship?: SessionServiceDeps['ship'];
  /** Wire usage-limit continue (wait, another account, or another agent) over this env. */
  wireLimit?: boolean;
  /** IDX-1763: the one small Claude call for chat titles. */
  titleCall?: SessionServiceDeps['titleCall'];
  /** IDX-1497 */
  linkChats?: (parentId: string, childId: string) => void;
  limitSettings?: () => {
    limitContinueMode?: 'ask' | 'auto' | undefined;
    limitOnHitByProject?: Record<string, 'ask' | 'auto'> | undefined;
    limitFallbackByProject?: Record<string, LimitStep[]> | undefined;
  };
  parentOf?: (id: string) => { mainId: string; task?: string | undefined } | undefined;
} = {}): SessionEnv {
  const env = makeTestEnv();
  const made: FakeDriver[] = [];
  const secrets = unlockedSecrets(env.deps);
  const profiles = new ProfileService(env.deps, secrets, { home: join(env.root, 'home'), env: {} });
  const projects = new ProjectService(env.deps);
  const attention = new AttentionService(env.deps);
  const drivers: DriverRegistry = {
    claude: (sessionId) => {
      const d = new FakeDriver(sessionId, { autoReply: opts.autoReply ?? false, now: env.deps.now, ...(opts.permissionPrefix ? { permissionPrefix: opts.permissionPrefix } : {}), ...(opts.holdPrefix ? { holdPrefix: opts.holdPrefix } : {}) });
      opts.configure?.(d);
      made.push(d);
      return d;
    },
    ...(opts.cursor ? { cursor: opts.cursor } : opts.rulesSettings ? { cursor: (sessionId: string) => { const d = new FakeDriver(sessionId, { kind: 'cursor', now: env.deps.now }); made.push(d); return d; } } : {}),
    ...(opts.gemini ? { gemini: (sessionId: string) => {
      const d = new FakeDriver(sessionId, { kind: 'gemini', autoReply: false, now: env.deps.now, ...(opts.holdPrefix ? { holdPrefix: opts.holdPrefix } : {}) });
      made.push(d);
      return d;
    } } : {}),
    ...(opts.codex ? { codex: opts.codex } : {}),
    ...(opts.grokDriver ? { grok: opts.grokDriver } : {}),
    ...(opts.grok ? { grok: (sessionId: string) => {
      const d = new FakeDriver(sessionId, { kind: 'grok', autoReply: false, now: env.deps.now, queuesMidTurn: true, ...(opts.holdPrefix ? { holdPrefix: opts.holdPrefix } : {}) });
      made.push(d);
      return d;
    } } : {}),
  };
  for (const kind of opts.agents ?? []) {
    if (kind === 'shell' || kind === 'claude') continue;
    (drivers as Record<string, unknown>)[kind] = (sessionId: string) => { const d = new FakeDriver(sessionId, { kind, autoReply: true, now: env.deps.now }); made.push(d); return d; };
  }
  const rules = opts.rulesSettings ? new RulesService({ db: env.deps.db, now: env.deps.now, settings: { get: () => opts.rulesSettings! } }) : undefined;
  const arming = { current: false };
  let sessions!: SessionService;
  const limitResume = opts.wireLimit ? new LimitResumeService({
    db: env.deps.db, now: env.deps.now, log: () => undefined,
    session: (id) => { try { return sessions.get(id); } catch { return undefined; } },
    pendingApprovals: () => 0,
    send: (id, text) => sessions.send(id, { text }),
    autoOn: () => arming.current,
    changed: () => undefined,
  }) : undefined;
  const limitContinue = opts.wireLimit ? new LimitContinueService({
    db: env.deps.db, now: env.deps.now, log: () => undefined,
    settings: () => ({ ...(opts.settings?.get() ?? {}), ...(opts.limitSettings?.() ?? {}) }),
    session: (id) => { try { return sessions.get(id); } catch { return undefined; } },
    messages: (id) => sessions.messages(id, { limit: 80 }).messages,
    profiles: () => profiles.list(),
    setAccount: (id, profileId, consent) => sessions.setAccount(id, profileId, consent),
    stoppedAtLimit: (id) => sessions.atPlanLimit(id),
    send: (id, text) => sessions.send(id, { text }),
    handOff: async (fromChatId, to) => {
      const { session } = await runHandover({ sessions, ledger: { forks: () => ({ parent: null }) } }, { fromChatId, ...to, permissionMode: 'ask' });
      opts.linkChats?.(fromChatId, session.id);
      return session;
    },
    addRow: (id, message) => sessions.addRow(id, message),
    limitHit: (id, hit, arm) => { arming.current = arm; try { return limitResume?.limitHit(id, hit); } finally { arming.current = false; } },
    parentOf: (id) => opts.parentOf?.(id),
  }) : undefined;
  const appMemory = opts.appMemory ? new AppMemoryService({
    root: env.deps.paths.root, home: join(env.root, 'home'), now: env.deps.now, log: () => undefined,
    projectPath: (id) => { try { return projects.get(id).path; } catch { return undefined; } },
  }) : undefined;
  const master = opts.master ? new MasterService({ db: env.deps.db, now: env.deps.now, allowed: () => true, session: (id) => sessions.get(id), projectName: (id) => projects.get(id).name, rename: (id, title) => sessions.rename(id, title), create: (p) => sessions.create({ ...p, kind: p.kind ?? 'claude', role: 'master' } as Parameters<SessionService['create']>[0]),
    createAll: (p) => sessions.quickStart({ ...p, role: 'master', masterAll: true } as unknown as Parameters<SessionService['quickStart']>[0]) }) : undefined;
  let freshRef: MasterFresh | undefined;
  const asks = opts.fresh && master ? new AsksService({
    db: env.deps.db, now: env.deps.now, allowed: () => true, scopeOf: (id) => master.scopeOf(id), messages: (id, limit) => sessions.messages(id, { limit }).messages,
    item: () => undefined, chatExists: (id) => { try { sessions.get(id); return true; } catch { return false; } }, changed: () => undefined,
  }) : undefined;
  const fresh = opts.fresh && master && asks ? new MasterFresh({
    db: env.deps.db, now: env.deps.now, log: () => undefined, allowed: () => true, scopeOf: (id) => master.scopeOf(id),
    session: (id) => { try { return sessions.get(id); } catch { return undefined; } },
    messages: (id, limit) => { try { return sessions.messages(id, { limit }).messages; } catch { return []; } },
    requestOpen: () => false, workerWaiting: () => false,
    startFresh: async (id) => { await sessions.startFresh(id); }, addRow: (id, m) => { sessions.addRow(id, m); },
    workList: () => [], asks, schedule: (fn) => { fn(); }, changed: () => undefined,
  }) : undefined;
  freshRef = fresh;
  sessions = new SessionService({
    ...env.deps, ...(opts.deps ?? {}), drivers, ...(master ? { master } : {}),
    ...(opts.fresh ? { fresh: { turnEnded: (id: string) => { freshRef?.turnEnded(id); }, beforeSend: async (id: string) => { await freshRef?.beforeSend(id); }, takeBrief: (id: string) => freshRef?.takeBrief(id) } } : {}), ...(rules ? { rules } : {}), ...(appMemory ? { appMemory } : {}), projects, profiles, attention, ...(opts.claudeCli ? { claudeCli: opts.claudeCli } : {}),
    ...(opts.claudeDefaults ? { claudeDefaults: opts.claudeDefaults } : {}), ...(opts.settings ? { settings: opts.settings } : {}), ...(opts.checkTranscripts ? { checkTranscripts: true } : {}),
    ...(opts.claudeSessions ? { claudeSessions: opts.claudeSessions } : {}),
    ...(opts.metrics ? { metrics: opts.metrics } : {}),
    ...(opts.labs ? { labs: opts.labs } : {}),
    ...(opts.spendGate ? { spendGate: opts.spendGate } : {}),
    ...(opts.workChanged ? { workChanged: opts.workChanged } : {}),
    ...(opts.chatLaunch ? { chatLaunch: opts.chatLaunch } : {}),
    ...(opts.orchestration ? { orchestration: opts.orchestration } : {}),
    ...(opts.answersOnly ? { answersOnly: opts.answersOnly } : {}),
    ...(opts.shellBaseEnv ? { shellBaseEnv: opts.shellBaseEnv } : {}),
    ...(opts.usage ? { usage: opts.usage } : {}),
    ...(opts.accountSignals ? { accountSignals: opts.accountSignals } : {}),
    ...(opts.lifecycle ? { lifecycle: opts.lifecycle } : {}),
    ...(opts.approvals ? { approvals: opts.approvals } : {}),
    labelBranch: opts.labelBranch ?? (async () => undefined),
    ...(opts.modelProbe ? { modelProbe: opts.modelProbe } : {}),
    ...(opts.claudeVersion ? { claudeVersion: opts.claudeVersion } : {}),
    ...(opts.memory ? { memory: opts.memory } : {}),
    ...(opts.lastUsed ? { lastUsed: new LastUsedStore(env.deps.db) } : {}),
    ...(opts.accountModels ? { accountModels: opts.accountModels } : {}),
    ...(opts.ship ? { ship: opts.ship } : {}),
    ...(opts.titleCall ? { titleCall: opts.titleCall } : {}),
    ...(limitResume ? { limitResume } : {}),
    ...(limitContinue ? { limitContinue } : {}),
  });
  const project = projects.create({ path: env.root });
  return {
    ...env, ...(master ? { master } : {}), ...(fresh ? { fresh } : {}), ...(asks ? { asks } : {}), ...(rules ? { rules } : {}), ...(appMemory ? { appMemory } : {}), made, profiles, secrets, projects, attention, sessions, projectId: project.id,
    ...(limitContinue ? { limitContinue } : {}), ...(limitResume ? { limitResume } : {}),
    lastDriver: () => {
      const d = made.at(-1);
      if (!d) throw new Error('no driver created');
      return d;
    },
  };
}

/** ticket 1878: the paused messages of a chat (or every chat), as the windows read them, grouped by chat. */
export function pausedMessages(sessions: SessionService, id?: string): Array<{ sessionId: string; messages: Array<{ id: string; text: string; images: string[]; reason: string; clientId?: string }> }> {
  const ids = id !== undefined ? [id] : sessions.list({ includeArchived: true }).map((s) => s.id);
  return ids.map((sessionId) => ({
    sessionId,
    messages: sessions.messages(sessionId, { limit: 500 }).messages.filter((m) => m.paused !== undefined).map((m) => ({
      id: m.id, text: m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n'),
      images: m.parts.flatMap((p) => (p.type === 'image' ? [p.path] : [])), reason: m.paused!.reason, ...(m.clientId ? { clientId: m.clientId } : {}),
    })),
  })).filter((g) => g.messages.length > 0);
}
