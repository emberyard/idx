import { CAPTURE_FIXTURE, PERMISSION_ANSWER } from '#config';
import type { Activity, HostClient, Message, Part, Permission, Profile, Session } from '../src/host/rpc';
import type { IdxStore } from '../src/store/store';
import { createIdxStore } from '../src/store/store';
import { foldMemory } from '../src/store/foldMemory';
import { createFakeHost } from '../src/test/fakeHost';
import { makeMessage, makePermission, makeProfile, makeProject, makeSession, textPart } from '../src/test/fixtures';
import { usePrefs } from '../src/theme/prefs';

/** Chat-thread scenes. Question cards and MCP forms already have their own scenes. */
export const THREAD_SCENES = [
  'long-answer', 'tools-closed-run', 'tools-closed-rest', 'tools-open-run', 'tools-open-rest',
  'diffs', 'errors', 'retry', 'stopped', 'resumed', 'queued', 'attachments', 'plan',
  'cli-marks', 'long-chat', 'narrow', 'wide',
] as const;
export type ThreadScene = (typeof THREAD_SCENES)[number];

export const isThreadScene = (scene: string): scene is ThreadScene => (THREAD_SCENES as readonly string[]).includes(scene);

const TOP = new Set<ThreadScene>([
  'long-answer', 'tools-closed-run', 'tools-closed-rest', 'tools-open-run', 'tools-open-rest',
  'diffs', 'long-chat', 'narrow', 'wide',
]);

/** `top` scrolls the transcript to the start after the app lands on the latest row. */
export const threadFocus = (scene: ThreadScene): string | undefined => (TOP.has(scene) ? 'top' : undefined);

const ROOT = '/private/tmp/idx-lab/repo';
const RICH = [
  'The box is flat. The time stays on the row.',
  '',
  '- No shadow on the field',
  '- The time stays on the row',
  '- The field stays opaque',
  '',
  '1. Remove the shadow.',
  '2. Keep the time on the row.',
  '3. Leave the field opaque.',
  '',
  '| Piece | Size |',
  '| --- | ---: |',
  '| Shadow | 0 |',
  '| Time | 14 |',
  '| Field | 36 |',
  '',
  '```ts',
  "export const box = { shadow: 'none', time: 'row' };",
  '```',
  '',
  'The area of the field is A = πr².',
  '',
  '```math',
  'A = \\pi r^2',
  '```',
  '',
  '![Layout sketch](/lab-sample.svg)',
].join('\n');

const BEFORE = ['const box = {', "  shadow: '0 1px 2px',", "  time: 'inside',", "  fill: 'glass',", '};'].join('\n');
const AFTER = ['const box = {', "  shadow: 'none',", "  time: 'row',", "  fill: 'opaque',", '};'].join('\n');
const HOOK = 'PreToolUse:Bash hook error: [require_subtask.sh]: Refused until a subtask exists.';
const RETRIED = '<tool_use_error>Read failed due to the following issue: file is missing</tool_use_error>';
const PLAN = ['# Flatten the composer', '', '1. Remove the shadow.', '2. Keep the time on the row.', '3. Leave the field opaque.'].join('\n');

const OPEN_DETAIL = new Set<ThreadScene>(['tools-open-run', 'tools-open-rest', 'diffs', 'errors']);
const CLOSED_WORK = new Set<ThreadScene>(['tools-closed-run', 'tools-closed-rest']);

function tool(id: string, name: string, input: Record<string, unknown>, output: string | null, isError = false, images?: { path: string; mime: string }[]): Part[] {
  const use: Part = { type: 'tool_use', id, name, input };
  if (output === null) return [use];
  const result: Part = { type: 'tool_result', id, output, isError, ...(images ? { images } : {}) };
  return [use, result];
}

function runTools(withImage: boolean): Part[] {
  return [
    ...tool('tb', 'Bash', { command: 'pnpm test', description: 'Run the tests' }, 'Tests passed'),
    ...tool('tr', 'Read', { file_path: 'src/composer/Composer.tsx', offset: 10, limit: 4 }, '    10→export function Composer() {\n    11→  return null;\n', false, withImage ? [{ path: 'design/sketch.svg', mime: 'image/svg+xml' }] : undefined),
    ...tool('tg', 'Grep', { pattern: 'shadow', path: 'src/composer', glob: '*.tsx' }, 'src/composer/Composer.tsx:12:const box = { shadow: \'none\' };\nsrc/composer/Field.tsx:4:time stays on the row'),
    ...tool('tgl', 'Glob', { pattern: 'src/composer/**/*.tsx' }, 'src/composer/Composer.tsx\nsrc/composer/Field.tsx'),
    ...tool('tw', 'WebSearch', { query: 'composer field' }, 'Composer field\n\nLinks: [{"title":"Composer field","url":"https://example.com/composer"}]'),
    ...tool('tf', 'WebFetch', { url: 'https://example.com/composer', prompt: 'What does the field do?' }, 'The field is one opaque box.'),
  ];
}

function restTools(now: number): Part[] {
  const task: Part = {
    type: 'task', taskId: 'task-1', toolUseId: 'tag', taskType: 'local_agent', subagentType: 'Explore',
    description: 'Look through the composer', status: 'completed', background: false, startedAt: now,
  };
  return [
    ...tool('te', 'Edit', { file_path: 'src/composer/Composer.tsx', old_string: BEFORE, new_string: AFTER }, 'The file was updated.'),
    ...tool('twr', 'Write', { file_path: 'src/composer/Field.tsx', content: AFTER }, 'Wrote the file.'),
    ...tool('tm', 'MultiEdit', { file_path: 'src/composer/Composer.tsx', edits: [{ old_string: BEFORE, new_string: AFTER }] }, 'The file was updated.'),
    ...tool('tn', 'NotebookEdit', { notebook_path: 'design/notes.ipynb', new_source: AFTER }, 'Updated the cell.'),
    ...tool('tt', 'TodoWrite', { todos: [{ content: 'Flatten the box', status: 'completed' }, { content: 'Keep the time on the row', status: 'in_progress' }, { content: 'Leave the field opaque', status: 'pending' }] }, 'Updated the list.'),
    ...tool('mcp', 'mcp__docs__search', { query: 'reading width' }, 'The reading measure is 720px.'),
    ...tool('tsk', 'Skill', { skill: 'review' }, 'Reviewed the field.'),
    ...tool('tts', 'ToolSearch', { query: 'grep' }, 'Grep'),
    ...tool('tc', 'TaskCreate', { subject: 'Flatten the box' }, 'Added to the checklist.'),
    ...tool('tu', 'TaskUpdate', { subject: 'Flatten the box', status: 'completed' }, 'Marked done.'),
    ...tool('tq', 'AskUserQuestion', { questions: [{ question: 'Which port?', header: 'Port', options: [{ label: '3000', description: 'The usual dev server' }] }] }, '3000'),
    ...tool('tp', 'ExitPlanMode', { plan: PLAN }, 'The plan is ready.'),
    ...tool('tbg', 'Bash', { command: 'pnpm test', description: 'Run the tests', run_in_background: true }, 'Started in the background.'),
    ...tool('tag', 'Agent', { description: 'Look through the composer', subagent_type: 'Explore' }, 'The box is one field.'),
    task,
  ];
}

function diffParts(): Part[] {
  return [
    ...tool('te', 'Edit', { file_path: 'src/composer/Composer.tsx', old_string: BEFORE, new_string: AFTER }, 'The file was updated.'),
    ...tool('twr', 'Write', { file_path: 'src/composer/Field.tsx', content: AFTER }, 'Wrote the file.'),
    ...tool('tm', 'MultiEdit', { file_path: 'src/composer/box.ts', edits: [{ old_string: BEFORE, new_string: AFTER }] }, 'The file was updated.'),
    ...tool('tn', 'NotebookEdit', { notebook_path: 'design/notes.ipynb', new_source: AFTER }, 'Updated the cell.'),
  ];
}

function errorParts(): Part[] {
  return [
    ...tool('tb', 'Bash', { command: 'pnpm test', description: 'Run the tests' }, 'Exit code 2\nThe tests failed', true),
    ...tool('te', 'Edit', { file_path: 'src/composer/Composer.tsx', old_string: 'shadow: true', new_string: 'shadow: none' }, PERMISSION_ANSWER.denyDefault, true),
    ...tool('th', 'Bash', { command: 'pnpm test', description: 'Run the tests' }, HOOK, true),
    ...tool('tr', 'Read', { file_path: 'src/composer/Missing.tsx' }, RETRIED, true),
  ];
}

interface Seed {
  profiles: Profile[];
  sessions: Session[];
  activeId: string;
  messages: Record<string, Message[]>;
  permission: Permission | null;
  activity: Record<string, Activity>;
  workId: string | null;
}

function seed(scene: ThreadScene, now: number): Seed {
  const claude = makeProfile({ id: 'personal', label: 'Personal', provider: 'claude', kind: 'claude-subscription' });
  const session = (extra: Partial<Session> = {}): Session => makeSession({
    id: 's1', projectId: 'p1', profileId: 'personal', title: 'Composer', kind: 'claude',
    permissionMode: scene === 'plan' ? 'plan' : 'accept-edits',
    status: scene === 'retry' || scene === 'queued' ? 'working' : scene === 'errors' ? 'error' : scene === 'plan' ? 'needs_you' : 'idle',
    createdAt: now - CAPTURE_FIXTURE.hourMs, updatedAt: now - CAPTURE_FIXTURE.minuteMs, lastEventAt: now - CAPTURE_FIXTURE.minuteMs,
    ...(scene === 'errors' ? { lastError: 'The model service refused the request.' } : {}),
    ...(scene === 'resumed' ? { restartInterrupt: { at: now - CAPTURE_FIXTURE.minuteMs, was: 'working' as const } } : {}),
    ...extra,
  });
  const user = (text: string, id = 'u1', ts = now - CAPTURE_FIXTURE.twoMinMs): Message => makeMessage({ id, sessionId: 's1', role: 'user', parts: [textPart(text)], ts });
  const assistant = (parts: Part[], id = 'a1', ts = now - CAPTURE_FIXTURE.minuteMs): Message => makeMessage({ id, sessionId: 's1', role: 'assistant', parts, ts });
  const one = (text: string): Message[] => [user('Make the message box flat and keep the time on the row.'), assistant([textPart(text)])];

  if (scene === 'long-answer' || scene === 'narrow' || scene === 'wide') {
    return { profiles: [claude], sessions: [session()], activeId: 's1', messages: { s1: one(RICH) }, permission: null, activity: {}, workId: null };
  }
  if (scene === 'tools-closed-run' || scene === 'tools-open-run') {
    return { profiles: [claude], sessions: [session()], activeId: 's1', messages: { s1: [user('Make the message box flat and keep the time on the row.'), assistant([...runTools(scene === 'tools-open-run'), textPart('The time stays on the row.')])] }, permission: null, activity: {}, workId: 'work-a1' };
  }
  if (scene === 'tools-closed-rest' || scene === 'tools-open-rest') {
    return { profiles: [claude], sessions: [session()], activeId: 's1', messages: { s1: [user('Make the message box flat and keep the time on the row.'), assistant([...restTools(now), textPart('The list is updated.')])] }, permission: null, activity: {}, workId: 'work-a1' };
  }
  if (scene === 'diffs') {
    const files: Part = { type: 'files_changed', diff: true, files: [{ path: 'src/composer/Composer.tsx', add: 12, del: 4 }, { path: 'src/composer/Field.tsx', add: 3, del: 1 }] };
    const msgs = [user('Make the message box flat and keep the time on the row.'), assistant(diffParts()), makeMessage({ id: 'sys1', sessionId: 's1', role: 'system', parts: [files], ts: now - 30_000 })];
    return { profiles: [claude], sessions: [session()], activeId: 's1', messages: { s1: msgs }, permission: null, activity: {}, workId: 'work-a1' };
  }
  if (scene === 'errors') {
    return { profiles: [claude], sessions: [session()], activeId: 's1', messages: { s1: [user('Make the message box flat and keep the time on the row.'), assistant(errorParts())] }, permission: null, activity: {}, workId: 'work-a1' };
  }
  if (scene === 'retry') {
    return {
      profiles: [claude], sessions: [session()], activeId: 's1',
      messages: { s1: [user('Make the message box flat and keep the time on the row.'), assistant(tool('tb', 'Bash', { command: 'pnpm test', description: 'Run the tests' }, null))] },
      permission: null, activity: { s1: { kind: 'retry', attempt: 2, maxRetries: 5, delayMs: 800, error: 'The service was busy' } }, workId: 'work-a1',
    };
  }
  if (scene === 'stopped' || scene === 'resumed') {
    const notice: Part = scene === 'stopped'
      ? { type: 'notice', kind: 'stopped', title: 'Stopped by you' }
      : { type: 'notice', kind: 'restarted', title: 'Interrupted by restart' };
    const msgs = [user('Make the message box flat and keep the time on the row.'), assistant([textPart('The time stays on the row.')]), makeMessage({ id: 'n1', sessionId: 's1', role: 'system', parts: [notice], ts: now - 20_000 })];
    return { profiles: [claude], sessions: [session()], activeId: 's1', messages: { s1: msgs }, permission: null, activity: {}, workId: null };
  }
  if (scene === 'queued') {
    const msgs = [
      user('Make the message box flat and keep the time on the row.'),
      assistant(tool('tb', 'Bash', { command: 'pnpm test', description: 'Run the tests' }, null)),
      makeMessage({ id: 'q1', sessionId: 's1', role: 'user', queued: true, queuedAs: 'next', parts: [textPart('Keep the label short.')], ts: now - 8_000 }),
      makeMessage({ id: 'q2', sessionId: 's1', role: 'user', queued: true, queuedAs: 'now', queuePosition: 1, parts: [textPart('Send this one now.')], ts: now - 4_000 }),
    ];
    return { profiles: [claude], sessions: [session()], activeId: 's1', messages: { s1: msgs }, permission: null, activity: {}, workId: 'work-a1' };
  }
  if (scene === 'attachments') {
    const shot: Part = { type: 'image', path: 'design/sketch.svg' };
    const msgs = [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [shot, textPart('Use this sketch for the field.')], ts: now - CAPTURE_FIXTURE.twoMinMs }), assistant([textPart('The sketch is one box and one row.')])];
    return { profiles: [claude], sessions: [session()], activeId: 's1', messages: { s1: msgs }, permission: null, activity: {}, workId: null };
  }
  if (scene === 'plan') {
    const permission = makePermission({ id: 'plan1', sessionId: 's1', tool: 'ExitPlanMode', input: { plan: PLAN }, ts: now - CAPTURE_FIXTURE.fortyFiveSecMs });
    return { profiles: [claude], sessions: [session()], activeId: 's1', messages: { s1: one('Here is a plan for the field.') }, permission, activity: {}, workId: null };
  }
  if (scene === 'long-chat') {
    const messages: Message[] = [];
    // More rows than one "scroll to the top" page, so Show earlier is still on screen after that page mounts.
    for (let n = 1; n <= 70; n++) {
      const ts = now - (140 - n * 2) * 1000;
      messages.push(user(`Turn ${n}. Flatten the box.`, `u${n}`, ts));
      messages.push(assistant([textPart(`Turn ${n}. The time stays on the row.`)], `a${n}`, ts + 500));
    }
    return { profiles: [claude], sessions: [session()], activeId: 's1', messages: { s1: messages }, permission: null, activity: {}, workId: null };
  }
  const adapters: { id: string; label: string; provider: Profile['provider']; kind: NonNullable<Profile['kind']>; sessionKind: Session['kind'] }[] = [
    { id: 'personal', label: 'Personal', provider: 'claude', kind: 'claude-subscription', sessionKind: 'claude' },
    { id: 'cdx', label: 'Codex', provider: 'codex', kind: 'codex-default', sessionKind: 'codex' },
    { id: 'gem', label: 'Gemini', provider: 'gemini', kind: 'gemini-default', sessionKind: 'gemini' },
    { id: 'agy', label: 'Antigravity', provider: 'gemini', kind: 'antigravity-default', sessionKind: 'gemini' },
    { id: 'grk', label: 'Grok', provider: 'grok', kind: 'grok-default', sessionKind: 'grok' },
    { id: 'cur', label: 'Cursor', provider: 'cursor', kind: 'cursor-default', sessionKind: 'cursor' },
    { id: 'kim', label: 'Kimi', provider: 'kimi', kind: 'kimi-default', sessionKind: 'kimi' },
    { id: 'ope', label: 'OpenCode', provider: 'opencode', kind: 'opencode-default', sessionKind: 'opencode' },
    { id: 'dsh', label: 'DeepSeek', provider: 'dsh', kind: 'dsh-default', sessionKind: 'dsh' },
  ];
  const profiles = adapters.map((a) => makeProfile({ id: a.id, label: a.label, provider: a.provider, kind: a.kind }));
  const sessions = adapters.map((a, i) => makeSession({
    id: `s-${a.id}`, projectId: 'p1', profileId: a.id, title: a.label, kind: a.sessionKind,
    createdAt: now - CAPTURE_FIXTURE.hourMs, updatedAt: now - i * CAPTURE_FIXTURE.minuteMs, lastEventAt: now - i * CAPTURE_FIXTURE.minuteMs,
  }));
  const messages: Record<string, Message[]> = {};
  for (const s of sessions) {
    messages[s.id] = [
      makeMessage({ id: `${s.id}-u`, sessionId: s.id, role: 'user', parts: [textPart('Make the message box flat.')], ts: now - CAPTURE_FIXTURE.twoMinMs }),
      makeMessage({ id: `${s.id}-a`, sessionId: s.id, role: 'assistant', parts: [textPart('The time stays on the row.')], ts: now - CAPTURE_FIXTURE.minuteMs }),
    ];
  }
  return { profiles, sessions, activeId: 's-personal', messages, permission: null, activity: {}, workId: null };
}

function rememberFolds(scene: ThreadScene, activeId: string, workId: string | null): void {
  for (const id of ['s1', 's-personal', 's-cdx', 's-gem', 's-agy', 's-grk', 's-cur', 's-kim', 's-ope', 's-dsh']) foldMemory.setLevel(id, null);
  if (OPEN_DETAIL.has(scene)) foldMemory.setLevel(activeId, 'everything');
  else if (CLOSED_WORK.has(scene) && workId) {
    foldMemory.setLevel(activeId, 'summary');
    foldMemory.set(activeId, workId, true);
  } else if ((scene === 'retry' || scene === 'queued') && workId) {
    // A live run's steps float over the next rows (IDX-1189). Closed, the retry line and the queued messages stay readable.
    foldMemory.set(activeId, workId, false);
  }
}

export function threadPrefs(scene: ThreadScene): void {
  usePrefs.setState({
    detailLevel: OPEN_DETAIL.has(scene) ? 'everything' : 'summary',
    chatWidth: scene === 'narrow' ? 'narrow' : scene === 'wide' ? 'wide' : 'auto',
    chatWidthByProject: {},
    chatWidthByWindow: {},
    defaultProfileId: scene === 'cli-marks' ? 'personal' : null,
    bypassNoticeDismissed: true,
  });
}

/** Re-apply after hydration, which rewrites the draft and the view. */
export function threadAfterBoot(scene: ThreadScene, store: IdxStore): void {
  const seeded = store.getState();
  threadPrefs(scene);
  const activeId = seeded.activeSessionByProject.p1 ?? 's1';
  rememberFolds(scene, activeId, CLOSED_WORK.has(scene) || scene === 'retry' || scene === 'queued' ? 'work-a1' : null);
  store.setState({
    view: 'chat',
    activeProjectId: 'p1',
    settingsSection: 'general',
    ...(scene === 'plan' ? { draft: { ...seeded.draft, model: 'claude-opus', mode: 'plan' as const, profileId: 'personal' } } : {}),
  });
}

export function buildThread(scene: ThreadScene): { host: HostClient; store: IdxStore } {
  const now = Date.now();
  const seeded = seed(scene, now);
  threadPrefs(scene);
  rememberFolds(scene, seeded.activeId, seeded.workId);
  const project = makeProject({ id: 'p1', name: 'Repo', path: ROOT, kind: 'repo', createdAt: now - CAPTURE_FIXTURE.dayMs, lastOpenedAt: now - CAPTURE_FIXTURE.minuteMs });
  const sessions = Object.fromEntries(seeded.sessions.map((s) => [s.id, s]));
  const permission = seeded.permission;
  const host = createFakeHost({
    'project.list': () => [project],
    'profile.list': () => seeded.profiles,
    'account.models': () => ({ models: [{ value: 'claude-opus', displayName: 'Claude Opus', isDefault: true }], source: 'cli' as const }),
    'window.list': () => [{
      id: 'w1', kind: 'project', bounds: { x: 0, y: 0, width: CAPTURE_FIXTURE.width, height: CAPTURE_FIXTURE.height },
      projectIds: ['p1'], activeProjectId: 'p1',
      layout: { sidebarOpen: true, activeSessionByProject: { p1: seeded.activeId }, rightPanel: 'closed', windowRole: 'detached' },
    } as never],
    'session.list': () => seeded.sessions,
    'session.messages': (params) => {
      if (params.beforeTs != null) return { messages: [], pendingPermissions: [] };
      const id = params.sessionId;
      return { messages: seeded.messages[id] ?? [], pendingPermissions: id === seeded.activeId && permission ? [permission] : [] };
    },
    'session.changes': () => ({ source: 'git' as const, files: [], base: { label: '', at: null, sha: null }, chatFiles: [], truncated: false }),
    'attention.list': () => (permission ? [{ sessionId: seeded.activeId, projectId: 'p1', kind: 'permission', since: permission.ts }] as never : []),
  });
  const store = createIdxStore('w1', {
    connection: 'open',
    projects: { p1: project },
    profiles: seeded.profiles,
    windowProjectIds: ['p1'],
    activeProjectId: 'p1',
    sessions,
    activeSessionByProject: { p1: seeded.activeId },
    messages: seeded.messages,
    messagesLoad: Object.fromEntries(Object.keys(seeded.messages).map((id) => [id, { status: 'ready' as const, error: null }])),
    permissions: permission ? { [seeded.activeId]: [permission] } : {},
    attention: permission ? [{ sessionId: seeded.activeId, projectId: 'p1', kind: 'permission', since: permission.ts }] as never : [],
    activity: seeded.activity,
    sidebarOpen: true,
    view: 'chat',
    settingsSection: 'general',
    rightPanel: { open: false, tab: 'files' as const },
    draft: { model: 'claude-opus', mode: scene === 'plan' ? 'plan' : 'ask', profileId: 'personal' },
  });
  return { host, store };
}
