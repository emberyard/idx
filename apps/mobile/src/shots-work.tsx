import type { ReactNode } from 'react';
import { View } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import type { Attention, Permission, Project, Session, Snooze } from '@idx/protocol/schemas';
import type { Connection } from '@idx/phone-core';
import { largeOptions, chatsOptions, useNavTheme, workOptions } from './nav';
import { ChatsScreen, ProjectScreen } from './screens/Chats';
import { WorkScreen } from './screens/Work';
import { useTheme } from './theme';

/**
 * ticket 1904: the pictures of the Work screen (made-up data), drawn under the system's own header as in the app. `shots.tsx` spreads them into its scenes, so an
 * id here wins over an older one.
 */
const now = Date.now();
const min = 60_000;
const hour = 60 * min;
const project = (id: string, name: string): Project => ({ id, name, path: `/work/${name}`, kind: 'folder', createdAt: 1, lastOpenedAt: now - hour, pinned: id === 'p', archived: false }) as unknown as Project;
const PROJECTS = [project('p', 'idx'), project('p2', 'marketing-site'), project('p3', 'billing-service'), project('p4', 'docs-site')];
const chat = (id: string, projectId: string, kind: string, title: string, status: string, ago: number, extra: Partial<Session> = {}): Session =>
  ({ id, projectId, kind, title, status, archived: false, pinned: false, lastEventAt: now - ago, createdAt: now - ago - hour, updatedAt: now - ago, permissionMode: 'ask', model: 'auto', profileId: 'acct', ...extra }) as unknown as Session;
const mark = (sessionId: string, projectId: string, kind: string, ago: number, summary: string): Attention => ({ sessionId, projectId, kind, since: now - ago, summary }) as Attention;
const asks = (sessionId: string, title: string, command: string, level: string, extra: Partial<Permission> = {}): Permission =>
  ({ id: `w-${sessionId}`, sessionId, ts: now - 2 * min, tool: 'Bash', title, input: { command }, isQuestion: false, risk: { level, reason: '' }, ...extra }) as unknown as Permission;

type Data = { sessions: Session[]; attention: Attention[]; waiting: Record<string, Permission>; projects: Project[]; snoozes?: Snooze[] };
const RESULTS: Array<[string, string, string, string, number]> = [
  ['d1', 'p', 'claude', 'Hero image crop', 9], ['d2', 'p2', 'cursor', 'Rewrite the pricing table for the small phone', 14], ['d4', 'p', 'claude', 'Add an is_sorted helper', 31],
  ['d5', 'p4', 'gemini', 'Draft the follow-up email', 48], ['d6', 'p', 'claude', 'Move the approval rules into one place', 75], ['d7', 'p3', 'codex', 'Totals are off by one cent', 130], ['d8', 'p2', 'claude', 'Alt text for every picture', 200],
];
const queue = (): Data => ({
  projects: PROJECTS,
  snoozes: [{ sessionId: 'o1', projectId: 'p2', wakeAt: null, since: now - hour } as Snooze, { sessionId: 'o4', projectId: 'p', wakeAt: null, since: now - hour } as Snooze],
  sessions: [
    chat('n1', 'p', 'claude', 'Run the mobile tests after the tab bar fix', 'needs_you', 2 * min),
    chat('n2', 'p2', 'cursor', 'Resize the hero images for the new landing page', 'needs_you', 4 * min),
    chat('n3', 'p', 'claude', 'Clean the release branch', 'needs_you', min),
    chat('n4', 'p4', 'claude', 'Pick a crop for the OG image', 'needs_you', 6 * min),
    ...RESULTS.map(([id, p, kind, title, ago]) => chat(id, p, kind, title, 'idle', ago * min)),
    chat('r1', 'p2', 'cursor', 'Rewrite the footer', 'working', 30_000, { activity: { step: 'Running pnpm test', since: now - 72_000 }, turnStartedAt: now - 4 * min }),
    chat('r2', 'p3', 'claude', 'Audit the billing export', 'working', min, { activity: { step: 'Reading export.ts', since: now - 41_000 }, turnStartedAt: now - 11 * min }),
    ...['h1', 'h2', 'h3'].map((id, i) => chat(id, 'p3', 'claude', `Check part ${i + 1}`, 'working', min)),
    // Two chats with one title, in two projects: the Chats list still tells them apart (ticket 2001).
    chat('t1', 'p', 'claude', 'Update the changelog', 'idle', 20_000),
    chat('t2', 'p2', 'claude', 'Update the changelog', 'idle', 25_000),
    chat('e1', 'p', 'claude', 'Release notes for this week', 'idle', 26 * hour, { pinned: true }),
    chat('e2', 'p2', 'cursor', 'Fix the flaky sitemap test', 'error', 3 * hour),
    ...Array.from({ length: 12 }, (_, i) => chat(`o${i}`, PROJECTS[i % 4]!.id, 'claude', ['Wire the usage meter into the header', 'Audit phone copy for developer words', 'Fix the sidebar order test', 'Check the build on the small phone'][i % 4]!, 'idle', (4 + i * 7) * hour)),
  ],
  attention: [
    mark('n3', 'p', 'permission', min, 'Reset the branch'), mark('n1', 'p', 'permission', 2 * min, 'Run the tests'), mark('n2', 'p2', 'permission', 4 * min, 'Run the resize script on every image'), mark('n4', 'p4', 'question', 6 * min, 'Asks a question'),
    ...RESULTS.map(([id, p, , , ago]) => mark(id, p, 'done', ago * min, 'Finished')),
    mark('t2', 'p2', 'done', 25_000, 'Finished'),
  ],
  waiting: {
    n1: asks('n1', 'Run the tests', 'pnpm --dir apps/mobile test', 'safe'),
    n2: asks('n2', 'Run the resize script on every image', 'node resize.mjs --all --q 82', 'caution'),
    n3: asks('n3', 'Reset the branch and delete build folders', 'git reset --hard origin/main && rm -rf ./build ./dist', 'serious'),
    n4: asks('n4', 'Which crop?', '', 'safe', { tool: 'AskUserQuestion', isQuestion: true, input: { questions: [{ question: 'Which crop should the OG image use?', multiSelect: false, options: [{ label: 'The new face box' }, { label: 'The old centre crop' }] }] } }),
  },
});
/** Nothing waits: the results are at the top. */
const review = (): Data => { const d = queue(); return { ...d, sessions: d.sessions.filter((x) => x.status !== 'needs_you'), attention: d.attention.filter((a) => a.kind === 'done'), waiting: {} }; };
/** Nothing to answer, judge or follow. */
const calm = (): Data => { const d = review(); return { ...d, sessions: d.sessions.filter((x) => x.status !== 'working'), attention: [] }; };
/** Nine requests: four rows and "5 more". */
const many = (): Data => {
  const d = queue();
  const ids = Array.from({ length: 5 }, (_, i) => `m${i}`);
  return {
    ...d, sessions: [...d.sessions, ...ids.map((id, i) => chat(id, 'p3', 'claude', `Install the packages for part ${i + 1}`, 'needs_you', (20 + i) * min))],
    attention: [...d.attention, ...ids.map((id, i) => mark(id, 'p3', 'permission', (20 + i) * min, 'Install packages'))],
    waiting: { ...d.waiting, ...Object.fromEntries(ids.map((id) => [id, asks(id, 'Install packages', 'npm install --no-audit', 'safe')])) },
  };
};
const few = (): Data => { const d = queue(); return { ...d, projects: d.projects.slice(0, 2), sessions: d.sessions.filter((x) => ['n1', 'e1', 'd1', 'o1', 'o4'].includes(x.id)), attention: d.attention.filter((a) => a.sessionId === 'n1' || a.sessionId === 'd1') }; };
const EMPTY = (): Data => ({ sessions: [], attention: [], waiting: {}, projects: [] });

const connOf = (data: () => Data): Connection => ({
  call: async (method: string, params: { id?: string } = {}) => {
    if (method === 'session.messages') { const p = data().waiting[params.id ?? '']; return { messages: [], pendingPermissions: p ? [p] : [] }; }
    if (method === 'session.result') {
      const [files, failed] = params.id === 'd1' ? [2, 1] : params.id === 'd2' ? [4, 0] : params.id === 'd6' ? [11, 2] : params.id === 'd5' ? [0, 0] : [3, 0];
      const said: Record<string, string> = { d1: 'Cropped the hero so faces stay inside the frame on narrow screens.', d2: 'The pricing table now stacks into one column. Totals line up.', d4: 'Added is_sorted and used it in two places.', d5: 'Drafted a short follow-up. It is not sent.', d6: 'Moved the approval rules into one file.' };
      return { spokenSummary: said[params.id ?? ''] ?? 'Done. See the changes.', files: { count: files }, detail: { checks: Array.from({ length: failed }, () => ({ ok: false })) } };
    }
    if (method === 'orchestration.links') return { rows: ['h1', 'h2', 'h3'].map((id) => ({ sessionId: id, mainId: 'r2' })) };
    if (method === 'project.cards') return { cards: [{ projectId: 'p', branch: 'feat/hero-crop', dirty: 3, unpushed: 2 }] };
    return {};
  },
  on: () => () => undefined,
  resume: async () => undefined,
}) as unknown as Connection;

const Stack = createNativeStackNavigator<{ root: undefined; page: undefined }>();
/** The system header as `PhoneNav` sets it, with one screen (or that screen on top of another, for its Back). */
export function Under({ options, pushed, children }: { options: ReturnType<typeof largeOptions>; pushed?: boolean; children: ReactNode }) {
  const { c } = useTheme();
  const theme = useNavTheme();
  const page = () => <>{children}</>;
  return (
    <NavigationContainer theme={theme} {...(pushed ? { initialState: { routes: [{ name: 'root' }, { name: 'page' }] } } : {})}>
      <Stack.Navigator screenOptions={{ headerTintColor: c.foreground, headerStyle: { backgroundColor: c.background }, headerTitleStyle: { color: c['foreground-strong'] }, contentStyle: { backgroundColor: c.background } }}>
        <Stack.Screen name="root" options={pushed ? {} : options}>{pushed ? () => <View /> : page}</Stack.Screen>
        <Stack.Screen name="page" options={options}>{page}</Stack.Screen>
      </Stack.Navigator>
    </NavigationContainer>
  );
}
const work = (data: () => Data) => { const conn = connOf(data); return () => <Under options={workOptions()}><WorkScreen conn={conn} /></Under>; };
const conn = connOf(queue);

type Scene = { data: () => Data; net?: 'online' | 'connecting' | 'offline' | 'unpaired'; loaded?: boolean; screen: (k: string) => ReactNode };
/** Ticket 2040: the Inbox drawing's own data (same rows, same lengths of names), so the screen can be laid over it. */
const ago2 = (m: number) => m * min;
const drawnChat = (id: string, projectId: string, title: string, status: string, m: number, extra: Partial<Session> = {}): Session => chat(id, projectId, 'claude', title, status, ago2(m), { profileId: 'other', ...extra });
const DRAWN_ASKS = (): Record<string, Permission> => ({
  h: asks('h', 'Reset', 'git reset --hard origin/main && rm -rf ./build ./dist && git clean -fd', 'serious', { risk: { level: 'serious', reason: 'Loses unsaved changes and unpushed commits. Deletes build, dist and new files.' } } as Partial<Permission>),
  l: asks('l', 'Run tests', 'pnpm --dir apps/mobile test', 'safe'),
  m: asks('m', 'Resize', 'node scripts/resize.mjs --all --out public/img --quality 82', 'caution', { risk: { level: 'caution', reason: 'May replace images already in public/img.' } } as Partial<Permission>),
  q: asks('q', 'Which crop?', '', 'safe', { tool: 'AskUserQuestion', isQuestion: true, input: { questions: [{ question: 'Which crop should the OG image use?', multiSelect: false, options: [{ label: 'The new face box' }, { label: 'Keep the old centre crop' }] }] } }),
});
const drawnRest = () => ({
  sessions: [
    drawnChat('v1', 'p', 'Hero image crop', 'idle', 9), drawnChat('v2', 'p', 'Add an is_sorted helper', 'idle', 31, { profileId: 'acct' }), drawnChat('v3', 'p', 'Move the approval rules into one place', 'idle', 60),
    chat('w1', 'p2', 'cursor', 'Rewrite the footer', 'working', ago2(4), { profileId: 'other', turnStartedAt: now - ago2(4), activity: { step: 'Running the footer tests', since: now - ago2(4) } }),
    drawnChat('w2', 'p3', 'Audit the billing export', 'working', 1, { profileId: 'acct', turnStartedAt: now - ago2(1), activity: { step: 'Reading the export script', since: now - ago2(1) } }),
  ],
  attention: [mark('v1', 'p', 'done', ago2(9), 'Finished'), mark('v2', 'p', 'done', ago2(31), 'Finished'), mark('v3', 'p', 'done', ago2(60), 'Finished')],
});
const DRAWN_NEEDS: Array<[string, string, string, number]> = [
  ['h', 'p', 'Clean the release branch', 6], ['l', 'p', 'Run the mobile tests after the tab bar fix', 4], ['m', 'p2', 'Resize the hero images for the new landing page', 2], ['q', 'p', 'Crop the OG image to match', 1],
];
const drawnInbox = (): Data => ({
  projects: PROJECTS,
  sessions: [...DRAWN_NEEDS.map(([id, p, title, m]) => drawnChat(id, p, title, 'needs_you', m)), ...drawnRest().sessions],
  attention: [...DRAWN_NEEDS.map(([id, p, , m]) => mark(id, p, id === 'q' ? 'question' : 'permission', ago2(m), 'Run it')), ...drawnRest().attention],
  waiting: DRAWN_ASKS(),
});
const drawnEmpty = (): Data => ({ projects: PROJECTS, ...drawnRest(), waiting: {} });
/** The rarer cards: two low requests, a chat a restart cut off, one stopped at a prompt on the Mac and one that failed. */
const drawnRare = (): Data => ({
  projects: PROJECTS,
  sessions: [
    drawnChat('c', 'p', 'Rename the settings keys', 'needs_you', 15, { restartInterrupt: { at: now - ago2(15) } } as unknown as Partial<Session>),
    drawnChat('t', 'p', 'Release notes for this week', 'needs_you', 12, { handoff: { terminalId: 't1' } } as unknown as Partial<Session>),
    drawnChat('f', 'p', 'Add an is_sorted helper', 'error', 9, { lastError: 'The agent\u2019s process stopped' }),
    drawnChat('l', 'p', 'Run the mobile tests after the tab bar fix', 'needs_you', 5), drawnChat('l2', 'p3', 'Audit the billing export', 'needs_you', 3),
  ],
  attention: [mark('c', 'p', 'permission', ago2(15), 'Cut off'), mark('t', 'p', 'permission', ago2(12), 'Prompt'), mark('f', 'p', 'error', ago2(9), 'The agent\u2019s process stopped'), mark('l', 'p', 'permission', ago2(5), 'Run it'), mark('l2', 'p3', 'permission', ago2(3), 'Run it')],
  waiting: { l: asks('l', 'Run tests', 'pnpm --dir apps/mobile test', 'safe'), l2: asks('l2', 'Run the typecheck', 'pnpm typecheck', 'safe') },
});
const DRAWN_RESULTS: Record<string, [number, string[], string]> = { v1: [2, ['Typecheck'], 'The OG image still uses the old crop.'], v2: [2, [], 'Added the helper and two cases for empty lists.'], v3: [5, [], 'The rules now live in one table.'] };
const drawnWork = (data: () => Data) => {
  const base = connOf(data);
  const c = { ...base, call: async (method: string, params: { id?: string } = {}) => {
    if (method !== 'session.result') return base.call(method as 'project.cards', params as never);
    const [files, failed, said] = DRAWN_RESULTS[params.id ?? ''] ?? [0, [], ''];
    return { spokenSummary: said, files: { count: files }, detail: { checks: failed.map((label) => ({ label, ok: false })) } };
  } } as unknown as Connection;
  return () => <Under options={workOptions()}><WorkScreen conn={c} /></Under>;
};

export const WORK_SCENES: Record<string, Scene> = {
  'draw-inbox': { data: drawnInbox, screen: drawnWork(drawnInbox) },
  'draw-inbox-rare': { data: drawnRare, screen: drawnWork(drawnRare) },
  'draw-inbox-empty': { data: drawnEmpty, screen: drawnWork(drawnEmpty) },
  'draw-inbox-away': { data: drawnInbox, net: 'offline', screen: drawnWork(drawnInbox) },
  inbox: { data: queue, screen: work(queue) },
  'work-review': { data: review, screen: work(review) },
  'work-calm': { data: calm, screen: work(calm) },
  'work-many': { data: many, screen: work(many) },
  'inbox-empty': { data: EMPTY, screen: work(EMPTY) },
  'inbox-offline': { data: EMPTY, net: 'offline', loaded: false, screen: work(EMPTY) },
  'inbox-cached': { data: queue, net: 'offline', screen: work(queue) },
  'inbox-unpaired': { data: queue, net: 'unpaired', screen: work(queue) },
  project: { data: queue, screen: () => <Under options={largeOptions('idx')} pushed><ProjectScreen conn={conn} projectId="p" /></Under> },
  /** Few chats, so the Later fold at the foot is on the first screen. */
  'chats-later': { data: few, screen: () => <Under options={chatsOptions()} pushed><ChatsScreen conn={conn} /></Under> },
  chats: { data: queue, screen: () => <Under options={chatsOptions()} pushed><ChatsScreen conn={conn} /></Under> },
};
