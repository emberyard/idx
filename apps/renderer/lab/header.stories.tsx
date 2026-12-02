import type { Meta, StoryObj } from '@storybook/react-vite';
import { CAPTURE_FIXTURE } from '#config';
import { useEffect, useState, type ReactNode } from 'react';
import { App } from '../src/app/App';
import { installCapturePreload } from '../harness/preloadStub';
import type { HostClient, Message, Session } from '../src/host/rpc';
import { DEFAULT_NAV } from '../src/store/nav';
import { createIdxStore, type IdxStore } from '../src/store/store';
import { createFakeHost } from '../src/test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../src/test/fixtures';

/**
 * IDX-1570: the chat header. Invented data. A labelled Chat | Terminal switch after the title, the measured total, four named panel buttons with
 * Needs you as an amber dot and a count, and one More menu for the rest. Scenes: at rest, and the More menu open.
 */
const meta = { title: 'Screens/Chat header' } satisfies Meta;
export default meta;
type Story = StoryObj;

type Scene = 'rest' | 'more' | 'quiet';
let ready = false;

function build(scene: Scene): { host: HostClient; store: IdxStore } {
  if (!ready) { installCapturePreload(); ready = true; }
  const now = Date.now();
  const ago = (min: number) => now - min * CAPTURE_FIXTURE.minuteMs;
  const projects = Object.fromEntries(['Project A', 'billing-service'].map((name, i) => [`p${i}`, makeProject({ id: `p${i}`, name, kind: 'repo', path: `/private/tmp/idx-lab/${name}`, createdAt: ago(40000), lastOpenedAt: ago(i * 90) })]));
  const personal = makeProfile({ id: 'personal', label: 'Personal', provider: 'claude', kind: 'claude-subscription' });
  const waiting = scene !== 'quiet';
  const sessions: Session[] = [makeSession({ id: 's0', projectId: 'p0', title: 'Sidebar spacing', titleSource: 'user', status: waiting ? 'needs_you' : 'idle', profileId: 'personal', kind: 'claude', model: 'claude-opus', providerSessionId: 'prov-0', createdAt: ago(900), updatedAt: ago(2), lastEventAt: ago(2), lastActivityAt: ago(2) })];
  const messages: Message[] = [
    makeMessage({ id: 'm1', sessionId: 's0', role: 'user', parts: [textPart('the rows in the sidebar sit too close; give them air without losing density')], ts: ago(30) }),
    makeMessage({ id: 'm2', sessionId: 's0', role: 'assistant', parts: [textPart('Raised the row gap by 2 px and kept the 28 px control height. I need to run the display check, which opens the app; may I?')], ts: ago(3) }),
    makeMessage({ id: 'm3', sessionId: 's0', role: 'system', parts: [{ type: 'worked', durationMs: 743_000, toolCount: 34 }], ts: ago(2) }),
  ];
  const nav = { ...DEFAULT_NAV, expanded: ['p0'] };
  const host = createFakeHost({
    'project.list': () => Object.values(projects),
    'profile.list': () => [personal],
    'account.models': () => ({ models: [{ value: 'claude-opus', displayName: 'Claude Opus', isDefault: true }], source: 'cli' as const }),
    'window.list': () => [{ id: 'w1', kind: 'project', bounds: { x: 0, y: 0, width: CAPTURE_FIXTURE.width, height: CAPTURE_FIXTURE.height }, projectIds: ['p0', 'p1'], activeProjectId: 'p0', layout: { sidebarOpen: true, activeSessionByProject: { p0: 's0' }, rightPanel: 'closed', windowRole: 'detached', nav } } as never],
    'session.list': () => sessions,
    'session.messages': () => ({ messages, pendingPermissions: [] }),
    'session.measured': () => ({ turns: 3, ms: 743_000, steps: 34 }),
    'attention.list': () => [],
  } as never);
  const store = createIdxStore('w1', {
    connection: 'open', projects, profiles: [personal], windowProjectIds: ['p0', 'p1'], activeProjectId: 'p0', sessions: Object.fromEntries(sessions.map((x) => [x.id, x])),
    activeSessionByProject: { p0: 's0' }, nav, sidebarOpen: true, view: 'chat', messages: { s0: messages }, messagesLoad: { s0: { status: 'ready', error: null } },
    permissions: waiting ? { s0: [{ id: 'perm1', sessionId: 's0', tool: 'Bash', input: { command: 'pnpm live:display' }, suggestions: [], ts: ago(3) }] } : {},
    draft: { model: 'claude-opus', mode: 'ask', profileId: 'personal' },
  } as never);
  return { host, store };
}

function Scene({ scene }: { scene: Scene }): ReactNode {
  const [boot] = useState(() => build(scene));
  const [done, setDone] = useState(false);
  useEffect(() => {
    let went = false;
    const go = () => {
      if (went || boot.store.getState().boot.status !== 'ready') return;
      went = true;
      window.setTimeout(() => {
        // IDX-1600: the one ... menu (This chat, View, Work, Panels, All actions...), not a second More.
        if (scene === 'more') document.querySelector<HTMLElement>('button[aria-label="More chat actions"]')?.click();
        window.setTimeout(() => setDone(true), 500);
      }, 900);
    };
    go();
    const off = boot.store.subscribe(go);
    return () => { off(); };
  }, [boot, scene]);
  return (
    <div className="h-full min-h-0 bg-background text-foreground" data-lab-scene={`header-${scene}`} data-lab-ready={done ? '1' : '0'}>
      <App client={boot.host} store={boot.store} />
    </div>
  );
}

const scene = (s: Scene): Story => ({ render: () => <Scene scene={s} /> });
export const HeaderNeedsYou: Story = scene('rest');
export const HeaderMoreOpen: Story = scene('more');
export const HeaderNothingWaiting: Story = scene('quiet');
