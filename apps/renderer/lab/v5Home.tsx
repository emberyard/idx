import { CAPTURE_FIXTURE } from '#config';
import { useEffect, useState, type ReactNode } from 'react';
import { App } from '../src/app/App';
import { installCapturePreload } from '../harness/preloadStub';
import { useAccountMeta } from '../src/accounts/meta';
import type { Message, ModelInfo, Part } from '../src/host/rpc';
import { createIdxStore } from '../src/store/store';
import { createFakeHost } from '../src/test/fakeHost';
import { makeAttention, makeMessage, makePermission, makeProfile, makeProject, makeSession, textPart } from '../src/test/fixtures';
import { usePrefs } from '../src/theme/prefs';
import { DEFAULT_NAV } from '../src/store/nav';

/**
 * v5, the main area (21 Nov): the New chat page and a chat with its box at the foot, on the real app. Five agents with their limits, a project in git, and chats in
 * every state (waiting on you, working, failed, finished). The names are fixture strings for pictures, not a product list.
 */
const ROOT = '/private/tmp/idx-lab/outreach-console';
type Scene = 'home' | 'chat' | 'chat-running' | 'agy-new' | 'agy-chat';
const AGY_MODELS: ModelInfo[] = [
  { value: 'gemini-3.8-flash-high', displayName: 'Gemini 3.8 Flash (High)', description: '' }, { value: 'gemini-3.8-flash-medium', displayName: 'Gemini 3.8 Flash (Medium)', description: '' },
  { value: 'gemini-3.8-flash-low', displayName: 'Gemini 3.8 Flash (Low)', description: '' }, { value: 'claude-sonnet-4-6', displayName: 'Claude Sonnet 4.6 (Thinking)', description: '' },
  { value: 'claude-opus-4-6-thinking', displayName: 'Claude Opus 4.6 (Thinking)', description: '' }, { value: 'gpt-oss-120b-medium', displayName: 'GPT-OSS 120B (Medium)', description: '' },
] as ModelInfo[];

const model = (value: string, displayName: string, description: string, extra: Partial<ModelInfo> = {}): ModelInfo => ({ value, displayName, description, supportsEffort: true, effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'], ...extra } as ModelInfo);
const CLAUDE_MODELS = [
  model('default', 'Default (recommended)', 'Claude Code chooses the model', { isDefault: true, resolvedModel: 'claude-opus-5-5' }),
  model('fable', 'Fable 5.2', 'Toughest work'), model('opus', 'Opus 5.5', 'Complex and everyday work', { resolvedModel: 'claude-opus-5-5' }),
  model('sonnet', 'Sonnet 5.5', 'Efficient for simpler tasks'), model('haiku', 'Haiku 5.5', 'Fastest', { supportsEffort: false }),
  model('opus-5', 'Opus 5', 'Best for everyday, complex tasks'), model('sonnet-5', 'Sonnet 5', 'Efficient for simpler tasks'),
];
const PLAIN = (value: string, name: string): ModelInfo[] => [{ value, displayName: name, description: '' } as ModelInfo];

function build(scene: Scene) {
  installCapturePreload();
  usePrefs.getState().update({ firstRunSeen: true, detailLevel: 'summary', bypassNoticeDismissed: scene !== 'chat', permissionsIntroSeen: true, newChatSuggest: false, defaultMode: 'ask', rememberModeChoice: false, recapOn: true, recapMinutes: 30 });
  const now = Date.now();
  const min = 60_000;
  const project = makeProject({ id: 'p1', name: 'Outreach console', path: ROOT, kind: 'repo', createdAt: now - CAPTURE_FIXTURE.dayMs, lastOpenedAt: now - CAPTURE_FIXTURE.minuteMs });
  const profiles = [
    makeProfile({ id: 'personal', label: 'Personal', provider: 'claude', kind: 'claude-subscription' }),
    makeProfile({ id: 'gemini', label: 'Gemini', provider: 'gemini', kind: 'gemini-api-key' }),
    makeProfile({ id: 'agy', label: 'Antigravity', provider: 'gemini', kind: 'antigravity-default', ...(scene === 'agy-chat' ? { env: { IDX_AGY_PERSONAL_CHAT: 'on' } } : {}) } as never),
    makeProfile({ id: 'grok', label: 'Grok', provider: 'grok', kind: 'grok-default' } as never),
    makeProfile({ id: 'cursor', label: 'Cursor', provider: 'cursor', kind: 'cursor-default' } as never),
  ];
  const chat = (id: string, title: string, o: Record<string, unknown>) => makeSession({ id, projectId: 'p1', profileId: 'personal', kind: 'claude', title, titleSource: 'user', model: 'opus', permissionMode: 'ask', createdAt: now - 6 * 60 * min, ...o } as never);
  const sessions = [
    chat('s2', 'Follow-up plan, 49 accepts', { status: 'idle', lastEventAt: now - 2 * min, lastActivityAt: now - 2 * min, updatedAt: now - 2 * min }),
    chat('s1', 'Reply drafts for warm leads', { status: 'working', turnStartedAt: now - 40_000, lastEventAt: now - 10_000, lastActivityAt: now - 10_000, updatedAt: now - 10_000, ...(scene === 'chat' ? { status: 'idle', permissionMode: 'bypass', turnStartedAt: undefined, lastEventAt: now - 5 * 60 * min, lastActivityAt: now - 5 * 60 * min, updatedAt: now - 5 * 60 * min } : {}) }),
    chat('s3', 'Ledger sync is double counting', { status: 'error', lastError: 'Stopped: tests failed, 3 of 412.', lastEventAt: now - 14 * min, lastActivityAt: now - 14 * min, updatedAt: now - 14 * min }),
    chat('s4', 'Nightly smoke test', { status: 'idle', lastEventAt: now - 5 * 60 * min, lastActivityAt: now - 5 * 60 * min, updatedAt: now - 5 * 60 * min, smart: { summary: 'ok.', tags: [], updatedAt: now, throughTs: now } }),
    chat('s5', 'active-work', { status: 'idle', lastEventAt: now - 5 * 60 * min - 60_000, lastActivityAt: now - 5 * 60 * min - 60_000, updatedAt: now - 5 * 60 * min, smart: { summary: 'Yes, it\'s pushed and now logged.', tags: [], updatedAt: now, throughTs: now } }),
  ];
  if (scene === 'agy-chat') { const i = sessions.findIndex((x) => x.id === 's1'); sessions[i] = { ...sessions[i]!, kind: 'gemini', profileId: 'agy', model: undefined, status: 'idle', permissionMode: 'ask', turnStartedAt: undefined } as never; }
  const usage = (id: string, percent: number, days: number) => [id, { accountId: id, updatedAt: now - 120_000, windows: [{ id: 'seven_day', percent, resetsAt: now + days * CAPTURE_FIXTURE.dayMs }] }] as const;
  useAccountMeta.setState({
    loaded: true,
    details: { personal: { plan: 'Max', email: 'ada@example.com' } },
    usage: Object.fromEntries([usage('personal', 78, 2), usage('agy', 0, 5), usage('grok', 1, 5), usage('cursor', 0, 20)]),
  } as never);
  const call = (sid: string, id: string, name: string, input: unknown, output: string, ts: number): Message[] => [
    makeMessage({ id: `${id}-u`, sessionId: sid, role: 'assistant', parts: [{ type: 'tool_use', id, name, input } as Part], ts }),
    makeMessage({ id: `tool:${id}`, sessionId: sid, role: 'tool', parts: [{ type: 'tool_result', id, output, isError: false } as Part], ts: ts + 500 }),
  ];
  const usagePart = (ms: number): Part => ({ type: 'usage', inputTokens: 48_000, outputTokens: 1_100, durationMs: ms, costUsd: 0, totalCostUsd: 0, totalTokens: 49_100 });
  const s1Messages: Message[] = [
    makeMessage({ id: 'u0', sessionId: 's1', role: 'user', parts: [textPart('Two people replied yesterday and are going cold. Draft replies in my voice, short, and tell me which one matters more.')], ts: now - 6 * 60 * min }),
    ...call('s1', 'r1', 'Read', { file_path: `${ROOT}/threads/arnav.md` }, '1\tArnav: can you share the public link?', now - 6 * 60 * min + 1000),
    ...call('s1', 'r2', 'Read', { file_path: `${ROOT}/threads/juho.md` }, '1\tJuho: how do you measure progress?', now - 6 * 60 * min + 2000),
    makeMessage({ id: 'a0', sessionId: 's1', role: 'assistant', parts: [textPart('Arnav matters more. He asked for the public link and a comparison, and you told him the end of the month. Juho can wait a day.')], ts: now - 6 * 60 * min + 4000 }),
    makeMessage({ id: 'turn:0', sessionId: 's1', role: 'system', parts: [{ type: 'worked', durationMs: 41_000, toolCount: 2 } as Part, usagePart(41_000), { type: 'context', usedTokens: 92_000, maxTokens: 1_000_000, percentage: 9.2 } as Part], ts: now - 6 * 60 * min + 5000 }),
    ...(scene === 'chat-running' ? [
      makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('Now check what Juho wrote last, so I can answer him too.')], ts: now - 50_000 }),
      ...call('s1', 'r3', 'Read', { file_path: `${ROOT}/threads/arnav.md` }, '1\tArnav: can you share the public link?', now - 45_000),
      ...call('s1', 'r4', 'Read', { file_path: `${ROOT}/threads/juho.md` }, '1\tJuho: how do you measure progress?', now - 40_000),
      makeMessage({ id: 'a2', sessionId: 's1', role: 'assistant', parts: [{ type: 'tool_use', id: 'b4', name: 'Bash', input: { command: 'tail -n 3 threads/juho.md', description: 'Checking Juho\'s last three messages' } } as Part], ts: now - 20_000 }),
    ] : []),
  ];
  const permissions = { s2: [makePermission({ id: 'perm-s2', sessionId: 's2', tool: 'Bash', input: { command: 'node send.mjs --batch followup-21nov --limit 12' }, ts: now - 2 * min })] };
  const attention = [makeAttention({ sessionId: 's2', projectId: 'p1', kind: 'permission', since: now - 2 * min })];
  const host = createFakeHost({
    'project.list': () => [project],
    'profile.list': () => profiles,
    'account.models': (p: { id: string }) => ({ models: p.id === 'personal' ? CLAUDE_MODELS : p.id === 'agy' ? AGY_MODELS : p.id === 'gemini' ? PLAIN('gemini-neon', 'Gemini 4 Neon') : PLAIN('x', 'Model'), source: 'cli' as const }) as never,
    'session.models': () => ({ models: scene === 'agy-chat' ? AGY_MODELS : CLAUDE_MODELS, source: 'cli' as const }) as never,
    'voice.status': () => ({ ready: true, engine: 'local' as const, reason: null, maxSeconds: 300, maxBytes: 10_485_760, chunkBytes: 524_288 }),
    'window.list': () => [{ id: 'w1', kind: 'project', bounds: { x: 0, y: 0, width: CAPTURE_FIXTURE.width, height: CAPTURE_FIXTURE.height }, projectIds: ['p1'], activeProjectId: 'p1', layout: { sidebarOpen: true, activeSessionByProject: { p1: scene === 'home' || scene === 'agy-new' ? null : 's1' }, rightPanel: 'closed', windowRole: 'detached', nav: { ...DEFAULT_NAV, expanded: ['p1'] } } } as never],
    'session.list': () => sessions,
    'session.results': () => [],
    'session.recap': () => ({ sessionId: 's1', kind: 'claude', firstAsks: ['Two people replied yesterday and are going cold. Draft replies in my voice, short, and tell me which one matters more.'], lastAsks: [], lastReply: 'Arnav matters more. He asked for the public link and a comparison, and you told him the end of the month. Juho can wait a day.', files: { count: 0, add: 0, del: 0, paths: [] }, ticket: null, pr: null, contextTokens: 92_000, compacted: false, transcriptPath: null, messageCount: 6 }) as never,
    'session.messages': (p: { sessionId: string }) => ({ messages: p.sessionId === 's1' ? s1Messages : [], pendingPermissions: p.sessionId === 's2' ? permissions.s2 : [] }),
    'git.status': () => ({ repo: true, branch: 'main', copy: false, protected: false, defaultBranch: 'main', upstream: 'origin/main', ahead: 0, behind: 0, dirty: 0, lastCommit: null }),
    'branch.badges': () => ({ badges: [{ sessionId: 's1', branch: 'main', worktree: false, dirty: false, ahead: 0, behind: 0, copy: false }] }) as never,
    'mcp.status': () => ({ sessionId: 's1', servers: [] }) as never,
    'attention.list': () => attention,
    'files.tree': () => [],
  });
  const store = createIdxStore('w1', {
    connection: 'open', projects: { p1: project }, profiles, windowProjectIds: ['p1'], activeProjectId: 'p1',
    sessions: Object.fromEntries(sessions.map((s) => [s.id, s])), activeSessionByProject: { p1: scene === 'home' || scene === 'agy-new' ? null : 's1' },
    nav: { ...DEFAULT_NAV, expanded: ['p1'] },
    messages: { s1: s1Messages }, messagesLoad: { s1: { status: 'ready', error: null } },
    permissions, attention, projectCards: { p1: { projectId: 'p1', description: null, descriptionSource: null, stack: [], monorepo: false, git: true, remote: null, branch: 'main', dirty: 0, unpushed: 0, chats: 5, lastActivityAt: now, lastActivitySource: 'chat', state: 'active', unsaved: false, unsavedReasons: [], suggestArchive: false, folderMissing: false, sampled: false, computedAt: now } } as never, sidebarOpen: true, view: 'chat', rightPanel: { open: false, tab: 'info' },
    draft: { model: null, mode: 'ask', profileId: scene === 'agy-new' ? 'agy' : 'personal', chatOptions: { effort: 'medium' } } as never,
  });
  return { host, store };
}

/** The New chat page (`home`) and a chat with its box at the foot (`chat`, and `chat-running` while a turn runs). */
export function V5Home({ scene }: { scene: Scene }): ReactNode {
  const [boot] = useState(() => build(scene));
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let done = false;
    const put = () => {
      if (done || boot.store.getState().boot.status !== 'ready') return;
      done = true;
      usePrefs.getState().update({ detailLevel: 'summary', bypassNoticeDismissed: scene !== 'chat', permissionsIntroSeen: true, newChatSuggest: false });
      boot.store.setState((st) => ({ view: 'chat', activeProjectId: 'p1', draft: { ...st.draft, mode: 'ask', ...(scene === 'agy-new' ? { profileId: 'agy' } : {}) } }));
      window.setTimeout(() => setReady(true), 2600);
    };
    put();
    return boot.store.subscribe(put);
  }, [boot, scene]);
  return (
    <div className="fixed inset-0 bg-background text-foreground" data-lab-scene={`v5-${scene}`} data-lab-ready={ready ? '1' : '0'}>
      <App client={boot.host} store={boot.store} />
    </div>
  );
}
