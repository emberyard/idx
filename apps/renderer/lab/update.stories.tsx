import type { Meta, StoryObj } from '@storybook/react-vite';
import { CAPTURE_FIXTURE } from '#config';
import { useEffect, useState, type ReactNode } from 'react';
import { App } from '../src/app/App';
import { installCapturePreload, setLabBridge } from '../harness/preloadStub';
import type { HostClient, Session } from '../src/host/rpc';
import { DEFAULT_NAV } from '../src/store/nav';
import { createIdxStore, type IdxStore } from '../src/store/store';
import { createFakeHost } from '../src/test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../src/test/fixtures';
import { NO_AGENTS, resetCentre, setCentre } from '../src/shell/updateCentreState';
import { requestRestart } from '../src/shell/restartSheetState';
import { demoPrelude, labDemo } from './screen';

/**
 * IDX-1113: the update centre in the real app. The round button in the sidebar footer, its "Update ready" popover, the one dialog (the app and
 * every agent with a newer version) and the progress line above the footer, on realistic content.
 */
const meta = { title: 'Screens/Update centre' } satisfies Meta;
export default meta;
type Story = StoryObj;

type Scene = 'button' | 'popover' | 'dialog' | 'updating' | 'waiting' | 'failed' | 'agents-only' | 'not-applied' | 'not-applied-pill' | 'card' | 'card-idle' | 'confirm';
/** IDX-1363: Nightly's Restart did not install; the app reopened and says why. */
const NOT_APPLIED = 'Nightly did not close within 30 s, so nothing was changed. A chat may be running, or Nightly asked a question.';

const NOTES = [
  'New chats start the way you left them.',
  'The chat list stays still while a reply arrives.',
  'Gemini and Codex chats show their limits in the footer.',
  'Answers you copy keep their formatting.',
  'One place to see every agent that needs you.',
  'Faster start when many chats are open.',
  'Smaller fixes to the message box.',
];
const ROWS = [
  { id: 'gemini', name: 'Gemini', installed: '0.68.0', available: '0.70.0', mode: 'auto' as const, status: 'ready' as const, command: 'npm install -g @google/gemini-cli@latest' },
  { id: 'claude', name: 'Claude Code', installed: '2.1.322', available: '2.1.330', mode: 'auto' as const, status: 'ready' as const, command: 'claude update' },
  { id: 'codex', name: 'Codex', installed: '0.170.0', available: '0.171.0', mode: 'manual' as const, status: 'ready' as const, command: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh', why: 'It was installed in a way IDX does not update.' },
];
const AUTO = ROWS.filter((r) => r.mode === 'auto');
const ONLY = [AUTO[1]!, ROWS[2]!];
let ready = false;

function build(scene: Scene): { host: HostClient; store: IdxStore } {
  if (!ready) { installCapturePreload(); ready = true; }
  const now = Date.now();
  const ago = (min: number) => now - min * CAPTURE_FIXTURE.minuteMs;
  const app = scene !== 'agents-only';
  const notApplied = scene === 'not-applied' || scene === 'not-applied-pill';
  const readyStatus = notApplied ? { state: 'ready', version: 'Nightly 89fc76c48', applyError: NOT_APPLIED, failedAt: now } : { state: 'ready', version: scene.startsWith('card') || scene === 'confirm' ? '0.1.86-nightly.20261202.cd48a1234' : '0.9.2', notes: NOTES };
  setLabBridge('.update.getStatus', () => Promise.resolve(app ? readyStatus : { state: 'none', version: '0.9.1', checkedAt: now }));
  setLabBridge('.update.onStatus', (cb: unknown) => { (cb as (s: unknown) => void)(app ? readyStatus : { state: 'none', version: '0.9.1', checkedAt: now }); return () => {}; });
  const projects = Object.fromEntries(['idx', 'billing-service', 'ios-app'].map((name, i) => [`p${i}`, makeProject({ id: `p${i}`, name, kind: 'repo', path: `/private/tmp/idx-lab/${name}`, createdAt: ago(40000), lastOpenedAt: ago(i * 90) })]));
  const personal = makeProfile({ id: 'personal', label: 'Personal', provider: 'claude', kind: 'claude-subscription' });
  const titles = ['Sidebar overhaul: rows, marks and the usage footer', 'Refund flow for partial captures', 'Dynamic Type at the largest size', 'Typecheck failed after the schema change', 'Release notes for 0.9.2', 'Which port should the preview server use?'];
  const sessions: Session[] = titles.map((t, i) => makeSession({ id: `s${i}`, projectId: `p${i % 3}`, title: t, titleSource: 'user', status: scene === 'card-idle' ? 'idle' : (scene === 'card' || scene === 'confirm') ? (i === 0 || i === 2 ? 'working' : i === 3 ? 'needs_you' : 'idle') : scene === 'waiting' && i === 0 ? 'working' : i === 1 ? 'done' : 'idle', profileId: 'personal', kind: 'claude', model: 'claude-opus', createdAt: ago(900 + i), updatedAt: ago(i * 25 + 2), lastEventAt: ago(i * 25 + 2), lastActivityAt: ago(i * 25 + 2) }));
  const demo = labDemo();
  const base = (sessionId: string) => [
    makeMessage({ id: `${sessionId}-1`, sessionId, role: 'user', parts: [textPart('can you look at why the rows jump when a reply lands?')], ts: ago(30) }),
    makeMessage({ id: `${sessionId}-2`, sessionId, role: 'assistant', parts: [textPart('The rows re-sort the moment a reply lands, so the one under your pointer moves. I hold the order while the pointer is in the list.')], ts: ago(28) }),
  ];
  // IDX-1368: demo showcase pictures (capture sets localStorage idx.labDemo=1): an earlier exchange and every project open.
  const messages = (sessionId: string) => (demo ? [...demoPrelude(now, sessionId), ...base(sessionId)] : base(sessionId));
  const ids = Object.keys(projects);
  const nav = { ...DEFAULT_NAV, expanded: demo ? ids : ['p0'], otherOpen: true };
  const rows = scene === 'agents-only' ? ONLY : notApplied ? [] : AUTO;
  const host = createFakeHost({
    'project.list': () => Object.values(projects),
    'profile.list': () => [personal],
    'account.models': () => ({ models: [{ value: 'claude-opus', displayName: 'Claude Opus', isDefault: true }], source: 'cli' as const }),
    'window.list': () => [{ id: 'w1', kind: 'project', bounds: { x: 0, y: 0, width: CAPTURE_FIXTURE.width, height: CAPTURE_FIXTURE.height }, projectIds: ids, activeProjectId: 'p0', layout: { sidebarOpen: scene !== 'not-applied-pill', activeSessionByProject: { p0: 's0' }, rightPanel: 'closed', windowRole: 'detached', nav } } as never],
    'session.list': () => sessions,
    'session.messages': (p: { sessionId: string }) => ({ messages: messages(p.sessionId), pendingPermissions: [] }),
    'agentUpdates.get': () => ({ rows, running: false, done: 0, total: 0, current: null, checkedAt: now }),
  } as never);
  const store = createIdxStore('w1', {
    connection: 'open', projects, profiles: [personal], windowProjectIds: ids, activeProjectId: 'p0', sessions: Object.fromEntries(sessions.map((x) => [x.id, x])),
    activeSessionByProject: { p0: 's0' }, nav, sidebarOpen: scene !== 'not-applied-pill', view: 'chat', messages: { s0: messages('s0') }, messagesLoad: { s0: { status: 'ready', error: null } }, draft: { model: 'claude-opus', mode: 'ask', profileId: 'personal' },
  });
  return { host, store };
}

function Scene({ scene }: { scene: Scene }): ReactNode {
  const [boot] = useState(() => build(scene));
  const [done, setDone] = useState(false);
  useEffect(() => {
    resetCentre();
    let went = false;
    const go = () => {
      if (went || boot.store.getState().boot.status !== 'ready') return;
      went = true;
      window.setTimeout(() => {
        const agents = { rows: scene === 'agents-only' ? ONLY : AUTO, running: false, done: 0, total: 0, current: null, checkedAt: Date.now() };
        if (scene === 'popover') setCentre({ agents, agentsLoaded: true, popover: true });
        else if (scene === 'agents-only') setCentre({ agents, agentsLoaded: true, popover: true });
        else if (scene === 'not-applied') setCentre({ agents: { ...agents, rows: [] }, agentsLoaded: true, popover: true });
        else if (scene === 'not-applied-pill') setCentre({ agents: { ...agents, rows: [] }, agentsLoaded: true });
        else if (scene === 'dialog') setCentre({ agents, agentsLoaded: true, dialog: true });
        else if (scene === 'updating') setCentre({ phase: 'agents', popover: true, ids: ['gemini', 'claude'], withApp: true, agentsLoaded: true, agents: { ...agents, rows: [{ ...AUTO[0]!, status: 'updating' as const }, { ...AUTO[1]!, status: 'failed' as const, error: 'it took too long and was stopped' }], running: true, done: 1, total: 2, current: 'Gemini' } });
        else if (scene === 'confirm') { setCentre({ agents: { ...agents, rows: [] }, agentsLoaded: true }); window.setTimeout(() => requestRestart(document.querySelector<HTMLElement>('[data-testid="update-ready-restart"]')), 300); }
        else if (scene === 'card' || scene === 'card-idle') setCentre({ agents: { ...agents, rows: [] }, agentsLoaded: true });
        else if (scene === 'waiting') setCentre({ phase: 'app-wait', withApp: true, agentsLoaded: true, agents: { ...agents, rows: [] } });
        else if (scene === 'failed') setCentre({ agentsLoaded: true, agents: { ...agents, rows: AUTO.map((r, i) => (i === 0 ? { ...r, status: 'failed' as const, error: 'it took too long and was stopped' } : r)) } });
        else setCentre({ agents, agentsLoaded: true });
        window.setTimeout(() => setDone(true), 500);
      }, 700);
    };
    go();
    const off = boot.store.subscribe(go);
    return () => { off(); resetCentre(); };
  }, [boot, scene]);
  void NO_AGENTS;
  return (
    <div className="h-full min-h-0 bg-background text-foreground" data-lab-scene={`update-${scene}`} data-lab-ready={done ? '1' : '0'}>
      <App client={boot.host} store={boot.store} />
    </div>
  );
}

const scene = (s: Scene): Story => ({ render: () => <Scene scene={s} /> });
export const FooterButton: Story = scene('button');
export const UpdateReadyPopover: Story = scene('popover');
export const UpdateDialog: Story = scene('dialog');
export const UpdatingAgents: Story = scene('updating');
export const RestartWhenIdle: Story = scene('waiting');
export const AgentFailed: Story = scene('failed');
export const AgentsOnly: Story = scene('agents-only');
export const NightlyRestartNotInstalled: Story = scene('not-applied');
export const NightlyRestartNotInstalledPill: Story = scene('not-applied-pill');

/** IDX-1597: the update card from the first second (work running), with nothing running, and the confirm after Restart now. */
export const UpdateCardWorkRunning: Story = scene('card');
export const UpdateCardNothingRunning: Story = scene('card-idle');
export const RestartConfirm: Story = scene('confirm');
