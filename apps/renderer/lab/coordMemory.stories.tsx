import type { Meta, StoryObj } from '@storybook/react-vite';
import { CAPTURE_FIXTURE } from '#config';
import { MASTER_CHAT } from '@idx/protocol/config-master';
import { MASTER_FRESH as F } from '@idx/protocol/config-master-memory';
import { useEffect, useState, type ReactNode } from 'react';
import { App } from '../src/app/App';
import { installCapturePreload } from '../harness/preloadStub';
import type { AskRow, HostClient, Message, Session, WorkRow } from '../src/host/rpc';
import { DEFAULT_NAV } from '../src/store/nav';
import { createIdxStore, type IdxStore } from '../src/store/store';
import { createFakeHost } from '../src/test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../src/test/fixtures';

/**
 * IDX-1591 / IDX-1608: what a coordinator chat remembers. Invented data. Scenes: the Team Lead with "Your asks" above its work rows (a repeat, a handed ask whose item is
 * Ready for review, an answered one behind its fold), the Work menu (Start fresh now, the decisions it noted), and the transcript with the fresh-start divider, closed and open.
 */
const meta = { title: 'Screens/Coordinator memory' } satisfies Meta;
export default meta;
type Story = StoryObj;

type Scene = 'asks' | 'asks-answered' | 'menu' | 'fresh' | 'fresh-open';
const PROJECTS = ['billing-service', 'marketing-site'];
let preloadReady = false;
const HOUR = 3_600_000;

function build(scene: Scene): { host: HostClient; store: IdxStore } {
  if (!preloadReady) { installCapturePreload(); preloadReady = true; }
  const now = Date.now();
  const ago = (min: number) => now - min * CAPTURE_FIXTURE.minuteMs;
  const projects = Object.fromEntries(PROJECTS.map((name, i) => [`p${i}`, makeProject({ id: `p${i}`, name, kind: 'repo', path: `/private/tmp/idx-lab/${name}`, createdAt: now - 30 * CAPTURE_FIXTURE.dayMs })]));
  const personal = makeProfile({ id: 'personal', label: 'Personal', provider: 'claude', kind: 'claude-subscription' });
  const sessions: Session[] = [
    makeSession({ id: 'tl', projectId: 'p1', title: 'Team Lead · marketing-site', titleSource: 'user', role: 'master', status: 'idle', profileId: 'personal', kind: 'claude', lastEventAt: ago(2), lastActivityAt: ago(2), createdAt: ago(3000) }),
    makeSession({ id: 'w1', projectId: 'p1', title: 'Pricing table rebuild', titleSource: 'user', status: 'working', profileId: 'personal', kind: 'claude', lastEventAt: ago(1), lastActivityAt: ago(1), createdAt: ago(300) }),
    makeSession({ id: 'w2', projectId: 'p1', title: 'Hero copy pass', titleSource: 'user', status: 'done', profileId: 'personal', kind: 'claude', lastEventAt: ago(20), lastActivityAt: ago(20), createdAt: ago(400) }),
  ];
  const wrow = (id: string, title: string, state: WorkRow['state'], owner: string, did: string, newReply = false): WorkRow => ({
    id, title, projectId: 'p1', state, closed: false, priority: 'normal', priorityBy: 'person', ticket: null, group: null, createdAt: ago(300), updatedAt: ago(5), closedAt: null, createdBy: 'master',
    owner: { sessionId: owner, missing: false, title, kind: 'claude', model: null }, chats: [], lastActivityAt: ago(2), did, needs: null, onList: true, running: { helpers: 0, jobs: 0 }, newReply,
  }) as unknown as WorkRow;
  const rows: WorkRow[] = [
    wrow('i1', 'Pricing table rebuild', 'working', 'w1', 'Rebuilt the three plan cards; testing the annual toggle'),
    wrow('i2', 'Hero copy pass', 'open', 'w2', 'Three headline options ready', true),
  ];
  const ask = (o: Partial<AskRow> & Pick<AskRow, 'id' | 'text'>): AskRow => ({
    sessionId: 'tl', projectId: 'p1', messageId: `um-${o.id}`, state: 'open', createdAt: now - 3 * HOUR, updatedAt: now - 3 * HOUR, lastAskedAt: now - 3 * HOUR, repeatCount: 1, handed: null, linked: null, answered: null,
    jump: { kind: 'asked', chatId: 'tl', messageId: `um-${o.id}` }, ...o,
  });
  const asks: AskRow[] = [
    ask({ id: 'a1', text: 'Rebuild the pricing table with an annual toggle', state: 'handed', createdAt: now - 26 * HOUR, repeatCount: 3, linked: 'working', handed: { itemId: 'i1', itemTitle: 'Pricing table rebuild', chatId: 'w1' }, jump: { kind: 'handed', chatId: 'w1', messageId: null } }),
    ask({ id: 'a2', text: 'Give the hero three headline options', state: 'handed', createdAt: now - 5 * HOUR, linked: 'review', handed: { itemId: 'i2', itemTitle: 'Hero copy pass', chatId: 'w2' }, jump: { kind: 'handed', chatId: 'w2', messageId: null } }),
    ask({ id: 'a3', text: 'Which plan is cheapest per seat?', createdAt: now - 12 * 60_000 }),
    ask({ id: 'a4', text: 'Fix the footer link colour', state: 'answered', createdAt: now - 30 * HOUR, answered: { chatId: 'tl', messageId: 'am-old' }, jump: { kind: 'answered', chatId: 'tl', messageId: 'am-old' } }),
    ask({ id: 'a5', text: 'Check the cookie banner on mobile', state: 'answered', createdAt: now - 52 * HOUR, answered: { chatId: 'tl', messageId: 'am-old2' }, jump: { kind: 'answered', chatId: 'tl', messageId: 'am-old2' } }),
  ];
  const brief = [
    F.copy.brief.intro, F.copy.brief.today('2026-12-03'),
    `${F.copy.brief.work(2, 2)}\n- Working · Pricing table rebuild · Pricing table rebuild, claude\n- Ready for review · Hero copy pass · Hero copy pass, claude`,
    `${F.copy.brief.asks}\n- "Rebuild the pricing table with an annual toggle" (asked 26 h ago, 3 times, handed to Pricing table rebuild)\n- "Which plan is cheapest per seat?" (asked 12 min ago)`,
    `${F.copy.brief.decisions}\n- Never deploy on Fridays`,
    `${F.copy.brief.exchanges(2)}\n\nOwner: Rebuild the pricing table with an annual toggle\nYou: Started a Worker for it: Pricing table rebuild.\n\nOwner: Give the hero three headline options\nYou: Handed to Hero copy pass.`,
    F.copy.brief.closing,
  ].join('\n\n');
  const tl: Message[] = [
    makeMessage({ id: 'um-a1', sessionId: 'tl', role: 'user', parts: [textPart('Rebuild the pricing table with an annual toggle')], ts: ago(1560) }),
    makeMessage({ id: 'tl1', sessionId: 'tl', role: 'assistant', parts: [textPart('Started a Worker for it: Pricing table rebuild. I will tell you when it is ready.')], ts: ago(1558) }),
    makeMessage({ id: 'um-a2', sessionId: 'tl', role: 'user', parts: [textPart('Give the hero three headline options')], ts: ago(300) }),
    makeMessage({ id: 'tl2', sessionId: 'tl', role: 'assistant', parts: [textPart('Handed to Hero copy pass. Three options are ready for your review.')], ts: ago(295) }),
    ...(scene === 'fresh' || scene === 'fresh-open' ? [
      makeMessage({ id: 'fresh:1', sessionId: 'tl', role: 'system', parts: [{ type: 'notice', kind: 'info', title: F.copy.dividerTitle, detail: brief, tone: 'info', fresh: { reason: 'share', at: ago(14), delivered: true } }], ts: ago(14) }),
      makeMessage({ id: 'um-a3', sessionId: 'tl', role: 'user', parts: [textPart('Which plan is cheapest per seat?')], ts: ago(12) }),
      makeMessage({ id: 'tl3', sessionId: 'tl', role: 'assistant', parts: [textPart('Starter is cheapest per seat at 6 dollars. Team is 9, Business is 12. The annual toggle takes 15 percent off all three.')], ts: ago(11) }),
    ] : [makeMessage({ id: 'um-a3', sessionId: 'tl', role: 'user', parts: [textPart('Which plan is cheapest per seat?')], ts: ago(12) })]),
  ];
  const nav = { ...DEFAULT_NAV, expanded: ['p0', 'p1'] };
  const host = createFakeHost({
    'project.list': () => Object.values(projects),
    'profile.list': () => [personal],
    'account.models': () => ({ models: [{ value: 'claude-opus', displayName: 'Claude Opus', isDefault: true }], source: 'cli' as const }),
    'window.list': () => [{ id: 'w1', kind: 'project', bounds: { x: 0, y: 0, width: CAPTURE_FIXTURE.width, height: CAPTURE_FIXTURE.height }, projectIds: ['p0', 'p1'], activeProjectId: 'p1',
      layout: { sidebarOpen: true, activeSessionByProject: { p1: 'tl' }, rightPanel: 'closed', windowRole: 'detached', nav } } as never],
    'session.list': () => sessions,
    'session.messages': (p: { sessionId: string }) => ({ messages: p.sessionId === 'tl' ? tl : [], pendingPermissions: [] }),
    'session.search': () => [],
    'session.mergedPrs': () => [],
    'attention.list': () => [],
    'labs.get': () => ({ features: [{ id: MASTER_CHAT.labId, name: 'Work list', what: 'w', writes: 'w', since: '0.1.86', ships: 'on', limited: { kind: 'projects' }, state: 'on', projects: [], cap: null }] }),
    'work.list': () => rows, 'work.counts': () => ({ open: 2, needsYou: 0, done: 0 }), 'work.countsByProject': () => [],
    'master.get': () => ({ sessionId: 'tl' }),
    'asks.list': () => ({ rows: asks.filter((a) => a.state !== 'answered' || scene === 'asks-answered' || scene === 'asks'), answeredCount: 2, droppedCount: 0 }),
    'decisions.list': () => ({
      project: [{ id: 'd1', scope: 'p1', text: 'Never deploy on Fridays', who: 'person_said', messageId: null, sessionId: 'tl', createdAt: now - 40 * HOUR }, { id: 'd2', scope: 'p1', text: 'Seems to prefer tables over bullet lists', who: 'inferred', messageId: null, sessionId: 'tl', createdAt: now - 20 * HOUR }],
      all: [{ id: 'd3', scope: '*', text: 'Reply in plain English, short', who: 'person_said', messageId: null, sessionId: 'tl', createdAt: now - 90 * HOUR }], projectName: 'marketing-site',
    }),
  } as never);
  const store = createIdxStore('w1', {
    connection: 'open', projects, profiles: [personal], windowProjectIds: ['p0', 'p1'], activeProjectId: 'p1',
    sessions: Object.fromEntries(sessions.map((x) => [x.id, x])), activeSessionByProject: { p1: 'tl' }, nav, sidebarOpen: true, view: 'chat',
    recentLoad: { status: 'ready', error: null },
    messages: { tl }, messagesLoad: { tl: { status: 'ready', error: null } },
    draft: { model: 'claude-opus', mode: 'ask', profileId: 'personal' },
  });
  return { host, store };
}

function Screen({ scene }: { scene: Scene }): ReactNode {
  const [boot] = useState(() => build(scene));
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let done = false;
    const put = () => {
      if (done || boot.store.getState().boot.status !== 'ready') return;
      done = true;
      boot.store.setState({ view: 'chat', activeProjectId: 'p1', activeSessionByProject: { p1: 'tl' } });
      window.setTimeout(() => {
        if (scene === 'asks-answered') document.querySelector<HTMLElement>('[data-asks-answered-toggle]')?.click();
        if (scene === 'menu') document.querySelector<HTMLElement>('[data-work-menu]')?.click();
        if (scene === 'fresh-open') document.querySelector<HTMLElement>('[data-fresh-toggle]')?.click();
        window.setTimeout(() => setReady(true), 500);
      }, 900);
    };
    put();
    const off = boot.store.subscribe(put);
    return () => { off(); };
  }, [boot, scene]);
  return (
    <div className="h-full min-h-0 bg-background text-foreground" data-lab-scene={`coord-${scene}`} data-lab-ready={ready ? '1' : '0'}>
      <App client={boot.host} store={boot.store} />
    </div>
  );
}

const scene = (name: Scene): Story => ({ render: () => <Screen scene={name} /> });
export const YourAsks: Story = scene('asks');
export const YourAsksAnswered: Story = scene('asks-answered');
export const WorkMenu: Story = scene('menu');
export const FreshStartDivider: Story = scene('fresh');
export const FreshStartOpen: Story = scene('fresh-open');
