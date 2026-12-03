import type { Meta, StoryObj } from '@storybook/react-vite';
import { CAPTURE_FIXTURE, MASTER_CHAT } from '#config';
import { useEffect, useState, type ReactNode } from 'react';
import { App } from '../src/app/App';
import { installCapturePreload } from '../harness/preloadStub';
import type { HostClient, Session } from '../src/host/rpc';
import { DEFAULT_NAV } from '../src/store/nav';
import { createIdxStore, type IdxStore } from '../src/store/store';
import { createFakeHost } from '../src/test/fakeHost';
import { usePrefs } from '../src/theme/prefs';
import { makeMessage, makePermission, makeProfile, makeProject, makeSession, textPart } from '../src/test/fixtures';

/**
 * ticket 1264: the All chats page and the sidebar's Pinned / Settled groups, on realistic content: many projects, long titles, pinned, working,
 * waiting, failed, settled and archived chats. `n` chats in all (2,000 for the frame-time check).
 */
const meta = { title: 'Chats' } satisfies Meta;
export default meta;
type Story = StoryObj;

type Scene = 'page' | 'selected' | 'empty' | 'archived' | 'sidebar' | 'big' | 'sections' | 'all-chats-work' | 'col-both' | 'col-chats-folded' | 'col-projects-folded';
/** ticket 1563: the one-column sidebar scenes (Chats and Projects sections, each open or folded). */
const isColumn = (scene: Scene): boolean => scene.startsWith('col-');
const QUICK_TITLES = ['Draft a reply to the landlord', 'Packing list for Lisbon', 'Weekend ideas', 'Quick maths on the lease', 'Recipe for dal', 'Letter to the council', 'Gift ideas', 'Shell one-liner for renames', 'Book summary', 'Birthday plan', 'Fix a recipe', 'Translate a note'];

const PROJECTS = ['idx', 'billing-service', 'marketing-site', 'ios-app', 'data-pipeline', 'design-system', 'infra', 'docs'];
const TITLES = [
  'Sidebar overhaul: rows, marks and the usage footer',
  'Approve the migration that moves put-away chats into Archive',
  'Invoice PDF renders the wrong currency symbol for JPY',
  'Which port should the preview server use?',
  'Typecheck failed in the protocol package after the schema change',
  'Release notes for 0.1.89',
  'One status and title model for sidebar and Inbox',
  'Lighthouse score below 90 on mobile',
  'Push notifications for approvals',
  'Refund flow for partial captures',
  'Rename customer_id to account_id everywhere in the billing service and its tests',
  'Dynamic Type at the largest size',
  'Nightly export to the warehouse',
  'Cookie banner wording',
  'Load test the checkout endpoint at 2k rps',
  'Haptics on send and allow',
  'Hero copy and pricing table',
  'Diagnostics: name live agent processes apart from chats',
  'Image CDN migration',
  'TestFlight build 214 crashes on launch',
];
// Unique titles for the long tail (a picture with the same title in several groups is not believable).
const VERBS = ['Fix', 'Speed up', 'Document', 'Test', 'Redesign', 'Remove'];
const THINGS = ['the login redirect loop', 'invoice rounding', 'the onboarding emails', 'webhook retries', 'the settings search', 'dark mode charts', 'CSV export'];
const WHERE = ['', ' on Safari', ' for teams', ' in staging', ' after the 2.3 upgrade'];
const titleFor = (i: number): string => (i < TITLES.length ? TITLES[i]! : `${VERBS[i % 6]} ${THINGS[Math.floor(i / 6) % 7]}${WHERE[Math.floor(i / 42) % 5]}`);
const PREVIEWS = [
  'can you look at why the rows jump when a reply lands and make them hold still under the pointer',
  'the PDF shows ¥ as a box on the Linux renderer, fonts maybe?',
  'write the migration and a dry run first, nothing destructive',
  'run the suite and tell me which tests are flaky on CI',
  'draft the release notes from the merged PRs since 0.1.88',
];

let preloadReady = false;

function build(scene: Scene): { host: HostClient; store: IdxStore } {
  if (!preloadReady) { installCapturePreload(); preloadReady = true; }
  const now = Date.now();
  const n = scene === 'big' ? 2000 : 160;
  const ago = (min: number) => now - min * CAPTURE_FIXTURE.minuteMs;
  const projects = Object.fromEntries(PROJECTS.map((name, i) => [`p${i}`, makeProject({ id: `p${i}`, name, kind: 'repo', path: `/private/tmp/idx-lab/${name}`, createdAt: now - 30 * CAPTURE_FIXTURE.dayMs, lastOpenedAt: ago(i * 30) })]));
  const personal = makeProfile({ id: 'personal', label: 'Personal', provider: 'claude', kind: 'claude-subscription' });
  const gemini = makeProfile({ id: 'gemini', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' });
  const sessions: Session[] = [];
  for (let i = 0; i < n; i++) {
    // Activity spreads from a minute ago to a few weeks ago.
    const min = i < 12 ? i * 3 + 1 : Math.round(30 + i * i * 0.9);
    const status: Session['status'] = i === 0 || i === 4 || i === 9 ? 'working' : i === 2 || i === 6 ? 'needs_you' : i === 7 ? 'error' : i % 5 === 0 ? 'done' : 'idle';
    const g = i % 7 === 3;
    sessions.push(makeSession({
      id: `s${i}`, projectId: `p${i % PROJECTS.length}`, title: titleFor(i), titleSource: 'user', status, preview: PREVIEWS[i % PREVIEWS.length],
      profileId: g ? 'gemini' : 'personal', kind: g ? 'gemini' : 'claude', model: g ? undefined : 'claude-opus',
      pinned: i === 1 || i === 5 || i === 15 || i === 33, createdAt: ago(min + 40), updatedAt: ago(min), lastEventAt: ago(min), lastActivityAt: ago(min),
    }));
  }
  const archived = Array.from({ length: 24 }, (_, i) => makeSession({
    id: `z${i}`, projectId: `p${i % PROJECTS.length}`, title: `${TITLES[(i + 7) % TITLES.length]!} (old)`, titleSource: 'user', archived: true, archivedAt: ago(5000 + i * 60),
    createdAt: ago(9000 + i * 60), updatedAt: ago(9000 + i * 60), lastEventAt: ago(9000 + i * 60), lastActivityAt: ago(9000 + i * 60),
  }));
  const attention = [
    { sessionId: 's2', projectId: 'p2', kind: 'permission', since: ago(7) },
    { sessionId: 's6', projectId: 'p6', kind: 'question', since: ago(19) },
    { sessionId: 's7', projectId: 'p7', kind: 'error', since: ago(22), summary: 'Typecheck failed' },
    { sessionId: 's3', projectId: 'p3', kind: 'done', since: ago(10) },
    { sessionId: 's11', projectId: 'p3', kind: 'done', since: ago(34) },
    ...(isColumn(scene) ? [{ sessionId: 'qs3', projectId: 'q3', kind: 'question', since: ago(11) }] : []),
  ] as never;
  const permissions = { s2: [makePermission({ id: 'pa', sessionId: 's2', tool: 'Bash', input: { command: 'pnpm migrate --archive-put-away' }, ts: ago(7) })] };
  const messages = (sessionId: string) => [
    makeMessage({ id: `${sessionId}-1`, sessionId, role: 'user', parts: [textPart(PREVIEWS[0]!)], ts: ago(30) }),
    makeMessage({ id: `${sessionId}-2`, sessionId, role: 'assistant', parts: [textPart('The rows re-sort the moment a reply lands, so the one under your pointer moves. I hold the order while the pointer or focus is in the sidebar and apply it a moment after you leave; the rows slide into place instead of jumping.')], ts: ago(28) }),
    makeMessage({ id: `${sessionId}-3`, sessionId, role: 'user', parts: [textPart('good. also keep the open chat selected while it moves')], ts: ago(20) }),
    makeMessage({ id: `${sessionId}-4`, sessionId, role: 'assistant', parts: [textPart('Done: the selection follows the chat, not the row index. Tests cover hover, keyboard focus and a re-sort during both.')], ts: ago(18) }),
  ];
  const ids = PROJECTS.map((_, i) => `p${i}`);
  const quickProjects: Record<string, ReturnType<typeof makeProject>> = {};
  if (isColumn(scene)) {
    QUICK_TITLES.forEach((title, i) => {
      quickProjects[`q${i}`] = makeProject({ id: `q${i}`, name: title, kind: 'sandbox', createdAt: ago(i * 90 + 5) });
      sessions.push(makeSession({ id: `qs${i}`, projectId: `q${i}`, title, titleSource: 'user', status: i === 3 ? 'needs_you' : 'idle', createdAt: ago(i * 90 + 5), updatedAt: ago(i * 90 + 5), lastEventAt: ago(i * 90 + 5), lastActivityAt: ago(i * 90 + 5) }));
    });
  }
  // IDX-1587: the Work view scene: a few threads of work over the first chats, the Lab on, the view remembered as Work.
  const wid = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
  const wref = (sessionId: string, role: 'owner' | 'helper' = 'owner') => ({ sessionId, role, addedAt: ago(90), missing: false, title: null, state: 'idle' as const });
  const witem = (n: number, title: string, chats: ReturnType<typeof wref>[], state: string, priority: string, ticket: string | null, needs: string | null = null) => ({
    id: wid(n), title, projectId: null, state, closed: state === 'done', priority, priorityBy: 'person', ticket, createdAt: ago(300), updatedAt: ago(5), closedAt: null,
    createdBy: 'person', owner: null, chats, lastActivityAt: ago(2), did: null, needs,
  });
  const workRows = [
    witem(1, 'Sidebar calm-down', [wref('s0'), wref('s1', 'helper')], 'working', 'high', 'IDX-101'),
    witem(2, 'Limits and exports', [wref('s2'), wref('s6', 'helper')], 'needs_you', 'high', 'IDX-102', 'answer'),
    witem(3, 'Landing page', [wref('s4'), wref('s8', 'helper')], 'working', 'normal', 'IDX-103'),
    witem(4, 'Small fixes', [wref('s9'), wref('s11', 'helper')], 'working', 'low', null),
  ];
  if (scene === 'all-chats-work') { try { localStorage.setItem(MASTER_CHAT.workView.viewKey, 'work'); } catch { /* lab only */ } }
  const nav = { ...DEFAULT_NAV, expanded: ['p1', 'p2'], otherOpen: true };
  const host = createFakeHost({
    'project.list': () => [...Object.values(projects), ...(isColumn(scene) ? QUICK_TITLES.map((title, i) => makeProject({ id: `q${i}`, name: title, kind: 'sandbox', createdAt: ago(i * 90 + 5) })) : [])],
    'profile.list': () => [personal, gemini],
    'account.models': () => ({ models: [{ value: 'claude-opus', displayName: 'Claude Opus', isDefault: true }], source: 'cli' as const }),
    'window.list': () => [{ id: 'w1', kind: 'project', bounds: { x: 0, y: 0, width: CAPTURE_FIXTURE.width, height: CAPTURE_FIXTURE.height }, projectIds: ids.slice(0, 4), activeProjectId: 'p0',
      layout: { sidebarOpen: true, activeSessionByProject: { p0: 's0' }, rightPanel: 'closed', windowRole: 'detached', nav } } as never],
    'session.list': (p: { includeArchived?: boolean }) => (p?.includeArchived ? [...sessions, ...archived] : sessions),
    'session.messages': (p: { sessionId: string }) => ({ messages: messages(p.sessionId), pendingPermissions: [] }),
    'session.search': () => [],
    'session.mergedPrs': () => [],
    'attention.list': () => attention,
    ...(scene === 'all-chats-work' || isColumn(scene) ? {
      'labs.get': () => ({ features: [{ id: MASTER_CHAT.labId, name: 'Work list', what: 'w', writes: 'w', since: '0.1.86', ships: 'on', limited: { kind: 'projects' }, state: 'on', projects: [], cap: null }] }),
      'work.list': () => workRows, 'work.counts': () => ({ open: 4, needsYou: 1, done: 0 }),
    } : {}),
  } as never);
  const store = createIdxStore('w1', {
    connection: 'open', projects: { ...projects, ...quickProjects }, profiles: [personal, gemini], windowProjectIds: ids.slice(0, 4), activeProjectId: 'p0',
    sessions: Object.fromEntries(sessions.map((x) => [x.id, x])), activeSessionByProject: { p0: 's0' }, nav,
    permissions, attention, sidebarOpen: true, view: scene === 'sidebar' || scene === 'sections' || isColumn(scene) ? 'chat' : 'chats', chatsFor: null,
    archiveByProject: { p0: 3, p1: 3, p2: 3, p3: 3, p4: 3, p5: 3, p6: 3, p7: 3 },
    recentLoad: { status: 'ready', error: null },
    messages: { s0: messages('s0') }, messagesLoad: { s0: { status: 'ready', error: null } },
    draft: { model: 'claude-opus', mode: 'ask', profileId: 'personal' },
  });
  return { host, store };
}

function ChatsScreen({ scene }: { scene: Scene }): ReactNode {
  const [boot] = useState(() => build(scene));
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let done = false;
    const put = () => {
      if (done || boot.store.getState().boot.status !== 'ready') return;
      done = true;
      if (scene === 'sections') {
        // ticket 1264 (part 2): two sections of your own, one with chats, one empty (cleared when the story leaves).
        usePrefs.getState().update({ chatSections: [{ id: 'sec1', name: 'Launch week', open: true, chatIds: ['s3', 's8', 's13'] }, { id: 'sec2', name: 'Ideas', open: true, chatIds: [] }] });
      }
      if (scene === 'col-chats-folded') usePrefs.getState().update({ sidebarFolds: { chats: false } });
      if (scene === 'col-projects-folded') usePrefs.getState().update({ sidebarFolds: { projects: false } });
      // Projects folded: the chat in front is one with no project (a project chat in front would open Projects for it).
      boot.store.setState(scene === 'col-projects-folded' ? { view: 'chat', activeProjectId: 'q0', activeSessionByProject: { ...boot.store.getState().activeSessionByProject, q0: 'qs0' } } : scene === 'sidebar' || scene === 'sections' || isColumn(scene) ? { view: 'chat', activeProjectId: 'p0' } : { view: 'chats', chatsFor: null, chatsOpened: 1, chatsStartFilter: null });
      window.setTimeout(() => {
        if (scene === 'selected') {
          const boxes = [...document.querySelectorAll<HTMLInputElement>('[data-all-chat] input[type="checkbox"]')];
          boxes[1]?.click();
          boxes[2]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
          boxes[5]?.click();
          document.querySelector<HTMLElement>('[data-all-chat="s5"]')?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        }
        if (scene === 'empty') {
          const el = document.querySelector<HTMLInputElement>('[data-all-chats-page] input[type="search"], [data-all-chats-page] input');
          if (el) { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, 'kubernetes autoscaler'); el.dispatchEvent(new Event('input', { bubbles: true })); }
        }
        if (scene === 'sidebar') {
          document.querySelector<HTMLElement>('[data-testid="settled-fold"]')?.click();
          // The end of the list: Settled, unfolded, and View all chats.
          window.setTimeout(() => document.querySelector('[data-testid="sidebar-view-all-chats"], [data-section-id="projects"]')?.scrollIntoView({ block: 'end' }), 150);
        }
        window.setTimeout(() => setReady(true), 400);
      }, 700);
    };
    put();
    const off = boot.store.subscribe(put);
    return () => { off(); if (scene === 'sections') usePrefs.getState().update({ chatSections: [] }); if (isColumn(scene)) usePrefs.getState().update({ sidebarFolds: {} }); };
  }, [boot, scene]);
  return (
    <div className="h-full min-h-0 bg-background text-foreground" data-lab-scene={`chats-${scene}`} data-lab-ready={ready ? '1' : '0'}>
      <App client={boot.host} store={boot.store} />
    </div>
  );
}

const scene = (name: Scene): Story => ({ render: () => <ChatsScreen scene={name} /> });
export const AllChats: Story = scene('page');
export const AllChatsSelected: Story = scene('selected');
export const AllChatsNoMatch: Story = scene('empty');
export const AllChatsArchived: Story = scene('archived');
export const AllChats2000: Story = scene('big');
export const AllChatsWork: Story = scene('all-chats-work');
export const SidebarPinnedSettled: Story = scene('sidebar');
export const SidebarSections: Story = scene('sections');
export const ColumnBothOpen: Story = scene('col-both');
export const ColumnChatsFolded: Story = scene('col-chats-folded');
export const ColumnProjectsFolded: Story = scene('col-projects-folded');
