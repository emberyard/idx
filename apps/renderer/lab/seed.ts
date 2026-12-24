import { CAPTURE_FIXTURE, RENDERER, USAGE_ACTIVITY } from '#config';
import { TILES } from '@idx/protocol/config-tiles';
import type { ActivityResult, ActivityRow, ActivityTotals } from '@idx/protocol/observability';
import { summarizeSpans } from '@idx/protocol/time-ledger';
import type { AppMemoryItem, OutputFile, ScheduleItem, ScheduleRun } from '@idx/protocol/schemas';
import type { AccountUsage, Attention, HostClient, Message, Permission, Profile, Project, ProjectCard, Session, LimitResume } from '../src/host/rpc';
import type { IdxState, IdxStore } from '../src/store/store';
import { createIdxStore } from '../src/store/store';
import { createFakeHost } from '../src/test/fakeHost';
import { DEFAULT_NAV } from '../src/store/nav';
import { makeMessage, makePermission, makeProfile, makeProject, makeSession, textPart } from '../src/test/fixtures';

/**
 * Seeded pages for the screen lab. The host answers are what hydration keeps;
 * `placeFor` is put back once boot is ready, because a main window would open on the Inbox.
 */
export const PAGE_SCENES = [
  'inbox',
  'inbox-many',
  'inbox-empty',
  /** ticket 1587 slice 4: Home with the app-level master box and the per-project cards (Labs master.chat on; invented names and numbers). */
  'home-master',
  'projects-rows',
  'projects-tiles',
  'projects-empty',
  'projects-many',
  'activity-today',
  'activity-week',
  'activity-month',
  'activity-custom',
  'activity-empty',
  'activity-heavy',
  /** ticket 1602: the three tabs of Activity and the All time range (invented accounts and figures). */
  'activity-limits',
  'activity-time',
  'activity-all',
  'home-new',
  'home-board',
  'home-first',
  'home-real',
  'draft-project',
  'archived',
  'search',
  'palette',
  'guide',
  'whats-new',
  'memory',
  'scheduled',
  'outputs',
] as const;
export type PageScene = (typeof PAGE_SCENES)[number];

export const isPageScene = (scene: string): scene is PageScene => (PAGE_SCENES as readonly string[]).includes(scene);

const HOUR = CAPTURE_FIXTURE.hourMs;
const DAY = CAPTURE_FIXTURE.dayMs;

const day = (ts: number): string => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Per-story storage. The shot browser keeps localStorage between stories. */
export function prepLabStorage(scene: string): void {
  try {
    localStorage.setItem(RENDERER.storage.whatsNewSeen, scene === 'whats-new' ? '0.1.0' : preloadVersion());
    localStorage.setItem('idx.activity.tab', scene === 'activity-limits' ? 'limits' : scene === 'activity-time' ? 'time' : 'usage');
    if (scene.startsWith('activity-')) localStorage.setItem(USAGE_ACTIVITY.storageKey, JSON.stringify(activityFilters(scene)));
    else localStorage.removeItem(USAGE_ACTIVITY.storageKey);
    for (const key of Object.keys(localStorage)) if (key.startsWith('idx.tiles.')) localStorage.removeItem(key);
    if (scene === 'projects-tiles') {
      localStorage.setItem(TILES.densityKey, JSON.stringify({ pa: 'glance', pb: 'compact', pc: 'glance', pd: 'compact' }));
    }
  } catch { /* a private window still paints; the range then stays on the default */ }
}

/** The capture preload's production version. What's new compares against this. */
function preloadVersion(): string {
  return '0.1.78';
}

function activityFilters(scene: string): Record<string, unknown> {
  const now = Date.now();
  const range = scene === 'activity-today' ? 'today' : scene === 'activity-month' ? 'month' : scene === 'activity-custom' ? 'custom' : scene === 'activity-all' ? 'all' : 'week';
  return {
    group: 'account', range, offset: 0,
    from: day(now - 10 * DAY), to: day(now - 3 * DAY),
    cli: [], account: '', ticket: '', project: '', model: '', status: '', billing: '',
    errorsOnly: false, bypassOnly: false, longTurns: false, minCost: '',
  };
}

const profile = makeProfile({ id: 'personal', label: 'Personal', provider: 'claude', kind: 'claude-subscription' });
const workProfile = makeProfile({ id: 'work', label: 'Work', provider: 'claude', kind: 'claude-subscription' });
const teamProfile = makeProfile({ id: 'team', label: 'Team', provider: 'claude', kind: 'claude-subscription' });
const spareProfile = makeProfile({ id: 'spare', label: 'Spare', provider: 'claude', kind: 'claude-subscription' });

function project(id: string, name: string, over: Partial<Project> = {}): Project {
  return makeProject({ id, name, path: `/tmp/idx-lab/${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, kind: 'repo', createdAt: Date.now() - 20 * DAY, lastOpenedAt: Date.now() - HOUR, ...over });
}

function session(id: string, projectId: string, title: string, over: Partial<Session> = {}): Session {
  const now = Date.now();
  return makeSession({
    id, projectId, profileId: 'personal', title, kind: 'claude', status: 'idle', permissionMode: 'accept-edits',
    createdAt: now - 2 * HOUR, updatedAt: now - CAPTURE_FIXTURE.minuteMs, lastEventAt: now - CAPTURE_FIXTURE.minuteMs, ...over,
  });
}

function card(projectId: string, description: string, over: Partial<ProjectCard> = {}): ProjectCard {
  const now = Date.now();
  return {
    projectId, description, descriptionSource: 'README.md', stack: ['TypeScript', 'React'], monorepo: false, git: true,
    remote: 'example/lab', branch: 'main', dirty: 0, unpushed: 0, chats: 2, lastActivityAt: now - 2 * HOUR, lastActivitySource: 'chat',
    state: 'active', unsaved: false, unsavedReasons: [], suggestArchive: false, folderMissing: false, sampled: false, computedAt: now - 1000, ...over,
  };
}

const TOTALS = (over: Partial<ActivityTotals> = {}): ActivityTotals => ({
  turns: 8, chats: 2, inTotal: 4000, cacheRead: null, cacheWrite: null, out: 1800, reasoning: null,
  costCliUsd: 1.2, unpricedTurns: 0, durationMs: 400_000, errorChats: 0, ...over,
});

function activityRow(key: string, label: string, over: Partial<ActivityRow> = {}): ActivityRow {
  return { ...TOTALS(), key, label, lastTs: Date.now() - HOUR, projectId: 'p1', projectName: 'Repo', cli: 'claude', status: 'idle', ...over };
}

/** Sum of a reported column. Null when every row left it out (unknown is not zero). */
function sumField(rows: readonly ActivityRow[], pick: (r: ActivityRow) => number | null): number | null {
  let seen = false;
  let sum = 0;
  for (const r of rows) {
    const v = pick(r);
    if (v === null) continue;
    seen = true;
    sum += v;
  }
  return seen ? sum : null;
}

/** Cents, so a share of these totals is a real percent and not 2.2 / 0.4. */
function money(n: number | null): number | null {
  return n === null ? null : Math.round(n * 100) / 100;
}

function activityResult(rows: ActivityRow[], empty = false): ActivityResult {
  const now = Date.now();
  const shown = empty ? [] : rows;
  const cost = money(sumField(shown, (r) => r.costCliUsd));
  const turns = shown.reduce((n, r) => n + r.turns, 0);
  const chats = shown.reduce((n, r) => n + r.chats, 0);
  const out = sumField(shown, (r) => r.out);
  return {
    rows: shown,
    rowCount: shown.length,
    totals: TOTALS({
      turns, chats,
      inTotal: sumField(shown, (r) => r.inTotal),
      out, costCliUsd: cost,
      durationMs: sumField(shown, (r) => r.durationMs),
      unpricedTurns: 0,
    }),
    previous: cost === null ? null : TOTALS({ costCliUsd: money(cost * 0.6) }),
    // ticket 1259: replies on several days (Claude most, Grok on two), so the Daily chart and its colours can be seen; the parts add up to the totals.
    days: shown.length === 0 ? [] : [
      { day: day(now - 4 * DAY), cli: 'claude', out: 0, turns: 1, costCliUsd: money((cost ?? 0) * 0.15) },
      { day: day(now - 2 * DAY), cli: 'claude', out: 0, turns: 1, costCliUsd: money((cost ?? 0) * 0.25) },
      { day: day(now - 2 * DAY), cli: 'grok', out: 0, turns: 1, costCliUsd: money((cost ?? 0) * 0.1) },
      { day: day(now - DAY), cli: 'grok', out: 0, turns: 1, costCliUsd: money((cost ?? 0) * 0.1) },
      { day: day(now), cli: 'claude', out: out ?? 0, turns: Math.max(1, turns - 4), costCliUsd: money((cost ?? 0) * 0.4) },
    ],
    options: { cli: ['claude'], project: [{ id: 'p1', name: 'Repo' }], model: ['claude-opus'] },
    coverage: { rows: empty ? 0 : turns, since: day(now - 7 * DAY), imported: 0 },
  };
}

const CHAT_ROWS: ActivityRow[] = [
  activityRow('s-cost-1', 'Flatten the message box', { costCliUsd: 1.4, turns: 4, chats: 1, out: 1800, durationMs: 200_000, status: 'done' }),
  activityRow('s-cost-2', 'Rewrite the inbox layout', { costCliUsd: 0.8, turns: 3, chats: 1, out: 900, durationMs: 120_000, cli: 'claude', status: 'idle' }),
  activityRow('s-cost-3', 'Check the release notes', { costCliUsd: null, out: null, durationMs: null, inTotal: null, turns: 1, chats: 1, status: 'idle' }),
];

const HEAVY_ROWS: ActivityRow[] = Array.from({ length: 18 }, (_, i) => activityRow(
  `s-heavy-${i}`,
  ['Checkout', 'Login', 'Search', 'Billing', 'Docs', 'Release'][i % 6] + ` notes ${i + 1}`,
  { chats: 1, turns: 4, costCliUsd: i % 5 === 0 ? null : Math.round((0.3 + i * 0.15) * 100) / 100, out: i % 5 === 0 ? null : 900 + i * 40, inTotal: i % 5 === 0 ? null : 400, durationMs: i % 5 === 0 ? null : 60_000, status: i % 7 === 0 ? 'error' : 'done' },
));

function usageOf(id: string, week: number, extra: Partial<AccountUsage['windows'][number]> = {}): AccountUsage {
  const now = Date.now();
  return {
    accountId: id, current: 'seven_day', updatedAt: now - 2 * CAPTURE_FIXTURE.minuteMs,
    windows: [
      { id: 'five_hour', percent: 30, resetsAt: now + 2 * HOUR },
      { id: 'seven_day', percent: week, resetsAt: now + 2 * DAY, ...extra },
    ],
  };
}

interface World {
  projects: Project[];
  archivedProjects: Project[];
  sessions: Session[];
  archivedSessions: Session[];
  messages: Record<string, Message[]>;
  permissions: Record<string, Permission[]>;
  attention: Attention[];
  cards: ProjectCard[];
  profiles: Profile[];
  /** Projects open in this window. */
  openIds: string[];
  activeProjectId: string | null;
  /** Active chat per open project. Absent = none. */
  activeSession: Record<string, string>;
  /** Chats set to continue by themselves at a limit's reset (chat id → when). */
  resumeAt?: Record<string, number>;
}

const answer = (sessionId: string): Message[] => {
  const now = Date.now();
  return [
    makeMessage({ id: `${sessionId}-u`, sessionId, role: 'user', parts: [textPart('Make the message box flat and keep the time on the row.')], ts: now - CAPTURE_FIXTURE.twoMinMs }),
    makeMessage({ id: `${sessionId}-a`, sessionId, role: 'assistant', parts: [textPart('The time stays on the row. The box is an opaque field.')], ts: now - CAPTURE_FIXTURE.minuteMs }),
  ];
};

function listed(live: Project[], sessions: Session[], over: Partial<World> = {}): World {
  return {
    projects: live, archivedProjects: [], sessions, archivedSessions: [],
    messages: {}, permissions: {}, attention: [], cards: [],
    profiles: [profile], openIds: live.map((p) => p.id), activeProjectId: live[0]?.id ?? null,
    activeSession: Object.fromEntries(live.map((p) => {
      const hit = sessions.find((s) => s.projectId === p.id && !s.archived);
      return hit ? [p.id, hit.id] : [];
    }).filter((e) => e.length === 2)) as Record<string, string>,
    ...over,
  };
}

function worldFor(scene: PageScene): World {
  const now = Date.now();
  const repo = project('p1', 'Repo');
  const site = project('p2', 'Website', { lastOpenedAt: now - 2 * HOUR });
  const api = project('p3', 'API', { lastOpenedAt: now - DAY });

  if (scene === 'projects-empty') return listed([], []);

  if (scene === 'projects-tiles') {
    const tiles = [
      project('pa', 'Repo'), project('pb', 'Website', { lastOpenedAt: now - 2 * HOUR }),
      project('pc', 'API', { lastOpenedAt: now - 5 * HOUR }), project('pd', 'Docs', { lastOpenedAt: now - DAY }),
    ];
    const sessions = tiles.map((p, i) => session(`st${i}`, p.id, ['Flatten the message box', 'Homepage hero', 'Rate limits', 'API reference'][i]!));
    const messages = Object.fromEntries(sessions.map((s) => [s.id, answer(s.id)]));
    return listed(tiles, sessions, { messages, openIds: tiles.map((p) => p.id) });
  }

  if (scene === 'projects-many') {
    // ticket 1259 round 2: many projects with real-looking descriptions and branches, some waiting or working, and several chats in the first one (its page shows beside the list).
    const names = ['Repo', 'Website', 'API', 'Docs', 'Billing', 'Mobile', 'Search', 'Auth', 'Mail', 'Infra', 'Design', 'Support', 'Release', 'Labs', 'Notes', 'Charts', 'Admin', 'Onboarding'];
    const about = ['The desktop app and its host', 'Marketing site and blog', 'Public HTTP API', 'Guides and reference', 'Invoices, plans and card payments', 'iPhone app', 'Search index and ranking', 'Sign-in and sessions', 'Transactional email', 'Servers, CI and deploys', 'Design tokens and kit', 'Help centre', 'Release scripts and notes', 'Experiments', 'Meeting notes', 'Charts for the reports', 'Internal admin tools', 'First-run flow'];
    const branches = ['feat/home-board', 'main', 'fix/rate-limit-headers', 'docs/setup-guide', 'main', 'feat/offline-reading', 'main', 'main', 'main', 'ops/runner-cache', 'main', 'main', 'release/0.1.90', 'main', 'main', 'main', 'main', 'main'];
    const projects = names.map((name, i) => project(`m${i}`, name, { pinned: i < 2, lastOpenedAt: now - i * HOUR }));
    const m = CAPTURE_FIXTURE.minuteMs;
    const sessions = [
      ...projects.flatMap((p, i) => [session(`ms${i}`, p.id, `${p.name} notes`, { lastEventAt: now - (i + 1) * HOUR, ...(i === 1 ? { status: 'working' } : i === 4 ? { status: 'needs_you' } : {}) })]),
      session('mr1', 'm0', 'Rewrite the inbox layout', { status: 'working', lastEventAt: now - 2 * m }),
      session('mr2', 'm0', 'Push the resize branch', { status: 'needs_you', lastEventAt: now - 4 * m }),
      session('mr3', 'm0', 'Flatten the message box', { lastEventAt: now - 20 * m }),
      session('mr4', 'm0', 'Screenshots of the settings pages', { lastEventAt: now - 3 * HOUR }),
      session('mr5', 'm0', 'Release notes for 0.1.89', { lastEventAt: now - DAY, kind: 'grok' }),
    ];
    const attention: Attention[] = [
      { sessionId: 'ms4', projectId: 'm4', kind: 'permission', since: now - CAPTURE_FIXTURE.fortyFiveSecMs },
      { sessionId: 'mr2', projectId: 'm0', kind: 'permission', since: now - 4 * m },
    ];
    const permissions: Record<string, Permission[]> = { mr2: [makePermission({ id: 'pm-r2', sessionId: 'mr2', tool: 'Bash', input: { command: 'git push origin feat/resize' }, ts: now - 4 * m, risk: { level: 'caution', reason: 'Sends commits' } })] };
    const cards = projects.map((p, i) => card(p.id, about[i]!, { branch: branches[i]!, ...(i === 6 ? { state: 'quiet' as const, unsaved: true, unsavedReasons: ['dirty' as const], dirty: 3 } : i === 9 ? { state: 'dormant' as const, suggestArchive: true } : {}) }));
    return listed(projects, sessions, { attention, permissions, cards, openIds: ['m0', 'm1'] });
  }

  if (scene === 'projects-rows') {
    const projects = [repo, site, api, project('p4', 'Docs', { pinned: true, lastOpenedAt: now - 3 * HOUR })];
    const sessions = [
      session('sr1', 'p1', 'Flatten the message box', { status: 'needs_you' }),
      session('sr2', 'p2', 'Homepage hero', { status: 'working' }),
      session('sr3', 'p3', 'Rate limits'),
      session('sr4', 'p4', 'Write the guide'),
    ];
    return listed(projects, sessions, {
      attention: [{ sessionId: 'sr1', projectId: 'p1', kind: 'permission', since: now - CAPTURE_FIXTURE.fortyFiveSecMs }],
      permissions: { sr1: [makePermission({ id: 'perm-row', sessionId: 'sr1', tool: 'Bash', input: { command: 'pnpm test' }, ts: now - CAPTURE_FIXTURE.fortyFiveSecMs, risk: { level: 'safe', reason: 'Reads a file' } })] },
      cards: [
        card('p1', 'A cockpit for coding CLIs.'),
        card('p2', 'The marketing site.', { stack: ['Astro'] }),
        card('p3', 'Public HTTP API.', { state: 'quiet' }),
        card('p4', 'Internal docs.', { state: 'dormant', unsaved: true, unsavedReasons: ['unpushed'], unpushed: 2, dirty: 0 }),
      ],
      openIds: ['p1', 'p2'],
    });
  }

  if (scene === 'archived') {
    const old = project('p-old', 'Old site', { archived: true, archivedAt: now - 2 * DAY, archivedReason: 'you' });
    const box = project('p-box', 'Experiment', { kind: 'sandbox', quick: false, path: '/tmp/idx-lab/experiment', archived: true, archivedAt: now - HOUR, archivedReason: 'idle' });
    const live = session('s-live', 'p1', 'Still here');
    const gone = session('s-arch', 'p1', 'Fix the login bug', { archived: true, archivedAt: now - 3 * HOUR, archivedReason: 'you' });
    return listed([repo], [live], { archivedProjects: [box, old], archivedSessions: [gone], openIds: ['p1'], activeSession: { p1: 's-live' } });
  }

  if (scene === 'inbox-empty') return listed([repo, site], [], { openIds: ['p1', 'p2'], activeSession: {} });

  if (scene === 'inbox-many') {
    // ticket 1259 (pages): several projects and every urgency, so the order (danger, care, questions, low) and the project grouping can be seen.
    const m = CAPTURE_FIXTURE.minuteMs;
    const s = (id: string, pid: string, title: string, ago: number, over: Partial<Session> = {}) => session(id, pid, title, { status: 'needs_you', lastEventAt: now - ago, ...over });
    const sessions = [
      s('m-low', 'p1', 'Run the unit tests for the composer', 6 * m),
      s('m-q', 'p2', 'Which environment?', 4 * m),
      s('m-high', 'p3', 'Clear the old exports', 2 * m),
      s('m-med', 'p1', 'Push the resize branch', m),
      session('m-w1', 'p1', 'Rewrite the inbox layout', { status: 'working', lastEventAt: now - m }),
      session('m-w2', 'p2', 'Homepage hero with the new type scale and a longer title that has to truncate', { status: 'working', lastEventAt: now - 2 * m }),
      session('m-d1', 'p2', 'Flatten the message box', { lastEventAt: now - 10 * m }),
      session('m-d2', 'p3', 'Rate limit headers', { lastEventAt: now - 40 * m }),
    ];
    const perm = (id: string, sid: string, command: string, level: 'safe' | 'caution' | 'serious', reason: string, ago: number) =>
      makePermission({ id, sessionId: sid, tool: 'Bash', input: { command }, ts: now - ago, risk: { level, reason } });
    const permissions: Record<string, Permission[]> = {
      'm-low': [perm('pl', 'm-low', 'pnpm --filter @idx/renderer exec vitest run src/composer', 'safe', 'Runs the tests', 6 * m)],
      'm-high': [perm('ph', 'm-high', 'rm -rf ~/Documents/exports ~/Desktop/old-exports', 'serious', 'Deletes two folders outside the project', 2 * m)],
      'm-med': [perm('pm', 'm-med', 'git push origin feat/resize', 'caution', 'Sends commits to the shared repository', m)],
      'm-q': [makePermission({
        id: 'pq', sessionId: 'm-q', tool: 'AskUserQuestion', isQuestion: true, ts: now - 4 * m,
        input: { questions: [{ question: 'Which environment should I deploy the preview to?', header: 'Env', multiSelect: false, options: [{ label: 'Staging', description: 'Safe to try' }, { label: 'Production', description: 'Live traffic' }] }] },
      })],
    };
    const attention: Attention[] = Object.entries(permissions).map(([sid, [p]]) => ({ sessionId: sid, projectId: sessions.find((x) => x.id === sid)!.projectId, kind: p!.isQuestion ? 'question' : 'permission', since: p!.ts }));
    return listed([repo, site, api], sessions, { permissions, attention, messages: { 'm-w1': answer('m-w1') }, openIds: ['p1', 'p2', 'p3'], activeSession: { p1: 'm-w1' } });
  }

  if (scene === 'inbox') {
    const need = session('s-need', 'p1', 'Delete the build folder', { status: 'needs_you', lastEventAt: now - CAPTURE_FIXTURE.fortyFiveSecMs });
    const ask = session('s-ask', 'p2', 'Which environment?', { status: 'needs_you', lastEventAt: now - CAPTURE_FIXTURE.twoMinMs });
    const working = session('s-work', 'p1', 'Rewrite the inbox layout', { status: 'working', lastEventAt: now - CAPTURE_FIXTURE.minuteMs });
    const done = session('s-done', 'p2', 'Flatten the message box', { status: 'idle', lastEventAt: now - 10 * CAPTURE_FIXTURE.minuteMs });
    const done2 = session('s-done2', 'p1', 'Keep the time on the row', { status: 'idle', lastEventAt: now - 30 * CAPTURE_FIXTURE.minuteMs });
    const permNeed = makePermission({ id: 'perm-need', sessionId: 's-need', tool: 'Bash', input: { command: 'rm -rf ./build' }, ts: now - CAPTURE_FIXTURE.fortyFiveSecMs, risk: { level: 'serious', reason: 'Deletes the build folder' } });
    const permAsk = makePermission({
      id: 'perm-ask', sessionId: 's-ask', tool: 'AskUserQuestion', isQuestion: true, ts: now - CAPTURE_FIXTURE.twoMinMs,
      input: { questions: [{ question: 'Which environment should I use?', header: 'Env', multiSelect: false, options: [{ label: 'Staging', description: 'Safe to try' }, { label: 'Production', description: 'Live traffic' }] }] },
    });
    return listed([repo, site], [need, ask, working, done, done2], {
      permissions: { 's-need': [permNeed], 's-ask': [permAsk] },
      attention: [
        { sessionId: 's-need', projectId: 'p1', kind: 'permission', since: permNeed.ts },
        { sessionId: 's-ask', projectId: 'p2', kind: 'question', since: permAsk.ts },
      ],
      messages: { 's-work': answer('s-work') },
      openIds: ['p1', 'p2'],
      activeProjectId: 'p1',
      activeSession: { p1: 's-work', p2: 's-ask' },
    });
  }

  if (scene === 'home-real') {
    // ticket 1259 round 2: the shapes behind the owner's Nightly report (invented content): long folder paths, sandboxes (the app's and another
    // tool's), a Gemini account whose Antigravity runs only in the terminal while the box is on Claude, Run without asking, and the first-run
    // permissions offer. Each one has to sit in the composition, never overflow or float.
    const deep = (id: string, name: string, path: string, ago: number, over: Partial<Project> = {}) => makeProject({ id, name, path, kind: 'repo', createdAt: now - 30 * DAY, lastOpenedAt: now - ago, ...over });
    const projects = [
      deep('r1', 'Universal tool', '/Users/someone/Documents/work/clients/universal-tool-with-a-long-folder-name', HOUR),
      deep('r2', 'gpu-inference-testings', '/Users/someone/scratch-space/gpu-inference-testings', 2 * HOUR),
      deep('r3', 'llm-rating-on-videos', '/Users/someone/scraping-stuff/llm-rating-on-videos-and-more-words-than-fit', 3 * HOUR),
      deep('r4', 'sheet-workings-1781463663283', '/Users/someone/Library/Application Support/othertool/sandboxes/sheet-workings-1781463663283', 20 * 60_000),
      deep('r5', '2026-11-03-i-was-thinking-if-you', '/Users/someone/Library/Application Support/IDX/sandboxes/2026-11-03-i-was-thinking-if-you-u9wruq', 30 * 60_000, { kind: 'sandbox', quick: false }),
      deep('r6', 'Billing', '/Users/someone/code/billing', 5 * HOUR),
    ];
    const m = CAPTURE_FIXTURE.minuteMs;
    const sessions = [
      session('rs1', 'r1', 'Nightly smoke test', { lastEventAt: now - 18 * m }),
      session('rs2', 'r1', 'active-work', { lastEventAt: now - 19 * m }),
      session('rs3', 'r2', 'Business redesign overhaul', { lastEventAt: now - 17 * HOUR }),
      session('rs4', 'r1', 'Mac lock screen', { lastEventAt: now - DAY }),
      session('rs5', 'r3', 'A long chat title about publishing the iPhone app and everything that has to happen first', { lastEventAt: now - 2 * DAY }),
    ];
    const gem = makeProfile({ id: 'gem', label: 'Google', provider: 'gemini', kind: 'gemini-default' });
    return listed(projects, sessions, { profiles: [profile, gem], openIds: ['r1', 'r2'], activeProjectId: null, activeSession: {} });
  }

  if (scene === 'home-first') return listed([], [], { openIds: [], activeProjectId: null, activeSession: {} });

  if (scene === 'home-board') {
    // ticket 1259 round 2: the New chat page of someone running several agents: four requests (safe, care, serious, a question), work running
    // (one quiet for a while, one waiting for a limit), and what finished today.
    const m = CAPTURE_FIXTURE.minuteMs;
    const docs = project('p4', 'Docs', { lastOpenedAt: now - 3 * HOUR });
    const billing = project('p5', 'Billing', { lastOpenedAt: now - 4 * HOUR });
    const mobile = project('p6', 'Mobile app', { lastOpenedAt: now - 6 * HOUR });
    const wait = (id: string, pid: string, title: string, ago: number, over: Partial<Session> = {}) => session(id, pid, title, { status: 'needs_you', lastEventAt: now - ago, ...over });
    const run = (id: string, pid: string, title: string, ago: number, over: Partial<Session> = {}) => session(id, pid, title, { status: 'working', lastEventAt: now - m, lastActivityAt: now - ago, ...over } as Partial<Session>);
    const sessions = [
      wait('h-low', 'p1', 'Run the unit tests for the composer', 6 * m),
      wait('h-med', 'p2', 'Push the resize branch', m),
      wait('h-high', 'p3', 'Clear the old exports', 2 * m),
      wait('h-q', 'p4', 'Which environment for the preview?', 4 * m, { kind: 'grok' }),
      run('h-w1', 'p1', 'Rewrite the inbox layout', 14 * m),
      run('h-w2', 'p2', 'Homepage hero with the new type scale and a longer title that has to truncate', 3 * m),
      run('h-w3', 'p5', 'Retry failed card payments', 41 * m, { kind: 'grok' }),
      run('h-w4', 'p6', 'Offline mode for the reading list', 26 * m),
      session('h-lim', 'p4', 'Translate the setup guide', { lastEventAt: now - 20 * m }),
      session('h-d1', 'p2', 'Flatten the message box', { lastEventAt: now - 10 * m }),
      session('h-d2', 'p3', 'Rate limit headers', { lastEventAt: now - 40 * m }),
      session('h-d3', 'p1', 'Screenshots of the settings pages', { lastEventAt: now - 70 * m }),
      session('h-d4', 'p5', 'Monthly invoice report', { lastEventAt: now - 2 * HOUR, kind: 'grok' }),
    ];
    const perm = (id: string, sid: string, command: string, level: 'safe' | 'caution' | 'serious', reason: string, ago: number) =>
      makePermission({ id, sessionId: sid, tool: 'Bash', input: { command }, ts: now - ago, risk: { level, reason } });
    const permissions: Record<string, Permission[]> = {
      'h-low': [perm('hp-l', 'h-low', 'pnpm --filter @idx/renderer exec vitest run src/composer', 'safe', 'Runs the tests', 6 * m)],
      'h-high': [perm('hp-h', 'h-high', 'rm -rf ~/Documents/exports ~/Desktop/old-exports', 'serious', 'Deletes two folders outside the project', 2 * m)],
      'h-med': [perm('hp-m', 'h-med', 'git push origin feat/resize', 'caution', 'Sends commits to the shared repository', m)],
      'h-q': [makePermission({
        id: 'hp-q', sessionId: 'h-q', tool: 'AskUserQuestion', isQuestion: true, ts: now - 4 * m,
        input: { questions: [{ question: 'Which environment should I deploy the preview to?', header: 'Env', multiSelect: false, options: [{ label: 'Staging', description: 'Safe to try' }, { label: 'Production', description: 'Live traffic' }] }] },
      })],
    };
    const attention: Attention[] = Object.entries(permissions).map(([sid, [p]]) => ({ sessionId: sid, projectId: sessions.find((x) => x.id === sid)!.projectId, kind: p!.isQuestion ? 'question' : 'permission', since: p!.ts }));
    return listed([repo, site, api, docs, billing, mobile], sessions, {
      permissions, attention, profiles: [profile, workProfile, teamProfile, spareProfile], messages: { 'h-w1': answer('h-w1') },
      openIds: ['p1', 'p2', 'p3'], activeProjectId: null, activeSession: {}, resumeAt: { 'h-lim': now + 2 * HOUR + 14 * m },
    });
  }

  if (scene === 'home-new') {
    return listed([repo, site, api], [], { openIds: ['p1', 'p2', 'p3'], activeProjectId: null, activeSession: {} });
  }

  if (scene === 'draft-project') {
    return listed([repo], [], { openIds: ['p1'], activeProjectId: 'p1', activeSession: {}, cards: [card('p1', 'The lab repository.', { branch: 'feat/message-box' })] });
  }

  if (scene.startsWith('activity-')) {
    const sessions = [
      session('s-cost-1', 'p1', 'Flatten the message box', { status: 'idle' }),
      session('s-cost-2', 'p1', 'Rewrite the inbox layout', { status: 'working' }),
    ];
    return listed([repo], sessions, { profiles: [profile, workProfile], messages: { 's-cost-1': answer('s-cost-1') }, openIds: ['p1'], activeSession: { p1: 's-cost-1' } });
  }

  if (scene === 'memory' || scene === 'scheduled' || scene === 'outputs' || scene === 'search') {
    // IDX-1368: demo pages with several projects and chats behind them (invented content).
    const docs = project('p4', 'Docs', { lastOpenedAt: now - 3 * HOUR });
    const billing = project('p5', 'Billing', { lastOpenedAt: now - 5 * HOUR });
    const m = CAPTURE_FIXTURE.minuteMs;
    const sessions = [
      session('s1', 'p1', 'Rewrite the inbox layout', { status: 'working', lastEventAt: now - 2 * m }),
      session('s2', 'p2', 'Launch post', { kind: 'grok', profileId: 'personal', lastEventAt: now - 3 * HOUR }),
      session('s3', 'p3', 'Rate limit headers', { lastEventAt: now - 40 * m }),
      session('s4', 'p4', 'Translate the setup guide', { kind: 'gemini', lastEventAt: now - 2 * HOUR }),
      session('s5', 'p5', 'Monthly invoice report', { lastEventAt: now - DAY }),
      session('s6', 'p1', 'Screenshots of the settings pages', { lastEventAt: now - 70 * m }),
      session('s7', 'p1', 'Push the resize branch', { status: 'needs_you', lastEventAt: now - 4 * m }),
      session('s8', 'p2', 'Homepage hero with the new type scale', { status: 'working', kind: 'gemini', lastEventAt: now - 3 * m }),
      session('s9', 'p2', 'Cookie banner wording', { status: 'done', lastEventAt: now - 50 * m }),
      session('s10', 'p3', 'Retry webhooks with backoff', { status: 'error', kind: 'cursor', lastEventAt: now - 12 * m }),
      session('s11', 'p3', 'Renew the staging certificate', { status: 'done', kind: 'codex', lastEventAt: now - 80 * m }),
      session('s12', 'p4', 'Fix broken links in the guide', { status: 'working', kind: 'codex', lastEventAt: now - 6 * m }),
      session('s13', 'p5', 'Refunds for partial captures', { kind: 'kimi', lastEventAt: now - 2 * DAY }),
    ];
    return listed([repo, site, api, docs, billing], sessions, {
      messages: { s1: answer('s1') }, openIds: ['p1', 'p2', 'p3'], activeProjectId: 'p1', activeSession: { p1: 's1' },
    });
  }

  // search, palette, guide, what's new: a quiet chat behind the layer
  const quiet = session('s1', 'p1', 'Composer');
  return listed([repo, site], [quiet, session('s2', 'p2', 'Launch post', { kind: 'grok', profileId: 'personal' })], {
    messages: { s1: answer('s1') },
    openIds: ['p1', 'p2'],
    activeProjectId: 'p1',
    activeSession: { p1: 's1' },
  });
}

function windowRecord(world: World) {
  return {
    id: 'w1', kind: 'project' as const,
    bounds: { x: 0, y: 0, width: CAPTURE_FIXTURE.width, height: CAPTURE_FIXTURE.height },
    projectIds: world.openIds,
    activeProjectId: world.activeProjectId,
    layout: {
      sidebarOpen: true,
      activeSessionByProject: world.activeSession,
      rightPanel: 'closed',
      windowRole: 'detached' as const,
    },
  };
}

function handlers(scene: PageScene, world: World): Parameters<typeof createFakeHost>[0] {
  const now = Date.now();
  const liveProjects = world.projects.filter((p) => !p.archived);
  const emptyActivity = scene === 'activity-empty';
  const heavy = scene === 'activity-heavy';
  const showActivity = scene.startsWith('activity-') && !emptyActivity;
  const chatRows = heavy ? HEAVY_ROWS : CHAT_ROWS;
  // One CLI row for every chat row, so the headline dollars match the breakdown and each share is at most 100%.
  const cliRows = [activityRow('claude', 'claude', {
    costCliUsd: money(sumField(chatRows, (r) => r.costCliUsd)),
    chats: chatRows.reduce((n, r) => n + r.chats, 0),
    turns: chatRows.reduce((n, r) => n + r.turns, 0),
    out: sumField(chatRows, (r) => r.out),
    inTotal: sumField(chatRows, (r) => r.inTotal),
    durationMs: sumField(chatRows, (r) => r.durationMs),
  })];
  const accountRows = [
    activityRow('work', 'Work', { ...cliRows[0]!, key: 'work', label: 'Work', costCliUsd: money((cliRows[0]!.costCliUsd ?? 0) * 0.7), chats: Math.ceil(cliRows[0]!.chats * 0.6), turns: Math.ceil(cliRows[0]!.turns * 0.7), out: Math.round((cliRows[0]!.out ?? 0) * 0.7), inTotal: Math.round((cliRows[0]!.inTotal ?? 0) * 0.7), cacheRead: Math.round((cliRows[0]!.inTotal ?? 0) * 0.7 * 0.62) }),
    activityRow('personal', 'Personal', { ...cliRows[0]!, key: 'personal', label: 'Personal', costCliUsd: money((cliRows[0]!.costCliUsd ?? 0) * 0.3), chats: Math.floor(cliRows[0]!.chats * 0.4), turns: Math.floor(cliRows[0]!.turns * 0.3), out: Math.round((cliRows[0]!.out ?? 0) * 0.3), inTotal: Math.round((cliRows[0]!.inTotal ?? 0) * 0.3), cacheRead: Math.round((cliRows[0]!.inTotal ?? 0) * 0.3 * 0.4) }),
  ];
  return {
    'project.list': (p) => (p.includeArchived ? [...liveProjects, ...world.archivedProjects] : liveProjects),
    'session.list': (p) => {
      const all = p.includeArchived ? [...world.sessions, ...world.archivedSessions] : world.sessions.filter((s) => !s.archived);
      return p.projectId ? all.filter((s) => s.projectId === p.projectId) : all;
    },
    'session.messages': (p) => ({ messages: world.messages[p.sessionId] ?? [], pendingPermissions: world.permissions[p.sessionId] ?? [] }),
    'session.results': () => scene === 'home-board' ? [
      { sessionId: 'h-d1', projectId: 'p2', replyId: 'h-d1-a', summaryId: null, spokenSummary: 'The box is an opaque field with one hairline.', finishedAt: now - 8 * CAPTURE_FIXTURE.minuteMs, outcome: 'done' as const, files: { count: 3, add: 41, del: 12, list: [], diff: false }, workedMs: 90_000, steps: 6 },
      { sessionId: 'h-d2', projectId: 'p3', replyId: 'h-d2-a', summaryId: null, spokenSummary: 'Tests failed on the retry header.', finishedAt: now - 38 * CAPTURE_FIXTURE.minuteMs, outcome: 'failed' as const, files: { count: 1, add: 6, del: 1, list: [], diff: false }, workedMs: 40_000, steps: 3 },
      { sessionId: 'h-d3', projectId: 'p1', replyId: 'h-d3-a', summaryId: null, spokenSummary: 'Twelve pictures saved, dark and light, in the review folder.', finishedAt: now - 66 * CAPTURE_FIXTURE.minuteMs, outcome: 'done' as const, files: { count: 0, add: 0, del: 0, list: [], diff: false }, workedMs: 300_000, steps: 14 },
      { sessionId: 'h-d4', projectId: 'p5', replyId: 'h-d4-a', summaryId: null, spokenSummary: 'The October report is ready: 1,204 invoices, 3 refunds to check.', finishedAt: now - 2 * HOUR, outcome: 'done' as const, files: { count: 1, add: 88, del: 0, list: [], diff: false }, workedMs: 200_000, steps: 9 },
    ] : scene === 'inbox-many' ? [
      { sessionId: 'm-d1', projectId: 'p2', replyId: 'm-d1-a', summaryId: null, spokenSummary: 'The box is an opaque field with one hairline.', finishedAt: now - 8 * CAPTURE_FIXTURE.minuteMs, outcome: 'done' as const, files: { count: 3, add: 41, del: 12, list: [], diff: false }, workedMs: 90_000, steps: 6 },
      { sessionId: 'm-d2', projectId: 'p3', replyId: 'm-d2-a', summaryId: null, spokenSummary: 'Tests failed on the retry header.', finishedAt: now - 38 * CAPTURE_FIXTURE.minuteMs, outcome: 'failed' as const, files: { count: 1, add: 6, del: 1, list: [], diff: false }, workedMs: 40_000, steps: 3 },
    ] : scene === 'inbox' ? [
      { sessionId: 's-done', projectId: 'p2', replyId: 's-done-a', summaryId: null, spokenSummary: 'The box is an opaque field.', finishedAt: now - 8 * CAPTURE_FIXTURE.minuteMs, outcome: 'done' as const, files: { count: 2, add: 14, del: 3, list: [], diff: false }, workedMs: 90_000, steps: 4 },
      { sessionId: 's-done2', projectId: 'p1', replyId: 's-done2-a', summaryId: null, spokenSummary: 'The time stays on the row.', finishedAt: now - 25 * CAPTURE_FIXTURE.minuteMs, outcome: 'done' as const, files: { count: 1, add: 6, del: 1, list: [], diff: false }, workedMs: 40_000, steps: 2 },
    ] : [],
    'profile.list': () => world.profiles,
    'gemini.check': () => ({ found: true, auth: 'oauth', version: '0.9.0', path: '/usr/local/bin/gemini', agyFound: true, agy: { path: '/usr/local/bin/agy', version: '1.5.12', where: 'terminal', signedIn: true } }) as never,
    'limitResume.list': () => Object.values(limitWaits(world.resumeAt)),
    'attention.list': () => world.attention,
    'project.cards': () => ({ cards: world.cards, refreshing: 0 }),
    'window.list': () => [windowRecord(world) as never],
    'account.models': () => ({ models: [{ value: 'claude-opus', displayName: 'Claude Opus', isDefault: true }], source: 'cli' as const }),
    'account.usage': () => {
      if (scene === 'inbox' || scene === 'inbox-many') return [usageOf('personal', 91)];
      if (scene === 'home-board') return [usageOf('personal', 42), usageOf('work', 91), usageOf('team', 63), usageOf('spare', 100)];
      if (showActivity) return [usageOf('personal', 42), usageOf('work', 91)];
      return [];
    },
    'settings.get': () => ({ sandboxCleanupDays: 14 }) as never,
    'usage.status': () => ({ enabled: true, rows: emptyActivity ? 0 : 12, since: emptyActivity ? null : '2026-09-12' }),
    'usage.activity': (q) => activityResult(q.groupBy === 'chat' ? chatRows : q.groupBy === 'account' ? accountRows : cliRows, emptyActivity),
    // ticket 1595: the Usage tab reads the per-reply record (same rows here, plus what the record covers).
    'usage.messages.activity': (p) => ({
      ...activityResult(p.groupBy === 'chat' ? chatRows : p.groupBy === 'account' ? accountRows : cliRows, emptyActivity), previous: null,
      ledger: { from: p.from, to: p.to, firstRowAt: emptyActivity ? null : now - 90 * DAY, coveredFrom: null, coveredTo: null, notRecordedBefore: null, notReportedBy: [], planReplies: emptyActivity ? 0 : 12, meteredReplies: 0, older: null, priceVersion: 'lab', generatedAt: now, truncated: false },
    }),
    'usage.ledgerHealth': () => ({ enabled: true, rows: emptyActivity ? 0 : 12, bySource: [], byAgent: [], firstRowAt: emptyActivity ? null : now - 90 * DAY, lastLiveRowAt: null, lastFileScanAt: null, fileScanRunning: false, backfillDone: true, filesRead: 0, linesTooLong: 0, resetRows: 0, archive: { on: true, files: 0, bytes: 0, capBytes: 1, capReached: false, line: null, lastRunAt: null } }),
    'usage.resets': (p) => (p.windowId === 'seven_day' ? [
      ...[0, 1, 2, 3, 4, 5].map((i) => ({ accountId: 'work', windowId: 'seven_day', windowStart: now - (i + 2) * 7 * DAY + 3 * DAY, resetAt: now - (i + 1) * 7 * DAY + 3 * DAY, lastPercent: [96, 88, 100, 71, 93, 64][i]!, lastReadAt: now - (i + 1) * 7 * DAY + 3 * DAY - [0.1, 0.3, 0.2, 4, 0.2, 9][i]! * HOUR, readings: 40, atLeast: [4, 9].includes([0.1, 0.3, 0.2, 4, 0.2, 9][i]!), source: 'live' as const })),
      ...[0, 1, 2].map((i) => ({ accountId: 'personal', windowId: 'seven_day', windowStart: now - (i + 2) * 7 * DAY + 2 * DAY, resetAt: now - (i + 1) * 7 * DAY + 2 * DAY, lastPercent: [42, 55, 38][i]!, lastReadAt: now - (i + 1) * 7 * DAY + 2 * DAY - 0.2 * HOUR, readings: 30, atLeast: false, source: 'live' as const })),
    ] : []),
    'usage.daily': () => [],
    'time.summary': (p) => summarizeSpans(
      emptyActivity ? [] : [{ id: 't1', kind: 'focus', start: p.from + HOUR, end: p.from + 2 * HOUR, projectId: 'p1', sessionId: 's-cost-1', cli: 'claude', ticketKey: 'IDX-1192', windowId: null, basis: 'exact', cause: null, endCause: null, closedByRestart: false }],
      { from: p.from, to: p.to, now: Math.min(p.to, now), since: emptyActivity ? null : p.from, enabled: true },
    ),
    'schedule.list': () => ({
      items: emptyActivity ? [] : [
        { sessionId: 's-cost-2', projectId: 'p1', job: { key: 'j1', kind: 'cron' as const, jobId: 'job1', prompt: 'Check the build and report', recurring: true, cron: '*/30 * * * *', createdAt: now - HOUR, nextAt: now + 20 * CAPTURE_FIXTURE.minuteMs } },
        { sessionId: 's-cost-1', projectId: 'p1', job: { key: 'j2', kind: 'wakeup' as const, jobId: null, prompt: 'Look at the release notes again', recurring: false, cron: null, createdAt: now - HOUR, nextAt: now + 3 * HOUR } },
        ...(heavy ? Array.from({ length: 6 }, (_, i) => ({
          sessionId: 's-cost-1', projectId: 'p1',
          job: { key: `jh${i}`, kind: 'cron' as const, jobId: `job${i}`, prompt: `Nightly check ${i + 1}: summarise what landed`, recurring: true, cron: '0 9 * * 1-5', createdAt: now - DAY, nextAt: now + (i + 1) * HOUR },
        })) : []),
      ],
    }),
    'session.search': () => scene === 'search' ? [
      { sessionId: 's2', projectId: 'p2', messageId: 'm-search', role: 'assistant' as const, ts: now - 3 * HOUR, snippet: 'Rotate the signing certificate before the release.', matchStart: 19, matchLength: 11, matches: [[19, 11]] as [number, number][], cli: 'grok' },
      { sessionId: 's3', projectId: 'p3', messageId: 'm-search-2', role: 'user' as const, ts: now - 40 * CAPTURE_FIXTURE.minuteMs, snippet: 'Does the API still accept the old certificate after Friday?', matchStart: 34, matchLength: 11, matches: [[34, 11]] as [number, number][], cli: 'claude' },
      { sessionId: 's4', projectId: 'p4', messageId: 'm-search-3', role: 'assistant' as const, ts: now - 2 * HOUR, snippet: 'The setup guide now explains how to trust the local certificate.', matchStart: 52, matchLength: 11, matches: [[52, 11]] as [number, number][], cli: 'gemini' },
      { sessionId: 's5', projectId: 'p5', messageId: 'm-search-4', role: 'assistant' as const, ts: now - DAY, snippet: 'Payments fail when the card network certificate is pinned.', matchStart: 36, matchLength: 11, matches: [[36, 11]] as [number, number][], cli: 'claude' },
    ] : [],
    'recall.search': () => scene === 'search' ? [
      { id: 'recall-1', cli: 'claude' as const, nativeId: 'c-9', title: 'Certificate rotation', folder: '/tmp/idx-lab/website', startedAt: now - 5 * DAY, updatedAt: now - DAY, agent: false, seq: 4, role: 'user' as const, snippet: 'The signing certificate expires next week.', matches: [[12, 11]] as [number, number][], hits: 2, ts: now - DAY, repeats: [] },
      { id: 'recall-2', cli: 'codex' as const, nativeId: 'x-3', title: 'Renew the staging certificate', folder: '/tmp/idx-lab/api', startedAt: now - 9 * DAY, updatedAt: now - 8 * DAY, agent: false, seq: 2, role: 'assistant' as const, snippet: 'Staging now uses the renewed certificate.', matches: [[30, 11]] as [number, number][], hits: 1, ts: now - 8 * DAY, repeats: [] },
    ] : [],
    ...(scene === 'memory' ? memoryHandlers(now) : {}),
    ...(scene === 'scheduled' ? scheduleHandlers(now) : {}),
    ...(scene === 'outputs' ? outputHandlers(now) : {}),
  };
}

/** View and selection put back after hydration. */
export function placeFor(scene: PageScene): Partial<IdxState> {
  const activity = scene.startsWith('activity-');
  const projects = scene.startsWith('projects-');
  const view: IdxState['view'] = scene === 'inbox' || scene === 'inbox-many' || scene === 'inbox-empty' || scene === 'home-master' ? 'home'
    : scene === 'memory' || scene === 'scheduled' || scene === 'outputs' ? scene
    : scene === 'projects-tiles' ? 'tiles'
      : scene === 'archived' ? 'chats'
      : activity ? 'activity'
        : projects ? 'projects'
          : 'chat';
  const activeProjectId = scene === 'home-new' || scene === 'home-board' || scene === 'home-first' || scene === 'home-real' || scene === 'projects-empty' ? null
    : scene === 'projects-tiles' ? 'pa'
      : scene === 'projects-many' ? 'm0'
        : 'p1';
  return {
    view,
    settingsSection: 'general',
    ...(scene === 'archived' ? { chatsStartFilter: 'archived' as const } : {}),
    projectsLegacyTab: null,
    activeProjectId,
    paletteOpen: scene === 'search' || scene === 'palette',
    paletteScope: 'all',
    sidebarOpen: true,
    ...(scene === 'home-new' || scene === 'home-board' || scene === 'home-first' || scene === 'home-real' ? { homeIn: null, activeSessionByProject: {} } : {}),
    ...(scene === 'home-real' ? { draft: { model: 'claude-opus', mode: 'bypass' as const, profileId: 'personal' } } : {}),
    ...(scene === 'draft-project' ? { activeSessionByProject: { p1: null } } : {}),
  };
}

export function buildPage(scene: PageScene): { host: HostClient; store: IdxStore } {
  prepLabStorage(scene);
  // `home-master` is the Inbox world with the master lab On (same chats and numbers) plus the host answers of the master block.
  const base: PageScene = scene === 'home-master' ? 'inbox' : scene;
  const world = worldFor(base);
  // IDX-1368: demo showcase pictures (capture sets localStorage idx.labDemo=1): every project of the world sits in the sidebar.
  let demo = false;
  try { demo = localStorage.getItem('idx.labDemo') === '1'; } catch { /* default story */ }
  if (demo && world.projects.length > world.openIds.length) world.openIds = world.projects.map((p) => p.id);
  const demoNav = demo ? { nav: { ...DEFAULT_NAV, expanded: world.openIds.slice(0, 3), otherOpen: true } } : {};
  const host = createFakeHost({ ...handlers(base, world), ...(scene === 'home-master' ? homeMasterHandlers() : {}) });
  const place = placeFor(scene);
  const store = createIdxStore('w1', {
    connection: 'open',
    projects: Object.fromEntries(world.projects.map((p) => [p.id, p])),
    profiles: world.profiles,
    windowProjectIds: world.openIds,
    activeProjectId: place.activeProjectId ?? null,
    sessions: Object.fromEntries(world.sessions.map((s) => [s.id, s])),
    activeSessionByProject: place.activeSessionByProject ?? world.activeSession,
    messages: world.messages,
    permissions: world.permissions,
    attention: world.attention as never,
    ...(world.resumeAt ? { resumeAt: limitWaits(world.resumeAt) } : {}),
    projectCards: Object.fromEntries(world.cards.map((c) => [c.projectId, c])),
    sidebarOpen: true,
    ...demoNav,
    view: place.view ?? 'chat',
    ...(place.chatsStartFilter ? { chatsStartFilter: place.chatsStartFilter } : {}),
    paletteOpen: place.paletteOpen ?? false,
    paletteScope: 'all',
    ...(place.homeIn === null ? { homeIn: null } : {}),
    draft: { model: 'claude-opus', mode: 'ask', profileId: 'personal' },
  });
  return { host, store };
}

/** ticket 1587 slice 4: what the host answers for the master block on Home (invented numbers; the `inbox` world names p1 and p2). */
function homeMasterHandlers(): Parameters<typeof createFakeHost>[0] {
  return {
    'labs.get': () => ({ features: [{ id: 'master.chat', name: 'Work list', what: 'w', writes: 'w', since: '0.1.90', ships: 'on' as const, limited: { kind: 'projects' as const }, state: 'on' as const, projects: [], cap: null }] }) as never,
    'work.countsByProject': () => [
      { projectId: 'p1', open: 4, needsYou: 1, working: 2, done: 3, workingChats: [] },
      { projectId: 'p2', open: 2, needsYou: 1, working: 1, done: 1, workingChats: [] },
      { projectId: null, open: 1, needsYou: 0, working: 1, done: 0, workingChats: [] },
    ],
    'work.counts': () => ({ open: 7, needsYou: 2, done: 4 }),
    'work.list': () => [],
    'master.get': () => ({ sessionId: null }),
  };
}

/** The host's wait rows for chats set to continue at a limit reset (chat id -> reset time). */
function limitWaits(at: Record<string, number> | undefined): Record<string, LimitResume> {
  return Object.fromEntries(Object.entries(at ?? {}).map(([sessionId, t]) => [sessionId, { sessionId, projectId: 'p1', profileId: 'personal', kind: 'claude', at: t, state: 'waiting' as const, source: 'auto' as const, tries: 0, since: 0 }]));
}

/** IDX-1368: the Memory page of someone who uses several agents (invented notes). */
function memoryHandlers(now: number): Parameters<typeof createFakeHost>[0] {
  const item = (id: string, text: string, over: Partial<AppMemoryItem> = {}): AppMemoryItem => ({
    id, text, scope: 'you', projectId: null, sourceSessionId: null, sourceMessageId: null, sourceTitle: null, sourceAgent: null,
    createdAt: now - DAY, updatedAt: now - DAY, enabled: true, agents: 'all', origin: 'manual', kind: 'note', ...over,
  });
  const you = [
    item('mem-1', 'Write in short, plain sentences. No jargon in anything a customer reads.', { origin: 'remember', sourceTitle: 'Launch post', sourceAgent: 'Grok', sourceSessionId: 's2', createdAt: now - 3 * DAY }),
    item('mem-2', 'Run the tests before saying a change is done, and paste the result.', { kind: 'decision', createdAt: now - 6 * DAY }),
    item('mem-3', 'Use pnpm, never npm, in every project.', { origin: 'import', sourceAgent: 'Claude', createdAt: now - 9 * DAY }),
    item('mem-4', 'Dates in the UI read like "21 Nov", never 2026-11-21.', { origin: 'suggestion', sourceTitle: 'Screenshots of the settings pages', sourceAgent: 'Claude', sourceSessionId: 's6', createdAt: now - 2 * HOUR }),
    item('mem-5', 'Ask before pushing to a shared branch.', { kind: 'decision', agents: ['claude', 'codex', 'gemini'], createdAt: now - 12 * DAY }),
  ];
  const project = [
    item('mem-p1', 'The API returns money as whole cents. Never use floats for amounts.', { scope: 'project', projectId: 'p1', kind: 'decision', origin: 'remember', sourceTitle: 'Monthly invoice report', sourceAgent: 'Claude', sourceSessionId: 's5' }),
    item('mem-p2', 'Screens are checked at 1440 and 2560 wide, dark and light.', { scope: 'project', projectId: 'p1', createdAt: now - 4 * DAY }),
    item('mem-p3', 'The release branch is cut every Friday at noon.', { scope: 'project', projectId: 'p1', origin: 'suggestion', sourceAgent: 'Gemini', createdAt: now - 5 * DAY }),
  ];
  return {
    'memory.page': (p) => ({
      items: p.scope === 'project' ? project : you,
      instructions: p.scope === 'project'
        ? [{ scope: 'project' as const, path: '~/code/repo/CLAUDE.md', bytes: 6_240, readable: true, reason: null }, { scope: 'project' as const, path: '~/code/repo/AGENTS.md', bytes: 2_180, readable: true, reason: null }]
        : [{ scope: 'you' as const, path: '~/.claude/CLAUDE.md', bytes: 4_812, readable: true, reason: null }, { scope: 'you' as const, path: '~/.gemini/GEMINI.md', bytes: 1_204, readable: true, reason: null }],
      imports: [],
      error: null,
    }),
    'memory.pending': () => ({ suggestions: [{ id: 'sug-1', text: 'Keep pull requests under 400 changed lines.', kind: 'note' as const }] }),
  };
}

/** IDX-1368: scheduled work with a daily check, a weekday lead run, a try run, a paused one and recent runs. */
function scheduleHandlers(now: number): Parameters<typeof createFakeHost>[0] {
  const base = {
    profileId: 'personal', permissionMode: 'ask' as const, allowWithoutAsking: false, where: 'new' as const, sessionId: null,
    skipIfRunning: true, stopAfterMinutes: 30, pauseNearLimit: true, catchUp: true, tryCount: null, workerCount: null,
    paused: false, pauseReason: null, pausedBy: null, createdAt: now - 7 * DAY, updatedAt: now - DAY, needsYou: false,
  };
  const items: ScheduleItem[] = [
    { ...base, id: 'sc-1', projectId: 'p1', kind: 'claude', prompt: 'Run the full test suite and open a short report of anything that fails.', cadence: { kind: 'daily', hour: 7, minute: 30 }, shape: 'one', nextAt: now + 14 * HOUR },
    { ...base, id: 'sc-2', projectId: 'p3', kind: 'claude', prompt: 'Check the open issues labelled bug, fix the two smallest, and bring the changes back for review.', cadence: { kind: 'weekdays', hour: 9, minute: 0 }, shape: 'lead', workerCount: 3, nextAt: now + 16 * HOUR },
    { ...base, id: 'sc-3', projectId: 'p2', kind: 'gemini', prompt: 'Write three headline options for the weekly changelog post.', cadence: { kind: 'cron', expr: '0 16 * * 5' }, shape: 'try', tryCount: 3, nextAt: now + 3 * DAY },
    { ...base, id: 'sc-4', projectId: 'p5', kind: 'codex', prompt: 'Summarise failed card payments since the last run.', cadence: { kind: 'hours', every: 6 }, shape: 'one', nextAt: now + 2 * HOUR, needsYou: true },
    { ...base, id: 'sc-5', projectId: 'p4', kind: 'claude', prompt: 'Check every link in the docs and list the broken ones.', cadence: { kind: 'daily', hour: 22, minute: 0 }, shape: 'one', paused: true, pausedBy: 'limit', pauseReason: 'Paused near the usage limit. Starts again at the reset.', nextAt: null },
  ];
  const runs: ScheduleRun[] = [
    { id: 'run-1', scheduleId: 'sc-1', startedAt: now - 10 * HOUR, finishedAt: now - 10 * HOUR + 7 * 60_000, state: 'done', reason: null, sessionIds: ['s1'] },
    { id: 'run-2', scheduleId: 'sc-4', startedAt: now - 4 * HOUR, finishedAt: now - 4 * HOUR + 3 * 60_000, state: 'needs_you', reason: 'Waiting for your answer in the chat.', sessionIds: ['s5'] },
    { id: 'run-3', scheduleId: 'sc-2', startedAt: now - 8 * HOUR, finishedAt: now - 8 * HOUR + 26 * 60_000, state: 'done', reason: null, sessionIds: ['s3'] },
    { id: 'run-4', scheduleId: 'sc-5', startedAt: now - DAY, finishedAt: null, state: 'skipped', reason: 'Skipped: the account was near its limit.', sessionIds: [] },
  ];
  return { 'schedules.list': () => ({ items, runs, tryN: true, lead: true }) };
}

/** IDX-1368: files agents made, across projects. */
function outputHandlers(now: number): Parameters<typeof createFakeHost>[0] {
  const m = CAPTURE_FIXTURE.minuteMs;
  const out = (id: string, sessionId: string, projectId: string, chatTitle: string, name: string, kind: OutputFile['kind'], bytes: number, ago: number): OutputFile => ({ id, sessionId, projectId, chatTitle, name, kind, bytes, createdAt: now - ago, sourceGone: false });
  const files = [
    out('o1', 's5', 'p5', 'Monthly invoice report', 'october-invoices.md', 'markdown', 18_400, 2 * HOUR),
    out('o2', 's6', 'p1', 'Screenshots of the settings pages', 'settings-dark.png', 'image', 412_000, 70 * m),
    out('o3', 's6', 'p1', 'Screenshots of the settings pages', 'settings-light.png', 'image', 398_000, 69 * m),
    out('o4', 's2', 'p2', 'Launch post', 'launch-post-draft.html', 'html', 9_800, 3 * HOUR),
    out('o5', 's3', 'p3', 'Rate limit headers', 'rate-limits.pdf', 'pdf', 142_000, 40 * m),
    out('o6', 's4', 'p4', 'Translate the setup guide', 'setup-guide-de.md', 'markdown', 22_100, 2 * HOUR),
    out('o7', 's1', 'p1', 'Rewrite the inbox layout', 'inbox-notes.md', 'markdown', 3_200, 12 * m),
    out('o8', 's5', 'p5', 'Monthly invoice report', 'refunds-to-check.docx', 'document', 31_000, 2 * HOUR),
  ];
  return {
    'output.list': () => files,
    'output.preview': (p) => ({ id: p.id, kind: 'markdown' as const, name: 'october-invoices.md', sourceGone: false, text: '# October invoices\n\n1,204 invoices sent. 3 refunds to check.\n\n| Plan | Invoices | Total |\n|---|---|---|\n| Team | 812 | $48,720 |\n| Solo | 392 | $7,840 |\n' }),
  };
}
