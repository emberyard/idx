import type { Meta, StoryObj } from '@storybook/react-vite';
import { CAPTURE_FIXTURE, RESTART_RESUME } from '#config';
import { useEffect, useState, type ReactNode } from 'react';
import { App } from '../src/app/App';
import { showCarriedOn } from '../src/chat/restartNotice';
import { installCapturePreload } from '../harness/preloadStub';
import type { HostClient, Message, Session } from '../src/host/rpc';
import { DEFAULT_NAV } from '../src/store/nav';
import { createIdxStore, type IdxStore } from '../src/store/store';
import { createFakeHost } from '../src/test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../src/test/fixtures';
import { LabSettings } from './settingsLab';

/**
 * Ticket 1382: carrying chats on after a restart (on by default). Invented data. Scenes: the one notice after a launch, a chat with the
 * "Continued after restart" line where it carried on, a chat that was not carried on (Continue, and one line saying why), and the Settings row.
 */
const meta = { title: 'Screens/Restart' } satisfies Meta;
export default meta;
type Story = StoryObj;

type Scene = 'notice' | 'continued' | 'held';

const PROJECTS = ['billing-service', 'marketing-site', 'ios-app'];
let preloadReady = false;

function build(scene: Scene): { host: HostClient; store: IdxStore; open: string } {
  if (!preloadReady) { installCapturePreload(); preloadReady = true; }
  const now = Date.now();
  const ago = (min: number) => now - min * CAPTURE_FIXTURE.minuteMs;
  const projects = Object.fromEntries(PROJECTS.map((name, i) => [`p${i}`, makeProject({ id: `p${i}`, name, kind: 'repo', path: `/private/tmp/idx-lab/${name}`, createdAt: now - 30 * CAPTURE_FIXTURE.dayMs, lastOpenedAt: ago(i * 30) })]));
  const personal = makeProfile({ id: 'personal', label: 'Personal', provider: 'claude', kind: 'claude-subscription' });
  const open = scene === 'held' ? 's1' : 's0';
  const sessions: Session[] = [
    makeSession({ id: 's0', projectId: 'p0', title: 'Rename customer_id to account_id in the billing service', titleSource: 'user', status: 'working', profileId: 'personal', kind: 'claude', model: 'claude-opus', permissionMode: 'bypass', lastEventAt: ago(0), lastActivityAt: ago(0), createdAt: ago(80), updatedAt: ago(0) }),
    makeSession({ id: 's1', projectId: 'p0', title: 'Nightly export to the warehouse', titleSource: 'user', status: 'idle', profileId: 'personal', kind: 'claude', model: 'claude-opus', lastEventAt: ago(4), lastActivityAt: ago(4), createdAt: ago(60), updatedAt: ago(4),
      restartInterrupt: { at: ago(2), was: 'working', last: ago(4), held: 'app-loop' } }),
    makeSession({ id: 's2', projectId: 'p1', title: 'Hero copy and pricing table', titleSource: 'user', status: 'working', profileId: 'personal', kind: 'claude', lastEventAt: ago(1), lastActivityAt: ago(1), createdAt: ago(50), updatedAt: ago(1) }),
    makeSession({ id: 's3', projectId: 'p2', title: 'Haptics on send and allow', titleSource: 'user', status: 'working', profileId: 'personal', kind: 'claude', lastEventAt: ago(1), lastActivityAt: ago(1), createdAt: ago(40), updatedAt: ago(1) }),
    makeSession({ id: 's4', projectId: 'p0', title: 'Refund flow for partial captures', titleSource: 'user', status: 'done', profileId: 'personal', kind: 'claude', lastEventAt: ago(90), lastActivityAt: ago(90), createdAt: ago(200), updatedAt: ago(90) }),
  ];
  const tool = (id: string, command: string, at: number): Message[] => [
    makeMessage({ id: `${id}-u`, role: 'assistant', parts: [{ type: 'tool_use', id, name: 'Bash', input: { command } }], ts: ago(at) }),
    makeMessage({ id: `${id}-r`, role: 'user', parts: [{ type: 'tool_result', id, output: 'ok', isError: false }], ts: ago(at) }),
  ];
  const s0: Message[] = [
    makeMessage({ id: 'a1', sessionId: 's0', role: 'user', parts: [textPart('rename customer_id to account_id everywhere in the billing service and its tests, then run the suite')], ts: ago(30) }),
    makeMessage({ id: 'a2', sessionId: 's0', role: 'assistant', parts: [textPart('Renaming the column first, then the model, the API and the tests. 41 files use it.')], ts: ago(29) }),
    ...tool('t1', 'rg -l customer_id src test | wc -l', 28).map((m) => ({ ...m, sessionId: 's0' })),
    makeMessage({ id: 'r1', sessionId: 's0', role: 'system', parts: [{ type: 'notice', kind: 'restarted', title: RESTART_RESUME.copy.continuedRow, detail: RESTART_RESUME.copy.continuedAuto, tone: 'info' }], ts: ago(3) }),
    makeMessage({ id: 'a3', sessionId: 's0', role: 'user', parts: [textPart(RESTART_RESUME.note)], ts: ago(3) }),
    makeMessage({ id: 'a4', sessionId: 's0', role: 'assistant', parts: [textPart('The working tree has the migration and 23 of 41 files renamed; nothing was half written. Carrying on with src/api and the tests.')], ts: ago(2) }),
    ...tool('t2', 'pnpm test --filter billing', 1).map((m) => ({ ...m, sessionId: 's0' })),
  ];
  const s1: Message[] = [
    makeMessage({ id: 'b1', sessionId: 's1', role: 'user', parts: [textPart('add a nightly export of the invoices table to the warehouse, parquet, partitioned by day')], ts: ago(20) }),
    makeMessage({ id: 'b2', sessionId: 's1', role: 'assistant', parts: [textPart('Writing the export job and its schedule. Then a dry run against yesterday.')], ts: ago(19) }),
    makeMessage({ id: 'b3', sessionId: 's1', role: 'system', parts: [{ type: 'notice', kind: 'restarted', title: RESTART_RESUME.copy.row, detail: RESTART_RESUME.copy.rowDetail, tone: 'info' }], ts: ago(2) }),
  ];
  const messages: Record<string, Message[]> = { s0, s1 };
  const nav = { ...DEFAULT_NAV, expanded: ['p0', 'p1', 'p2'] };
  const host = createFakeHost({
    'project.list': () => Object.values(projects),
    'profile.list': () => [personal],
    'account.models': () => ({ models: [{ value: 'claude-opus', displayName: 'Claude Opus', isDefault: true }], source: 'cli' as const }),
    'window.list': () => [{ id: 'w1', kind: 'project', bounds: { x: 0, y: 0, width: CAPTURE_FIXTURE.width, height: CAPTURE_FIXTURE.height }, projectIds: ['p0', 'p1', 'p2'], activeProjectId: 'p0',
      layout: { sidebarOpen: true, activeSessionByProject: { p0: open }, rightPanel: 'closed', windowRole: 'detached', nav } } as never],
    'session.list': () => sessions,
    'session.messages': (p: { sessionId: string }) => ({ messages: messages[p.sessionId] ?? [], pendingPermissions: [] }),
    'session.search': () => [],
    'session.mergedPrs': () => [],
    'session.restartCarriedOn': () => null,
    'attention.list': () => [],
  } as never);
  const store = createIdxStore('w1', {
    connection: 'open', projects, profiles: [personal], windowProjectIds: ['p0', 'p1', 'p2'], activeProjectId: 'p0',
    sessions: Object.fromEntries(sessions.map((x) => [x.id, x])), activeSessionByProject: { p0: open }, nav, sidebarOpen: true, view: 'chat',
    recentLoad: { status: 'ready', error: null },
    messages: { [open]: messages[open]! }, messagesLoad: { [open]: { status: 'ready', error: null } },
    draft: { model: 'claude-opus', mode: 'ask', profileId: 'personal' },
  });
  return { host, store, open };
}

/** Outlines what this change added, so the picture shows it at a glance. */
function outline(selector: string): void {
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) return;
  el.style.outline = '2px solid #f5a524';
  el.style.outlineOffset = '6px';
  el.style.borderRadius = '6px';
}

function RestartScreen({ scene }: { scene: Scene }): ReactNode {
  const [boot] = useState(() => build(scene));
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let done = false;
    const put = () => {
      if (done || boot.store.getState().boot.status !== 'ready') return;
      done = true;
      boot.store.setState({ view: 'chat', activeProjectId: 'p0', activeSessionByProject: { p0: boot.open } });
      window.setTimeout(() => {
        if (scene === 'notice') showCarriedOn({ sessionIds: ['s0', 's2', 's3'], at: Date.now() }, () => undefined);
        window.setTimeout(() => {
          outline(scene === 'held' ? '[data-notice="restarted"]' : '[data-notice="restarted"][data-state="continued"]');
          if (scene === 'notice') outline('[data-sonner-toast], [role="status"]');
          setReady(true);
        }, 500);
      }, 700);
    };
    put();
    const off = boot.store.subscribe(put);
    return () => { off(); };
  }, [boot, scene]);
  return (
    <div className="h-full min-h-0 bg-background text-foreground" data-lab-scene={`restart-${scene}`} data-lab-ready={ready ? '1' : '0'}>
      <App client={boot.host} store={boot.store} />
    </div>
  );
}

function SettingsRow(): ReactNode {
  useEffect(() => {
    let tries = 0;
    const t = window.setInterval(() => {
      const row = document.querySelector<HTMLElement>('[data-setting-key="autoContinueInterrupted"]');
      if (row || ++tries > 60) {
        window.clearInterval(t);
        if (row) { row.scrollIntoView({ block: 'center' }); row.style.outline = '2px solid #f5a524'; row.style.outlineOffset = '4px'; row.style.borderRadius = '6px'; }
      }
    }, 100);
    return () => window.clearInterval(t);
  }, []);
  return <LabSettings page="general" mode="empty" />;
}

const scene = (name: Scene): Story => ({ render: () => <RestartScreen scene={name} /> });
export const CarriedOnNotice: Story = scene('notice');
export const ContinuedLine: Story = scene('continued');
export const NotCarriedOn: Story = scene('held');
export const SettingsAfterRestart: Story = { render: () => <SettingsRow /> };
