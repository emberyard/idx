import { useEffect, useState } from 'react';
import { Linking, LogBox, View } from 'react-native';
LogBox.ignoreAllLogs();
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import type { ChatResult, Message, Permission, Profile, Project, Session } from '@idx/protocol/schemas';
import type { Connection, ToolCardData } from '@idx/phone-core';
import { featureSince } from '@idx/protocol/config-compat';
import { NewChatScreen } from './screens/NewChat';
import { ResultDetailScreen } from './screens/ResultDetail';
import { ResultsScreen } from './screens/Results';
import { ActivityScreen } from './screens/Activity';
import { InboxV2 } from './screens/InboxV2';
import { ChatScreen } from './screens/Chat';
import { ComingSoon } from './screens/ComingSoon';
import { PairScreen } from './screens/Pair';
import { ProjectDetail } from './screens/ProjectDetail';
import { ProjectsScreen } from './screens/Projects';
import { SearchScreen } from './screens/Search';
import { UpdateNeededScreen } from './screens/UpdateNeeded';
import { UsageScreen } from './screens/Usage';
import { CodeBlock, Prose } from './screens/ChatParts';
import { ToolCard } from './chat/ToolCard';
import { TabBar } from './tabs';
import { useApp } from './store';
import { Screen, T } from './ui';
import { TYPE, useTheme } from './theme';

/**
 * Layout inventory only. Compiled in when EXPO_PUBLIC_PHONE_SHOTS=1. A normal build never enters this.
 * `idx://shot/<id>` switches the screen so `simctl openurl` can open each one. Data is fixture-only.
 */
const now = Date.now();
const hour = 60 * 60 * 1000;
const project = { id: 'p', name: 'idx', path: '/work/idx', kind: 'folder', createdAt: 1, lastOpenedAt: now, pinned: true, archived: false } as unknown as Project;
const site = { id: 'p2', name: 'marketing-site', path: '/work/site', kind: 'folder', createdAt: 1, lastOpenedAt: now - hour, pinned: false, archived: false } as unknown as Project;
const profile = { id: 'acct', provider: 'claude', label: 'Personal', metered: false } as unknown as Profile;

const LONG = [
  'The crop keeps a face inside the frame on a phone.',
  '',
  '| Viewport | Width | Crop |',
  '| --- | --- | --- |',
  '| iPhone SE | 375 | face box, biased up |',
  '| iPhone 16 Pro Max | 440 | same anchor, wider gutters |',
  '| iPad | not this app | unchanged |',
  '',
  '- keep the face inside the frame',
  '- do not centre on the artboard',
  '- leave a 12pt margin on the small phone',
  '',
  '1. Measure the safe area',
  '2. Bias the anchor upward',
  '3. Re-export the OG image only after the phone crop is signed off',
  '',
  '```diff',
  '- const anchor = height / 2;',
  '+ const anchor = height * 0.38; // face box — this line is intentionally long so a narrow phone shows whether the code well scrolls sideways or clips the tail of the sentence',
  '```',
  '',
  '```tsx',
  'export function crop(box: { x: number; faceTop: number; w: number; h: number }) {',
  '  return { x: box.x, y: Math.max(0, box.faceTop - 12), w: box.w, h: box.h };',
  '}',
  '```',
].join('\n');

const session = { id: 's', projectId: 'p', kind: 'claude', title: 'Hero image crop', status: 'idle', archived: false, lastEventAt: now, permissionMode: 'default', model: 'Opus' } as unknown as Session;
const waiting = { id: 's2', projectId: 'p', kind: 'claude', title: 'Allow the resize script', status: 'idle', archived: false, lastEventAt: now - 1000, permissionMode: 'default' } as unknown as Session;
const running = { id: 's3', projectId: 'p2', kind: 'codex', title: 'Rewrite the footer', status: 'working', archived: false, lastEventAt: now - 2000 } as unknown as Session;
const earlier = { id: 's4', projectId: 'p2', kind: 'claude', title: 'Yesterday’s palette pass', status: 'idle', archived: false, lastEventAt: now - 26 * hour } as unknown as Session;

const messages: Message[] = [
  { id: 'm1', sessionId: 's', role: 'user', parts: [{ type: 'text', text: 'Crop the hero so a face stays in frame on a small phone, and show me the table, the list and the diff.' }], ts: now - 5000 },
  {
    id: 'm2', sessionId: 's', role: 'assistant', ts: now - 4000,
    parts: [
      { type: 'tool_use', id: 'tu1', name: 'Edit', input: { file_path: 'src/Hero.tsx', old_string: 'const anchor = height / 2;', new_string: 'const anchor = height * 0.38; // face box — this line is intentionally long so a narrow phone shows whether the diff row scrolls sideways or clips' } },
      { type: 'text', text: LONG },
    ],
  },
  { id: 'm3', sessionId: 's', role: 'tool', ts: now - 3000, parts: [{ type: 'tool_result', id: 'tu1', output: 'Updated src/Hero.tsx\ntests: 42 passed\n', isError: false }] },
  { id: 'm4', sessionId: 's', role: 'system', ts: now - 2000, parts: [{ type: 'files_changed', files: [{ path: 'src/Hero.tsx', add: 8, del: 2 }], diff: true }] },
];

const result: ChatResult = {
  sessionId: 's', projectId: 'p', replyId: 'r', summaryId: 'sum', spokenSummary: 'Fixed the crop so faces stay inside the frame.', finishedAt: now, outcome: 'done',
  files: { count: 1, add: 8, del: 2, list: [{ path: 'src/Hero.tsx', add: 8, del: 2 }], diff: true }, workedMs: 14000, steps: 3,
  detail: {
    happened: ['The hero crop now keeps faces inside the frame on a phone.', 'A table of viewports is in the reply.'],
    why: ['The old crop was centred, so faces were cut off on the small phone.'],
    notDone: ['The OG image still uses the old crop.'],
    question: 'Change the OG image too?',
    checks: [{ id: 'build', label: 'Build', ok: true }, { id: 'typecheck', label: 'Typecheck', ok: false }],
  },
};

const permission = {
  id: 'perm1', sessionId: 's2', ts: now - 1000, tool: 'Bash', title: 'Run the resize',
  risk: { level: 'medium' }, held: false, isQuestion: false,
} as unknown as Permission;

const diffCard: ToolCardData = {
  id: 'tu1', name: 'Edit', state: 'done', output: 'Updated src/Hero.tsx',
  input: { file_path: 'src/Hero.tsx', old_string: 'const anchor = height / 2;', new_string: 'const anchor = height * 0.38;' },
  diff: {
    file: 'src/Hero.tsx', added: 1, removed: 1,
    lines: [
      { kind: 'del', text: 'const anchor = height / 2;' },
      { kind: 'add', text: 'const anchor = height * 0.38; // face box — this line is intentionally long so a narrow phone shows whether the diff row scrolls sideways or clips' },
      { kind: 'ctx', text: 'return { x, y: anchor };' },
    ],
  },
};

const conn = {
  call: async (method: string) => {
    if (method === 'session.messages') return { messages, pendingPermissions: [permission] };
    if (method === 'session.result') return result;
    if (method === 'session.results') return [result];
    if (method === 'account.models') return { models: [{ value: 'opus', displayName: 'Opus' }], source: 'cli' };
    if (method === 'project.cards') return { cards: [{ projectId: 'p', branch: 'feat/hero-crop', changed: 1, ahead: 2 }] };
    if (method === 'labs.get') return { features: [] };
    if (method === 'session.search') return [{ messageId: 'm2', sessionId: 's', projectId: 'p', cli: 'claude', ts: now, snippet: 'keep the face inside the frame' }];
    if (method === 'search.status') return { index: 'ready' };
    if (method === 'usage.get') return { enabled: true, accounts: [{ label: 'Claude', provider: 'claude', state: 'ok', windows: [{ id: 'five_hour', label: '5 hours', percent: 42 }, { id: 'seven_day', label: 'Week', percent: 81 }] }] };
    return {};
  },
  on: () => () => undefined,
  onState: () => () => undefined,
  onCompat: () => () => undefined,
  onOnline: () => () => undefined,
  start: () => undefined,
  stop: () => undefined,
  resume: async () => undefined,
} as unknown as Connection;

export const SHOTS = ['pair', 'search', 'results', 'result', 'activity', 'inbox', 'chat', 'parts', 'update', 'soon', 'new', 'projects', 'project', 'usage', 'tabs'] as const;
export type ShotId = (typeof SHOTS)[number];

function which(url: string | null): ShotId {
  const name = url?.match(/shot\/([a-z0-9-]+)/)?.[1];
  return (SHOTS as readonly string[]).includes(name ?? '') ? (name as ShotId) : 'inbox';
}

function seed(screen: ShotId): void {
  const paired = screen !== 'pair';
  useApp.setState({
    hosts: paired ? [{ origin: 'http://shot.local', deviceId: 'd', token: 'ab'.repeat(32), label: 'Mac', pairedAt: 1 }] : [],
    conn: 'online', homeLoaded: true, v2: true, labs: [],
    projects: [project, site], profiles: [profile],
    sessions: { s: session, s2: waiting, s3: running, s4: earlier },
    attention: [
      { sessionId: 's2', projectId: 'p', kind: 'permission', since: now - 1000, summary: 'Run the resize' },
      { sessionId: 's', projectId: 'p', kind: 'done', since: now, summary: 'Fixed the crop.' },
    ],
    snoozes: [],
    usage: { enabled: true, accounts: [
      { label: 'Claude', provider: 'claude', windows: [{ id: 'five_hour', percent: 42 }, { id: 'seven_day', percent: 81 }] },
      { label: 'Codex', provider: 'codex', windows: [{ id: 'five_hour', percent: 96 }] },
    ] },
    compat: { source: 'hello', hostVersion: '0.1.63', protocol: { current: 1, min: 1 }, features: new Set(['results.v1']), phoneMin: null, phoneLatest: null, verdict: 'ok' },
    cards: { p: { projectId: 'p', branch: 'feat/hero-crop' } as never },
    tab: screen === 'projects' || screen === 'project' ? 'projects' : screen === 'search' ? 'search' : screen === 'activity' ? 'activity' : 'inbox',
    route: { name: 'inbox' },
    waiting: { s2: permission },
  });
}

function Body({ screen }: { screen: ShotId }) {
  if (screen === 'pair') return <PairScreen />;
  if (screen === 'search') return <Shell><SearchScreen conn={conn} /></Shell>;
  if (screen === 'results') return <ResultsScreen conn={conn} />;
  if (screen === 'result') return <ResultDetailScreen conn={conn} id="s" />;
  if (screen === 'activity') return <Shell><ActivityScreen /></Shell>;
  if (screen === 'projects') return <Shell><ProjectsScreen conn={conn} /></Shell>;
  if (screen === 'project') return <Shell><ProjectDetail id="p" conn={conn} /></Shell>;
  if (screen === 'usage') return <UsageScreen conn={conn} />;
  if (screen === 'new') return <NewChatScreen conn={conn} />;
  if (screen === 'update') return <UpdateNeededScreen kind="appOld" hostVersion="0.1.40" minVersion={featureSince('pair.native')} origin="http://shot.local" onTryAgain={() => undefined} />;
  if (screen === 'soon') return <Shell><ComingSoon tab="search" /></Shell>;
  if (screen === 'chat') return <ChatScreen id="s" conn={conn} />;
  if (screen === 'parts') return <Parts />;
  return <Shell><InboxV2 conn={conn} /></Shell>;
}

/** ChatParts on their own: prose (table, lists, fenced code) and one tool card. Tap the card to open the diff. */
function Parts() {
  return (
    <Screen testID="screen-parts">
      <T style={TYPE.title} testID="parts-title">Output</T>
      <View testID="parts-prose"><Prose text={LONG} /></View>
      <CodeBlock text={'const anchor = height * 0.38; // face box — this line is intentionally long so a narrow phone shows whether the code well scrolls sideways or clips'} />
      <ToolCard card={diffCard} />
    </Screen>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <View style={{ flex: 1 }} testID="shell-v2">
      <View style={{ flex: 1 }}>{children}</View>
      <TabBar />
    </View>
  );
}

/** How long each screen stays up for a headless capture. `simctl openurl` raises an "Open in IDX?" alert, so the inventory walks on this clock instead. */
const STEP_MS = 4500;

export function ShotApp() {
  const [screen, setScreen] = useState<ShotId>('pair');
  const { name } = useTheme();
  useEffect(() => {
    seed(screen);
  }, [screen]);
  useEffect(() => {
    const started = Date.now();
    const id = setInterval(() => {
      const i = Math.min(SHOTS.length - 1, Math.floor((Date.now() - started) / STEP_MS));
      setScreen(SHOTS[i]!);
    }, 200);
    const sub = Linking.addEventListener('url', ({ url }) => setScreen(which(url)));
    return () => { clearInterval(id); sub.remove(); };
  }, []);
  return (
    <SafeAreaProvider>
      <StatusBar style={name === 'dark' ? 'light' : 'dark'} />
      <Body screen={screen} />
    </SafeAreaProvider>
  );
}
