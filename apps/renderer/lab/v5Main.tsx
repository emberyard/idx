import { CAPTURE_FIXTURE, CHAT_FORK } from '#config';
import { useEffect, useState, type ReactNode } from 'react';
import { App } from '../src/app/App';
import { installCapturePreload } from '../harness/preloadStub';
import { useAccountMeta } from '../src/accounts/meta';
import { withModels } from '../src/composer/switcher/carry';
import type { Message, Part } from '../src/host/rpc';
import { usePaneStore } from '../src/panes/paneStore';
import type { PanelTab } from '../src/host/rpc';
import { setLabBridge } from '../harness/preloadStub';
import { createIdxStore } from '../src/store/store';
import { createFakeHost } from '../src/test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../src/test/fixtures';
import { usePrefs } from '../src/theme/prefs';
import { DEFAULT_NAV } from '../src/store/nav';

/**
 * v5 (the owner's chat window, 21 Nov): one chat that went on in two agents, so the thread shows a quiet label above each reply (the real agent mark, its
 * name, the model), a work line, a table, smart links, a result chip, a hand-over divider and ONE running line; Details beside it shows the status, the limits of
 * three accounts, the outputs, both agents and the context in one line. The names are fixture strings for pictures, not a product list.
 */
const P = CHAT_FORK.copy.pack;
const ROOT = '/private/tmp/idx-lab/outreach-console';
const ASK_1 = 'Two people replied yesterday and are going cold. Draft replies in my voice, short, and tell me which one matters more.';
const ANSWER_1 = [
  'Arnav matters more. He asked for the public link and a comparison with Prismor, and you told him the end of the month.',
  '',
  '| Person | Waiting | Wants |',
  '| --- | --- | --- |',
  '| Alex Example | 23 h | Public link, Prismor comparison |',
  '| Juho Kallio | 20 h | How you measure progress |',
].join('\n');
const ASK_2 = 'Write Arnav\'s reply. Keep the date honest.';
const ANSWER_2 = [
  '“Will do. I\'m reviewing Prismor this week and will send the comparison with the link once it\'s public. When you block destructive commands, is it pattern matching or execution context?”',
  '',
  'Source for the date: [IDX-1275 · release path](https://acme.atlassian.net/browse/IDX-1275) [prismor/enforce](https://github.com/prismor/enforce)',
].join('\n');

const pack = withModels([
  P.heading('Gemini', 'Reply drafts for warm leads', 's0'),
  P.modelThere('Gemini 4 Neon'),
  P.noTranscript,
  '',
  P.files([], 0),
  '',
  `## ${P.turns}`,
  `${P.me}: ${ASK_1}`,
  `${P.reply}: ${ANSWER_1}`,
  '',
  P.next,
].join('\n'), 'Gemini 4 Neon', { cli: 'Claude', model: 'Fable 5.2' });

function messages(now: number): { s0: Message[]; s1: Message[] } {
  const t = (min: number) => now - min * 60_000;
  const call = (sid: string, id: string, name: string, input: unknown, output: string, ts: number): Message[] => [
    makeMessage({ id: `${id}-u`, sessionId: sid, role: 'assistant', parts: [{ type: 'tool_use', id, name, input } as Part], ts }),
    makeMessage({ id: `tool:${id}`, sessionId: sid, role: 'tool', parts: [{ type: 'tool_result', id, output, isError: false } as Part], ts: ts + 500 }),
  ];
  const usage = (ms: number): Part => ({ type: 'usage', inputTokens: 48_000, outputTokens: 1_100, durationMs: ms, costUsd: 0, totalCostUsd: 0, totalTokens: 49_100 });
  const s0: Message[] = [
    makeMessage({ id: 'u0', sessionId: 's0', role: 'user', parts: [textPart(ASK_1)], ts: t(40) }),
    ...call('s0', 'r1', 'Read', { file_path: `${ROOT}/threads/arnav.md` }, '1\tArnav: can you share the public link?', t(39.9)),
    ...call('s0', 'r2', 'Read', { file_path: `${ROOT}/threads/juho.md` }, '1\tJuho: how do you measure progress?', t(39.8)),
    makeMessage({ id: 'a0', sessionId: 's0', role: 'assistant', parts: [textPart(ANSWER_1)], ts: t(39.5) }),
    makeMessage({ id: 'turn:0', sessionId: 's0', role: 'system', parts: [{ type: 'worked', durationMs: 41_000, toolCount: 2 } as Part, usage(41_000)], ts: t(39.4) }),
  ];
  const s1: Message[] = [
    makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart(`${pack}\n${ASK_2}`)], ts: t(6) }),
    ...call('s1', 'r3', 'Read', { file_path: `${ROOT}/threads/arnav.md` }, '1\tArnav: can you share the public link?', t(5.9)),
    ...call('s1', 'w1', 'SendUserFile', { files: [`${ROOT}/reply-drafts.md`], display: 'attach' }, '1 file delivered to user.', t(5.7)),
    makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart(ANSWER_2), { type: 'files_changed', files: CHANGED.map((f) => ({ path: f.path, add: f.add, del: f.del })), diff: true } as Part], ts: t(5.5) }),
    makeMessage({ id: 'turn:1', sessionId: 's1', role: 'system', parts: [{ type: 'worked', durationMs: 12_000, toolCount: 2 } as Part, usage(12_000), { type: 'context', usedTokens: 134_500, maxTokens: 1_000_000, percentage: 13.5 } as Part], ts: t(5.4) }),
    makeMessage({ id: 'u2', sessionId: 's1', role: 'user', parts: [textPart('Now check what Juho wrote last, so I can answer him too.')], ts: t(0.6) }),
    makeMessage({ id: 'a2', sessionId: 's1', role: 'assistant', parts: [{ type: 'tool_use', id: 'b4', name: 'Bash', input: { command: 'tail -n 3 threads/juho.md', description: 'Checking Juho\'s last three messages' } } as Part], ts: t(0.25) }),
  ];
  return { s0, s1 };
}

const stack = (k: PanelTab) => ({ id: `s-${k}`, tabs: [k], active: k, size: 1 });
/** The panes open in the chat: one old-style column per kind (the groups come from the kinds, not from the columns). */
const layoutOf = (kinds: readonly PanelTab[]) => ({ columns: kinds.map((k) => ({ id: `c-${k}`, size: 1 / kinds.length, stacks: [stack(k)] })) });
const CHANGED = [
  { path: `${ROOT}/compare/prismor.html`, patch: '@@ -1,3 +1,4 @@\n <h1>How we differ from Prismor</h1>\n+<p>Prismor blocks commands by pattern. We hold a command until you have seen what it will touch.</p>\n', add: 97, del: 0, hunkHashes: ['h1'] },
  { path: `${ROOT}/threads/reply-drafts.md`, patch: '@@ -1,3 +1,3 @@\n # Reply drafts\n-Arnav: later\n+Arnav: the link and a comparison, end of the month\n', add: 24, del: 3, hunkHashes: ['h2'] },
  { path: `${ROOT}/site/nav.ts`, patch: '@@ -4,2 +4,4 @@\n export const nav = [\n+  { href: "/compare/prismor", label: "Compare" },\n+  { href: "/pricing", label: "Pricing" },\n ];\n', add: 2, del: 0, hunkHashes: ['h3'] },
];
const CONTEXT_MAP = (now: number) => ({
  sessionId: 's1', cli: 'claude', level: 'breakdown', takenAt: now, usedTokens: 134_500, maxTokens: 1_000_000, model: 'claude-fable',
  slices: [
    { key: 'messages', tokens: 41_200 }, { key: 'rules', tokens: 25_000, items: [{ name: 'CLAUDE.md', tokens: 25_000 }] },
    { key: 'mcp', tokens: 19_500, items: [{ name: 'github · search_issues', tokens: 2_100 }, { name: 'playwright · browser_snapshot', tokens: 1_900 }], more: 40 },
    { key: 'tools', tokens: 18_100 }, { key: 'system', tokens: 20_000 }, { key: 'skills', tokens: 10_700 },
    { key: 'buffer', tokens: 33_000 }, { key: 'free', tokens: 832_500 },
  ],
});
const PAGE_STILL = `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="880" height="300"><text x="30" y="56" font-family="Inter,Arial" font-weight="700" font-size="26" fill="#1c1c1c">How we differ from Prismor</text><text x="30" y="92" font-family="Inter,Arial" font-size="14" fill="#555">Prismor blocks commands by pattern. We hold a command until you have seen what it will touch.</text><rect x="30" y="112" width="150" height="34" rx="17" fill="#c9342c"/><text x="52" y="134" font-family="Inter,Arial" font-size="13" fill="#fff">See it on your repo</text></svg>')}`;
const PAGES = [
  { id: 'b1', url: 'http://localhost:3000/compare/prismor', title: 'Prismor comparison', active: true },
  { id: 'b2', url: 'http://localhost:3000/', title: 'localhost:3000', active: false },
  { id: 'b3', url: 'https://www.google.com/', title: 'Google', active: false },
].map((t) => ({ ...t, isLoading: false, canGoBack: true, canGoForward: false, favicon: null, zoom: 1, device: null, throttle: 'none', devtools: null, errors: 0, warnings: 0, find: null, poppedWindowId: null, error: null, loadedAt: Date.now() }));

function build(groups: readonly PanelTab[], details: boolean, terminals = 1, running: readonly string[] = []) {
  installCapturePreload();
  usePrefs.getState().update({ firstRunSeen: true, detailLevel: 'summary', bypassNoticeDismissed: true, permissionsIntroSeen: true });
  const now = Date.now();
  const project = makeProject({ id: 'p1', name: 'Outreach console', path: ROOT, kind: 'repo', createdAt: now - CAPTURE_FIXTURE.dayMs, lastOpenedAt: now - CAPTURE_FIXTURE.minuteMs });
  const claude = makeProfile({ id: 'personal', label: 'Personal', provider: 'claude', kind: 'claude-subscription' });
  const gemini = makeProfile({ id: 'gemini', label: 'Gemini', provider: 'gemini', kind: 'gemini-api-key' });
  const grok = makeProfile({ id: 'grok', label: 'Grok', provider: 'grok', kind: 'grok-default' } as never);
  const s0 = makeSession({ id: 's0', projectId: 'p1', profileId: 'gemini', kind: 'gemini', model: 'gemini-neon', title: 'Reply drafts for warm leads', status: 'idle', archived: true, createdAt: now - 45 * 60_000, updatedAt: now - 7 * 60_000, lastEventAt: now - 7 * 60_000, lastActivityAt: now - 7 * 60_000 });
  const s1 = makeSession({ id: 's1', projectId: 'p1', profileId: 'personal', kind: 'claude', model: 'fable', title: 'Reply drafts for warm leads', status: 'working', permissionMode: 'ask', createdAt: now - 7 * 60_000, updatedAt: now - 20_000, lastEventAt: now - 20_000, lastActivityAt: now });
  const m = messages(now);
  const sessions = [s1, s0];
  useAccountMeta.setState({
    loaded: true,
    details: { personal: { plan: 'Max', email: 'ada@example.com' } },
    usage: {
      personal: { accountId: 'personal', updatedAt: now - 120_000, windows: [{ id: 'seven_day', percent: 74, resetsAt: now + 2 * CAPTURE_FIXTURE.dayMs + 4 * CAPTURE_FIXTURE.hourMs }, { id: 'five_hour', percent: 31, resetsAt: now + 2 * CAPTURE_FIXTURE.hourMs }] },
      grok: { accountId: 'grok', updatedAt: now - 120_000, windows: [{ id: 'seven_day', percent: 1, resetsAt: now + 5 * CAPTURE_FIXTURE.dayMs }] },
    },
  } as never);
  const kinds: PanelTab[] = [...(details ? ['info' as const] : []), ...groups];
  usePaneStore.setState({ byChat: kinds.length > 0 ? { 'chat:s1': layoutOf(kinds) } : {}, hidden: {}, sizes: {} });
  setLabBridge('.browser.onState', ((_p: string, cb: (s: unknown) => void) => { cb({ tabs: PAGES, canGoBack: true, canGoForward: false, loading: false, recent: [] }); return () => {}; }) as never);
  const model = (value: string, displayName: string) => ({ value, displayName, description: '' });
  const host = createFakeHost({
    'project.list': () => [project],
    'profile.list': () => [claude, gemini, grok],
    'account.models': (p: { id: string }) => ({ models: p.id === 'personal' ? [model('fable', 'Fable 5.2'), model('opus', 'Opus 5.5')] : [model('gemini-neon', 'Gemini 4 Neon')], source: 'cli' as const }) as never,
    'session.models': (p: { profileId?: string }) => ({ models: p.profileId === 'gemini' ? [model('gemini-neon', 'Gemini 4 Neon')] : [model('fable', 'Fable 5.2'), model('opus', 'Opus 5.5')], source: 'cli' as const }) as never,
    'voice.status': () => ({ ready: true, engine: 'local' as const, reason: null, maxSeconds: 300, maxBytes: 10_485_760, chunkBytes: 524_288 }),
    'window.list': () => [{ id: 'w1', kind: 'project', bounds: { x: 0, y: 0, width: CAPTURE_FIXTURE.width, height: CAPTURE_FIXTURE.height }, projectIds: ['p1'], activeProjectId: 'p1', layout: { sidebarOpen: true, activeSessionByProject: { p1: 's1' }, rightPanel: 'closed', windowRole: 'detached', nav: { ...DEFAULT_NAV, expanded: ['p1'] } } } as never],
    'session.list': () => sessions,
    'session.messages': (p: { sessionId: string }) => ({ messages: p.sessionId === 's0' ? m.s0 : m.s1, pendingPermissions: [] }),
    'git.status': () => ({ repo: true, branch: 'main', copy: false, protected: false, defaultBranch: 'main', upstream: 'origin/main', ahead: 0, behind: 0, dirty: 0, lastCommit: null }),
    'branch.badges': () => ({ badges: [{ sessionId: 's1', branch: 'main', worktree: false, dirty: false, ahead: 0, behind: 0, copy: false }] }) as never,
    'mcp.status': () => ({ sessionId: 's1', servers: [] }) as never,
    'session.contextMap': () => CONTEXT_MAP(Date.now()) as never,
    'session.changes': () => ({ source: 'turn' as const, files: CHANGED.map((f) => ({ ...f, hunkHashes: [...f.hunkHashes] })), base: { label: '', at: null, sha: null }, chatFiles: CHANGED.map((f) => f.path), truncated: false }) as never,
    'attention.list': () => [],
    'files.tree': () => [{ name: 'reply-drafts.md', path: 'reply-drafts.md', kind: 'file' as const, size: 1860 }] as never,
  });
  // The shell is not in the typed method list (the terminal speaks through its own transport); answer it by name.
  Object.assign(host.handlers as Record<string, unknown>, {
    'terminal.open': (p: { terminalId: string }) => ({ terminalId: p.terminalId, replay: '\x1b[2moutreach-console %\x1b[0m pnpm dev\r\n\x1b[32mready\x1b[0m in 412 ms\r\nLocal: http://localhost:3000\r\nGET /compare/prismor 200 in 38 ms\r\n\x1b[2moutreach-console %\x1b[0m ', replayEnd: 160, cols: 80, rows: 24, reattached: false }),
    // IDX-1374: a lab scene can mark shells as still running a command (the close-all confirm counts them).
    'terminal.foreground': (p: { terminalId: string }) => ({ command: running.includes(p.terminalId) ? 'pnpm dev' : null }),
  });
  const store = createIdxStore('w1', {
    connection: 'open', projects: { p1: project }, profiles: [claude, gemini, grok], windowProjectIds: ['p1'], activeProjectId: 'p1',
    sessions: Object.fromEntries(sessions.map((s) => [s.id, s])), activeSessionByProject: { p1: 's1' },
    nav: { ...DEFAULT_NAV, expanded: ['p1'] },
    messages: { s0: m.s0, s1: m.s1 }, messagesLoad: { s0: { status: 'ready', error: null }, s1: { status: 'ready', error: null } },
    permissions: {}, attention: [], sidebarOpen: true, view: 'chat', rightPanel: kinds.length > 0 ? { open: true, tab: kinds[0]! } : { open: false, tab: 'info' },
    terminals: groups.includes('terminal') ? { p1: Array.from({ length: terminals }, (_, i) => ({ id: `t${i + 1}` })) } : {},
    draft: { model: 'fable', mode: 'ask', profileId: 'personal' },
  });
  return { host, store };
}

/** The chat window of design v5: the thread, the message box and Details, on the real app. */
export function V5Main({ groups = [], details = true, terminals = 1, running = [] }: { groups?: readonly PanelTab[]; details?: boolean; terminals?: number; running?: readonly string[] } = {}): ReactNode {
  const [boot] = useState(() => build(groups, details, terminals, running));
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let done = false;
    const put = () => {
      if (done || boot.store.getState().boot.status !== 'ready') return;
      done = true;
      usePrefs.getState().update({ detailLevel: 'summary', bypassNoticeDismissed: true, permissionsIntroSeen: true });
      boot.store.setState({ view: 'chat', activeProjectId: 'p1', rightPanel: groups.length > 0 || details ? { open: true, tab: groups[0] ?? 'info' } : { open: false, tab: 'info' } });
      window.setTimeout(() => setReady(true), 900);
    };
    put();
    return boot.store.subscribe(put);
  }, [boot]);
  return (
    <div className="fixed inset-0 bg-background text-foreground" data-lab-scene="v5-main" data-lab-ready={ready ? '1' : '0'}>
      {/* The page of a native browser view is not drawn by the lab (it is a separate window in the app): a still stands in for it in pictures. */}
      <style>{`[data-testid="native-view-host"]{background:#f5f2ea url("${PAGE_STILL}") no-repeat 0 0 / 100% auto}`}</style>
      <App client={boot.host} store={boot.store} />
    </div>
  );
}
