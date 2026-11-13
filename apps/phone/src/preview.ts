import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import type { Connection } from './connection';
import { NO_SAFETY, usePhone } from './store';
import { applyTheme, useV2, type ThemeChoice } from './v2';

/**
 * IDX-1037 / IDX-1193: a capture-only boot. `?preview=<scene>&theme=dark|light`
 * paints a real screen with a fixed Mac answer. It never opens a socket and never reads a real conversation.
 *
 * Scenes: pair, inbox-empty, inbox-many, inbox-mixed (and the solo `needs` card), chat, chat-streaming,
 * chat-stopped, chat-error, steps (every tool verb), approve-low, approve-medium, approve-high, question,
 * plan, sheet, settings and its sub-screens (alerts, alerts-on, usage), offline, asleep, update.
 */
const NOW = Date.now();

const project = { id: 'p1', name: 'Phone', path: '/work/phone', kind: 'folder', archived: false, lastOpenedAt: NOW - 3_600_000, quick: false };
const marketing = { id: 'p2', name: 'Marketing site', path: '/work/marketing', kind: 'folder', archived: false, lastOpenedAt: NOW - 7_200_000, quick: false };
const session = (id: string, title: string, status: string, over: Record<string, unknown> = {}) => ({
  id, projectId: 'p1', profileId: 'a', kind: 'claude', title, status, createdAt: NOW - 86_400_000, updatedAt: NOW - 120_000,
  lastEventAt: NOW - 90_000, pinned: false, archived: false, preview: '', permissionMode: 'ask', model: 'claude-opus-4-5', ...over,
});

const perm = (id: string, sessionId: string, level: 'safe' | 'caution' | 'serious' | null, over: Record<string, unknown> = {}) => ({
  id, sessionId, tool: 'Bash', ts: NOW - 60_000, title: 'Run the inbox checks', displayName: 'Bash',
  description: 'pnpm --filter @idx/phone test', input: { command: 'pnpm --filter @idx/phone test' },
  ...(level ? { risk: { level, reason: level === 'serious' ? 'This drops every table on the production database.' : level === 'caution' ? 'This rewrites the inbox styles.' : 'This only reads the test output.' } } : {}),
  ...over,
});

const serious = perm('perm-1', 'ship', 'serious', { title: 'Delete the production database', description: 'dropdb prod', input: { command: 'dropdb prod' } });
const low = perm('perm-low', 'low', 'safe', { title: 'Read the inbox tests', description: 'pnpm test', input: { command: 'pnpm test' } });
const medium = perm('perm-med', 'med', 'caution', { title: 'Rewrite the inbox styles', description: 'apply the phone patch', input: { command: 'git apply inbox.patch' } });
const high = perm('perm-high', 'high', 'serious', { title: 'Delete the production database', description: 'dropdb prod', input: { command: 'dropdb prod' } });
const question = perm('perm-q', 'ask', null, {
  tool: 'AskUserQuestion', isQuestion: true, title: 'Which crop should the hero use?', displayName: 'Ask', description: '',
  input: { questions: [{ question: 'Which crop should the hero use?', header: 'Crop', multiSelect: false, options: [{ label: 'Centre', description: 'Always the middle' }, { label: 'Face aware', description: 'Keep the face inside the frame' }, { label: 'Top' }] }] },
});
const planPerm = perm('perm-plan', 'plan', null, {
  tool: 'ExitPlanMode', title: 'Crop the hero, then re-run the checks', displayName: 'Exit plan', description: '',
  input: { plan: '1. Crop the hero so the face stays inside the frame.\n2. Re-run the phone checks.\n3. Leave the copy alone.' },
});

/** Every tool verb the phone knows how to name, in one transcript. */
const TOOL_STEPS: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
  ['Bash', { command: 'pnpm test' }],
  ['Read', { file_path: 'apps/phone/src/screens/Home.tsx' }],
  ['Edit', { file_path: 'apps/phone/src/styles.css' }],
  ['MultiEdit', { file_path: 'apps/phone/src/preview.ts' }],
  ['Write', { file_path: 'apps/phone/src/steps.ts' }],
  ['NotebookEdit', { notebook_path: 'notes/inbox.ipynb' }],
  ['Grep', { pattern: 'safe-area' }],
  ['Glob', { pattern: 'apps/phone/src/*.tsx' }],
  ['WebFetch', { url: 'https://example.test/inbox' }],
  ['WebSearch', { query: 'phone inbox empty state' }],
  ['Task', { description: 'Check the empty inbox' }],
  ['Agent', { description: 'Review the approval cards' }],
  ['TodoWrite', {}],
  ['ExitPlanMode', {}],
];

export const PREVIEW_SCENES = [
  'needs', 'quiet', 'inbox-empty', 'inbox-many', 'inbox-mixed', 'running', 'error', 'search',
  'offline', 'asleep', 'pair', 'queued', 'update',
  'projects', 'folder', 'project', 'new-project',
  'chat', 'tools', 'mode', 'steps', 'chat-streaming', 'chat-stopped', 'chat-error',
  'approve-low', 'approve-medium', 'approve-high', 'question', 'plan',
  'sheet', 'bypass', 'changes',
  'settings', 'settings-offline', 'alerts', 'alerts-on', 'usage',
] as const;
export type PreviewScene = (typeof PREVIEW_SCENES)[number];

const CHAT_SCENES = new Set<string>([
  'chat', 'tools', 'mode', 'queued', 'steps', 'chat-streaming', 'chat-stopped', 'chat-error',
  'approve-low', 'approve-medium', 'approve-high', 'question', 'plan', 'changes',
]);

/** The hash a scene opens on. Capture reads this; a normal visit never calls it. */
export function previewHash(name: string): string {
  if (name === 'settings' || name === 'settings-offline') return '#/settings';
  if (name === 'alerts' || name === 'alerts-on') return '#/alerts';
  if (name === 'usage') return '#/usage';
  if (name === 'projects' || name === 'folder') return '#/projects';
  if (name === 'project') return '#/p/p1';
  if (name === 'new-project') return '#/new-project';
  if (name === 'changes') return '#/c/ship/changes/sum';
  if (name === 'bypass' || name === 'sheet') return '#/new-chat';
  if (CHAT_SCENES.has(name)) return '#/c/ship';
  return '#/';
}

let sceneName = 'needs';

const profile = { id: 'a', label: 'Work', provider: 'claude', kind: 'claude-subscription' };

function attn(sessionId: string, kind: string, since: number) {
  return { sessionId, projectId: 'p1', kind, since };
}

function manyResults(): unknown[] {
  const line = (sessionId: string, spokenSummary: string, failed = false) => ({
    sessionId, projectId: sessionId === 'd2' || sessionId === 'd4' ? 'p2' : 'p1', replyId: sessionId, summaryId: sessionId,
    spokenSummary, finishedAt: NOW - 20 * 60_000, outcome: failed ? 'failed' : 'done',
    files: { count: failed ? 0 : 1, add: 4, del: 1, diff: !failed, list: [] },
    workedMs: 20_000, steps: 2,
  });
  return [
    line('d1', 'The crop keeps the face inside the frame.'),
    line('d2', 'The helper is in place.'),
    line('d3', 'The draft is ready to send.'),
    line('d4', 'The sitemap test still fails.', true),
    line('d5', 'Notes for 0.1.85.'),
    line('d6', 'One place for the rules.'),
  ];
}

function manySessions(): Record<string, ReturnType<typeof session>> {
  const titles = [
    ['d1', 'Hero image crop', 'idle', { preview: 'The crop keeps the face inside the frame.', lastEventAt: NOW - 15 * 60_000 }],
    ['d2', 'Add an is_sorted helper', 'idle', { preview: 'The helper is in place.', lastEventAt: NOW - 16 * 60_000, projectId: 'p2' }],
    ['d3', 'Draft the follow-up email', 'idle', { preview: 'The draft is ready to send.', lastEventAt: NOW - 51 * 60_000 }],
    ['d4', 'Fix the flaky sitemap test', 'error', { preview: 'The sitemap test still fails.', lastEventAt: NOW - 2 * 3_600_000, projectId: 'p2' }],
    ['d5', 'Write the release notes', 'idle', { preview: 'Notes for 0.1.85.', lastEventAt: NOW - 3 * 3_600_000 }],
    ['d6', 'Move the approval rules', 'idle', { preview: 'One place for the rules.', lastEventAt: NOW - 5 * 3_600_000 }],
  ] as const;
  return {
    run: session('run', 'Summarise yesterday’s interviews', 'working', { preview: 'Grouping the themes from the notes.', lastEventAt: NOW - 9 * 60_000 }),
    ...Object.fromEntries(titles.map(([id, title, status, over]) => [id, session(id, title, status, over)])),
  };
}

function sceneOf(name: string) {
  const base = {
    conn: 'online' as const, projects: [project, marketing], profiles: [profile],
    snoozes: [], chats: {}, safety: NO_SAFETY, results: {}, catchUp: [], loadedAt: NOW, loadFailed: null, fromCache: false, lastOnlineAt: NOW, waiting: {},
    sessions: {} as Record<string, ReturnType<typeof session>>, attention: [] as ReturnType<typeof attn>[],
  };
  if (name === 'quiet' || name === 'inbox-empty') return { ...base, sessions: {}, attention: [] };
  if (name === 'projects') return { ...base, projects: [], sessions: {}, attention: [] };
  if (name === 'folder' || name === 'project' || name === 'search') return {
    ...base,
    sessions: {
      ship: session('ship', 'Ship the phone inbox', 'idle', { preview: 'The suite finished.' }),
      run: session('run', 'Empty states', 'idle', { preview: 'Nothing is waiting in this one.', lastEventAt: NOW - 3_600_000 }),
    },
    attention: [],
  };
  if (name === 'error') return { ...base, sessions: {}, attention: [], loadedAt: null, loadFailed: 'The Mac did not answer.' };
  if (name === 'offline') return { ...base, conn: 'offline' as const, sessions: {}, attention: [], loadedAt: null, lastOnlineAt: null };
  if (name === 'asleep') return {
    ...base, conn: 'offline' as const, fromCache: true, loadedAt: NOW - 21 * 60_000, lastOnlineAt: NOW - 21 * 60_000,
    sessions: { ship: session('ship', 'Ship the phone inbox', 'idle', { preview: 'The suite finished.', lastEventAt: NOW - 40 * 60_000 }) },
    attention: [],
  };
  if (name === 'pair') return { ...base, conn: 'unpaired' as const, sessions: {}, attention: [] };
  if (name === 'queued') return { ...base, conn: 'offline' as const, sessions: { ship: session('ship', 'Ship the phone inbox', 'idle') }, attention: [] };
  if (name === 'settings-offline') return { ...base, conn: 'offline' as const, lastOnlineAt: NOW - 18 * 60_000, sessions: {}, attention: [] };
  if (name === 'running') return {
    ...base,
    sessions: { run: session('run', 'Ship the phone inbox', 'working', { preview: 'Folding the tool steps and checking the empty states.', lastEventAt: NOW - 120_000 }) },
    attention: [],
  };
  if (name === 'inbox-many') return {
    ...base,
    sessions: manySessions(),
    attention: [{ sessionId: 'd1', projectId: 'p1', kind: 'done', since: NOW - 15 * 60_000 }],
  };
  if (name === 'inbox-mixed') return {
    ...base,
    sessions: {
      low: session('low', 'Read the inbox tests', 'needs_you', { lastEventAt: NOW - 8 * 60_000 }),
      med: session('med', 'Rewrite the inbox styles', 'needs_you', { lastEventAt: NOW - 6 * 60_000 }),
      high: session('high', 'Delete the production database', 'needs_you', { lastEventAt: NOW - 11 * 60_000 }),
      ask: session('ask', 'Which crop should the hero use?', 'needs_you', { lastEventAt: NOW - 4 * 60_000 }),
    },
    attention: [
      attn('low', 'permission', NOW - 8 * 60_000),
      attn('med', 'permission', NOW - 6 * 60_000),
      attn('high', 'permission', NOW - 11 * 60_000),
      attn('ask', 'question', NOW - 4 * 60_000),
    ],
    waiting: { low, med: medium, high, ask: question },
  };
  if (CHAT_SCENES.has(name)) {
    const status = name === 'chat-streaming' ? 'working' : name === 'chat-error' ? 'error' : name.startsWith('approve-') || name === 'question' || name === 'plan' ? 'needs_you' : 'idle';
    const mode = name === 'mode' ? 'bypass' : 'ask';
    return {
      ...base,
      sessions: {
        ship: session('ship', 'Ship the phone inbox', status, { preview: 'The suite finished.', permissionMode: mode }),
        older: session('older', 'Empty states', 'idle', { preview: 'Nothing is waiting in this one.', lastEventAt: NOW - 86_400_000 }),
      },
      attention: status === 'needs_you' ? [attn('ship', name === 'question' ? 'question' : 'permission', NOW - 4 * 60_000)] : status === 'error' ? [attn('ship', 'error', NOW - 2 * 60_000)] : [],
    };
  }
  return {
    ...base,
    sessions: { ship: session('ship', 'Ship the phone inbox', 'needs_you') },
    attention: [attn('ship', 'permission', NOW - 4 * 60_000)],
    waiting: { ship: serious },
  };
}

function pendingFor(id: string): unknown[] {
  if (sceneName === 'inbox-mixed') {
    const row: Record<string, unknown> = { low, med: medium, high, ask: question };
    return row[id] ? [row[id]] : [];
  }
  if (id !== 'ship') return [];
  if (sceneName === 'approve-low') return [{ ...low, sessionId: 'ship' }];
  if (sceneName === 'approve-medium') return [{ ...medium, sessionId: 'ship' }];
  if (sceneName === 'approve-high' || sceneName === 'needs') return [serious];
  if (sceneName === 'question') return [{ ...question, sessionId: 'ship' }];
  if (sceneName === 'plan') return [{ ...planPerm, sessionId: 'ship' }];
  return [];
}

const answer = [
  'The suite finished. Three files changed in the phone inbox.',
  '',
  '```ts',
  'export function card(n: number) {',
  "  return n === 1 ? 'one card' : `${n} cards`;",
  '}',
  '```',
  '',
  '- Deny stays on the left',
  '- Allow stays ink',
].join('\n');

function messagesFor(id: string): unknown[] {
  if (id !== 'ship' && id !== 'run') return [];
  if (sceneName === 'steps') {
    return [
      { id: 'u1', role: 'user', ts: NOW - 600_000, parts: [{ type: 'text', text: 'Show every kind of step, including one that failed.' }] },
      {
        id: 'fail-m', role: 'assistant', ts: NOW - 560_000, parts: [
          { type: 'tool_use', id: 'fail', name: 'Bash', input: { command: 'pnpm test inbox' } },
        ],
      },
      { id: 'fail-r', role: 'tool', ts: NOW - 550_000, parts: [{ type: 'tool_result', id: 'fail', isError: true, output: 'FAIL inbox.test.ts > empty state\nExpected a title, got nothing' }] },
      {
        id: 'a1', role: 'assistant', ts: NOW - 500_000, parts: [
          ...TOOL_STEPS.map(([name, input], i) => ({ type: 'tool_use', id: `t${i}`, name, input })),
          { type: 'text', text: 'Each step is named from the tool and the file, command or query it used.' },
          { type: 'files_changed', files: ['apps/phone/src/screens/Home.tsx'] },
          { type: 'worked', durationMs: 48_000, toolCount: TOOL_STEPS.length },
          { type: 'notice', kind: 'info', title: 'The answer is ready to read.' },
        ],
      },
    ];
  }
  if (sceneName === 'chat-streaming') {
    return [{ id: 'u1', role: 'user', ts: NOW - 60_000, parts: [{ type: 'text', text: 'Keep the decision on one card.' }] }];
  }
  if (sceneName === 'chat-stopped') {
    return [
      { id: 'u1', role: 'user', ts: NOW - 120_000, parts: [{ type: 'text', text: 'Ship the inbox. Keep the decision on one card.' }] },
      { id: 'a1', role: 'assistant', ts: NOW - 90_000, parts: [{ type: 'text', text: 'The suite finished three files, then stopped before the notes.' }] },
      { id: 's1', role: 'system', ts: NOW - 60_000, parts: [{ type: 'notice', kind: 'stopped', title: 'Stopped by you' }] },
    ];
  }
  if (sceneName === 'chat-error') {
    return [
      { id: 'u1', role: 'user', ts: NOW - 120_000, parts: [{ type: 'text', text: 'Ship the inbox. Keep the decision on one card.' }] },
      { id: 'a1', role: 'assistant', ts: NOW - 90_000, parts: [{ type: 'text', text: 'The checks did not finish.' }] },
      { id: 'e1', role: 'system', ts: NOW - 60_000, parts: [{ type: 'notice', kind: 'info', tone: 'error', title: PHONE_WORDS.state.failed }] },
    ];
  }
  if (sceneName.startsWith('approve-') || sceneName === 'question' || sceneName === 'plan') {
    return [
      { id: 'u1', role: 'user', ts: NOW - 120_000, parts: [{ type: 'text', text: 'Ship the inbox. Keep the decision on one card.' }] },
      { id: 'a1', role: 'assistant', ts: NOW - 90_000, parts: [{ type: 'text', text: 'I need a decision before I go on.' }] },
    ];
  }
  return [
    { id: 'u1', role: 'user', ts: NOW - 600_000, parts: [{ type: 'text', text: 'Ship the inbox. Keep the decision on one card.' }] },
    { id: 'a1', role: 'assistant', ts: NOW - 500_000, parts: [
      { type: 'tool_use', id: 't1', name: 'Edit', input: { file_path: 'apps/phone/src/screens/Home.tsx' } },
      { type: 'tool_use', id: 't2', name: 'Edit', input: { file_path: 'apps/phone/src/styles.css' } },
      { type: 'tool_use', id: 't3', name: 'Bash', input: { command: 'pnpm test' } },
      { type: 'text', text: answer },
    ] },
  ];
}

function resultFor(id: string): unknown {
  if (id !== 'ship') return null;
  if (sceneName === 'chat-error') {
    return {
      sessionId: 'ship', projectId: 'p1', replyId: 'a1', summaryId: 'sum', spokenSummary: null,
      finishedAt: NOW - 60_000, outcome: 'failed',
      files: { count: 0, add: 0, del: 0, diff: false, list: [] },
      workedMs: 12_000, steps: 1,
      detail: { happened: [], why: [], notDone: ['The checks did not finish.'], question: null, checks: [] },
    };
  }
  if (sceneName !== 'chat' && sceneName !== 'tools' && sceneName !== 'mode') return null;
  return {
    sessionId: 'ship', projectId: 'p1', replyId: 'a1', summaryId: 'sum', spokenSummary: null,
    finishedAt: NOW - 400_000, outcome: 'done',
    files: {
      count: 2, add: 12, del: 3, diff: true,
      list: [
        { path: 'apps/phone/src/screens/Home.tsx', add: 8, del: 2 },
        { path: 'apps/phone/src/styles.css', add: 4, del: 1 },
      ],
    },
    workedMs: 48_000, steps: 3,
  };
}

const ALERT_KINDS = { approval: true, finished: true, failed: true, stopped: true, supervisor: true, limit: true, bypass: false };

export function previewCall(method: string, params: unknown): unknown {
  const p = (params ?? {}) as { limit?: number; id?: string; sessionId?: string };
  if (method === 'session.messages') {
    const id = p.id ?? '';
    if ((p.limit ?? 0) <= 1) return { messages: [], pendingPermissions: pendingFor(id) };
    return { messages: messagesFor(id), pendingPermissions: pendingFor(id) };
  }
  if (method === 'session.results') return sceneName === 'inbox-many' ? manyResults() : [];
  if (method === 'session.result') return resultFor(p.id ?? '');
  if (method === 'session.diff') {
    return [{
      path: 'apps/phone/src/screens/Home.tsx', add: 2, del: 1, kind: 'text',
      patch: '@@ -1,3 +1,4 @@\n import { Home } from "./Home";\n-const old = 1;\n+const next = 2;\n+const kept = true;\n',
    }];
  }
  if (method === 'safety.get' || method === 'pr.checks' || method === 'pr.status') return null;
  if (method === 'labs.get') return { features: [] };
  if (method === 'host.info' || method === 'phone.hello' || method === 'host.version') return { version: '0.1.85', protocol: 12 };
  if (method === 'phone.alerts.get') {
    const on = sceneName === 'alerts-on';
    return { deviceId: 'self', publicKey: 'preview-key', subscribed: on, channels: on ? ['webpush'] : [], enabled: on, kinds: ALERT_KINDS, custom: on };
  }
  if (method === 'account.usage') {
    return [{ accountId: 'a', windows: [{ id: 'five_hour', percent: 42, resetsAt: NOW + 3_600_000 }, { id: 'seven_day', percent: 81, resetsAt: NOW + 3 * 86_400_000 }], updatedAt: NOW }];
  }
  if (method === 'account.models') {
    return { models: [{ value: 'opus', displayName: 'Opus', isDefault: true }, { value: 'sonnet', displayName: 'Sonnet' }, { value: 'haiku', displayName: 'Haiku' }], source: 'cli' };
  }
  if (method === 'phone.folders') {
    return [
      { path: '/work/phone', name: 'phone', parent: 'work', git: true, modifiedAt: NOW - 3_600_000 },
      { path: '/work/marketing', name: 'marketing', parent: 'work', git: false, modifiedAt: NOW - 26 * 3_600_000 },
    ];
  }
  return {};
}

export function previewConnection(): Connection {
  return {
    state: 'online',
    start() { /* capture never dials the Mac */ },
    stop() { /* nothing was opened */ },
    async resume() { /* already seeded */ },
    onState() { return () => undefined; },
    onOnline() { return () => undefined; },
    on() { return () => undefined; },
    async call(method: string, params: unknown) { return previewCall(method, params); },
  } as unknown as Connection;
}

/** After the chat screen replaces the thread, put the live sentence back. Capture only. */
function keepStreaming(): void {
  const live = 'The decision stays on one card, with Deny on the left.';
  const apply = () => {
    const s = usePhone.getState();
    const c = s.chats.ship;
    if (!c?.loaded || c.streaming.live === live) return;
    usePhone.setState({ chats: { ...s.chats, ship: { ...c, streaming: { live } } } });
  };
  const unsub = usePhone.subscribe(apply);
  window.setTimeout(() => unsub(), 4_000);
}

/** Reads `?preview=` and paints that scene. Returns false when this is a normal visit. */
export function bootPreview(): boolean {
  const q = new URLSearchParams(window.location.search);
  const name = q.get('preview');
  if (!name) return false;
  sceneName = name;
  const theme = q.get('theme');
  const choice: ThemeChoice = theme === 'light' || theme === 'dark' ? theme : 'dark';
  applyTheme(choice);
  const root = document.documentElement;
  root.dataset.preview = name;
  // A desktop capture must stay at the designed size. The phone's own text-size zoom would change the width.
  (root.style as CSSStyleDeclaration & { zoom: string }).zoom = '';
  root.style.removeProperty('--text-zoom');
  try { window.localStorage.clear(); } catch { /* private mode */ }
  useV2.setState({ on: true, checked: true, theme: choice, host: { version: '0.1.85', protocol: 12 }, usage: null, usageAt: null, models: {} });
  if (name === 'queued') window.localStorage.setItem('idx.phone.outbox', JSON.stringify({ ship: ['Ship the inbox once the Mac is back.'] }));
  const seeded = sceneOf(name);
  usePhone.setState(seeded as unknown as Partial<ReturnType<typeof usePhone.getState>>);
  root.dataset.conn = seeded.conn;
  if (name === 'chat-streaming') keepStreaming();
  const hash = previewHash(name);
  if (window.location.hash !== hash) window.location.hash = hash;
  return true;
}
