import { useEffect, useState, type ReactNode } from 'react';
import { useApp } from './store';
import { View } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import type { Attention, Permission, PrCheck, PrInfo, Project, Session, Snooze } from '@idx/protocol/schemas';
import type { Connection } from '@idx/phone-core';
import { SCRIPTS } from './shots-answer';
import { closeSender, sendQueue } from './sender';
import { bareOptions, chatsOptions, useNavTheme, workOptions } from './nav';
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
export function Under({ options, pushed, children }: { options: ReturnType<typeof bareOptions>; pushed?: boolean; children: ReactNode }) {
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

type Scene = { pr?: typeof DRAWN_PR; data: () => Data; net?: 'online' | 'connecting' | 'offline' | 'unpaired'; loaded?: boolean; screen: (k: string) => ReactNode };
/** Ticket 2040: the Inbox drawing's own data (same rows, same lengths of names), so the screen can be laid over it. */
const ago2 = (m: number) => m * min;
const drawnChat = (id: string, projectId: string, title: string, status: string, m: number, extra: Partial<Session> = {}): Session => chat(id, projectId, 'claude', title, status, ago2(m), { profileId: 'other', ...extra });
// The high one carries the Mac's own sentence for that command; the app adds the rest of what it loses.
const DRAWN_ASKS = (): Record<string, Permission> => ({
  h: asks('h', 'Reset', 'git reset --hard origin/main && rm -rf ./build ./dist && git clean -fd', 'serious', { risk: { level: 'serious', reason: 'Deletes 2 paths: ./build, ./dist' } } as Partial<Permission>),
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
export const drawnInbox = (): Data => ({
  projects: PROJECTS,
  sessions: [...DRAWN_NEEDS.map(([id, p, title, m]) => drawnChat(id, p, title, 'needs_you', m)), ...drawnRest().sessions],
  attention: [...DRAWN_NEEDS.map(([id, p, , m]) => mark(id, p, id === 'q' ? 'question' : 'permission', ago2(m), 'Run it')), ...drawnRest().attention],
  waiting: DRAWN_ASKS(),
});
const drawnEmpty = (): Data => ({ projects: PROJECTS, ...drawnRest(), waiting: {} });
/**
 * The rarer cards: a chat a restart cut off, one stopped at a prompt on the Mac, one that failed, one whose pull request fails, two low requests and
 * a message that did not go. The Inbox lists the oldest first: `ages` (minutes) gives the drawing's top of the list, or the foot brought up for it.
 */
type Ages = Record<'c' | 't' | 'f' | 'k' | 'l' | 'l2' | 'u', number>;
const AT_TOP: Ages = { c: 15, t: 12, f: 9, k: 8, l: 5, l2: 3, u: 2 };
const AT_FOOT: Ages = { l: 5, l2: 3, u: 2, c: 1.5, t: 1.2, f: 1, k: 0.5 };
const rare = (ages: Ages) => (): Data => ({
  projects: PROJECTS,
  sessions: [
    drawnChat('c', 'p', 'Rename the settings keys', 'needs_you', ages.c, { restartInterrupt: { at: now - ago2(ages.c), was: 'waiting' } } as unknown as Partial<Session>),
    drawnChat('t', 'p', 'Release notes for this week', 'needs_you', ages.t, { handoff: { terminalId: 't1' } } as unknown as Partial<Session>),
    drawnChat('f', 'p', 'Add an is_sorted helper', 'error', ages.f, { lastError: 'The agent\u2019s process stopped' }),
    drawnChat('k', 'p', 'Hero image crop', 'idle', ages.k),
    drawnChat('l', 'p', 'Run the mobile tests after the tab bar fix', 'needs_you', ages.l), drawnChat('l2', 'p3', 'Audit the billing export', 'needs_you', ages.l2),
    chat('u', 'p2', 'cursor', 'Rewrite the footer', 'idle', ago2(ages.u), { profileId: 'other' }),
  ],
  attention: [mark('k', 'p', 'done', ago2(ages.k), 'Finished'), mark('t', 'p', 'permission', ago2(ages.t), 'Prompt'), mark('f', 'p', 'error', ago2(ages.f), 'The agent\u2019s process stopped'), mark('l', 'p', 'permission', ago2(ages.l), 'Run it'), mark('l2', 'p3', 'permission', ago2(ages.l2), 'Run it')],
  waiting: { l: asks('l', 'Run tests', 'pnpm --dir apps/mobile test', 'safe'), l2: asks('l2', 'Run the typecheck', 'pnpm typecheck', 'safe') },
});
const drawnRare = rare(AT_TOP);
const DRAWN_PR = { k: { pr: { number: 41, state: 'OPEN', checks: 'failing', draft: false, url: 'https://github.com/o/r/pull/41' } as PrInfo, checks: [{ name: 'typecheck', workflow: 'CI', state: 'FAIL', bucket: 'fail', link: '', startedAt: null, completedAt: null }] as PrCheck[] } };
/** A message the Mac did not take, held by the phone's own queue while the scene stands. */
function Unsent({ age, children }: { age: number; children: ReactNode }) {
  useState(() => {
    const held = JSON.stringify([{ clientId: 'c1', chatId: 'u', text: 'Also update the sitemap.', pictures: [], at: now - ago2(age), state: 'failed', error: 'send timed out' }]);
    sendQueue.open({ getItem: () => held, setItem: () => undefined, removeItem: () => undefined } as never);
    return null;
  });
  useEffect(() => () => closeSender(), []);
  return <>{children}</>;
}
const rareWork = (ages: Ages) => {
  const Page = drawnWork(rare(ages));
  return () => <Unsent age={ages.u}><Page /></Unsent>;
};
const DRAWN_RESULTS: Record<string, [number, string[], string]> = { v1: [2, ['Typecheck'], 'The OG image still uses the old crop.'], v2: [2, [], 'Added the helper and two cases for empty lists.'], v3: [5, [], 'The rules now live in one table.'] };
export const drawnConn = (data: () => Data): Connection => {
  const base = connOf(data);
  return { ...base, call: async (method: string, params: { id?: string; sessionId?: string } = {}) => {
    if (method === 'pr.checks') return DRAWN_PR[params.sessionId as 'k'] ?? null;
    if (method !== 'session.result') return base.call(method as 'project.cards', params as never);
    const [files, failed, said] = DRAWN_RESULTS[params.id ?? ''] ?? [0, [], ''];
    return { spokenSummary: said, files: { count: files }, detail: { checks: failed.map((label) => ({ label, ok: false })) } };
  } } as unknown as Connection;
};
export const drawnWork = (data: () => Data) => { const c = drawnConn(data); return () => <Under options={workOptions()}><WorkScreen conn={c} /></Under>; };
/** Ticket 2037: the drawing's own data (same rows, same lengths of names), so the screens can be laid over it. */
const DRAWN: Array<[string, string, string, string, string, number]> = [
  ['a1', 'p', 'claude', 'Update the changelog', 'idle', 20_000], ['a2', 'p3', 'claude', 'Audit the billing export', 'working', min],
  ['a3', 'p', 'claude', 'Clean the release branch', 'needs_you', min], ['a4', 'p', 'claude', 'Run the mobile tests after the tab bar fix', 'needs_you', 2 * min],
  ['a5', 'p2', 'claude', 'Resize the hero images for the new landing page', 'needs_you', 4 * min], ['a6', 'p2', 'cursor', 'Rewrite the footer', 'working', 4 * min],
  ['a7', 'p2', 'claude', 'Update the changelog', 'idle', 6 * min], ['a8', 'p', 'claude', 'Crop the OG image to match', 'needs_you', 6 * min],
];
const DRAWN_PROJECTS = [project('p', 'idx'), project('p2', 'marketing-site'), project('p3', 'billing-service'), { ...project('q', 'quick'), quick: true } as Project];
const drawn = (): Data => ({
  projects: DRAWN_PROJECTS,
  snoozes: ['z1', 'z2'].map((id) => ({ sessionId: id, projectId: 'p2', wakeAt: null, since: now - hour }) as Snooze),
  sessions: [
    chat('pin', 'p', 'claude', 'Release notes for this week', 'idle', 25 * hour, { pinned: true }),
    ...DRAWN.map(([id, p, kind, title, status, ago]) => chat(id, p, kind, title, status, ago)),
    chat('loose', 'q', 'claude', 'A question with no folder', 'idle', hour),
    chat('z1', 'p2', 'claude', 'Later one', 'idle', 30 * hour), chat('z2', 'p2', 'claude', 'Later two', 'idle', 31 * hour),
  ],
  attention: [...['a3', 'a4', 'a8'].map((id, i) => mark(id, 'p', 'permission', (i + 1) * min, 'Run it')), mark('a5', 'p2', 'permission', 4 * min, 'Run it'), mark('a7', 'p2', 'done', 6 * min, 'Finished')],
  waiting: Object.fromEntries(['a3', 'a4', 'a5', 'a8'].map((id) => [id, asks(id, 'Run it', 'pnpm build', 'safe')])),
});
const PAGE_ROWS: Array<[string, string, number, string, number?]> = [
  ['Clean the release branch', 'needs_you', min, ''], ['Run the mobile tests after the tab bar fix', 'needs_you', 2 * min, ''], ['Update the changelog', 'idle', 20_000, 'Add the 0.174 notes to the changelog'],
  ['Hero image crop', 'done', 9 * min, ''], ['Add an is_sorted helper', 'done', 31 * min, ''], ['Move the approval rules into one place', 'done', hour, ''],
  ['Wire the usage meter into the header', 'idle', 4 * hour, 'Put the usage meter in the header please'], ['Release notes for this week', 'idle', 25 * hour, 'Write the release notes for this week'], ['Wire the usage meter into the header', 'idle', 73 * hour, 'Can the usage meter go under the title?'],
];
const drawnPage = (): Data => ({
  projects: DRAWN_PROJECTS,
  snoozes: [{ sessionId: 'z1', projectId: 'p', wakeAt: null, since: now - hour } as Snooze],
  sessions: [...PAGE_ROWS.map(([title, status, ago, preview], i) => chat(`g${i}`, 'p', 'claude', title, status === 'done' ? 'idle' : status, ago, preview ? { preview } : {})), chat('z1', 'p', 'claude', 'Later one', 'idle', 90 * hour)],
  attention: PAGE_ROWS.flatMap(([, status, ago], i) => (status === 'needs_you' ? [mark(`g${i}`, 'p', 'permission', ago, 'Run it')] : status === 'done' ? [mark(`g${i}`, 'p', 'done', ago, 'Finished')] : [])),
  waiting: Object.fromEntries(['g0', 'g1'].map((id) => [id, asks(id, 'Run it', 'pnpm build', 'safe')])),
});
const drawnSearch = (): Data => ({
  projects: [...DRAWN_PROJECTS, { ...project('ic', 'image-crop'), lastOpenedAt: now - 48 * hour } as Project],
  sessions: [chat('s1', 'p', 'claude', 'Hero image crop', 'idle', 9 * min), chat('s2', 'p', 'claude', 'Move the approval rules into one place', 'idle', hour)],
  attention: [mark('s1', 'p', 'done', 9 * min, 'Finished'), mark('s2', 'p', 'done', hour, 'Finished')],
  waiting: {},
});
const searchConn = {
  ...connOf(drawnSearch),
  call: async (method: string) => (method === 'session.search' ? [
    { sessionId: 's1', projectId: 'p', messageId: 'm1', role: 'user', ts: now - 9 * min, snippet: 'keep the face in frame when you crop', cli: 'claude', matches: [] },
    { sessionId: 's2', projectId: 'p', messageId: 'm2', role: 'assistant', ts: now - hour, snippet: 'the same crop of the rules table goes in', cli: 'claude', matches: [] },
  ] : method === 'project.cards' ? { cards: [{ projectId: 'ic', branch: 'main' }] } : { state: 'ready' }),
} as unknown as Connection;
const drawnCards = { ...connOf(drawn), call: async (method: string) => (method === 'project.cards' ? { cards: [{ projectId: 'p', branch: 'feat/hero-crop', dirty: 3, unpushed: 2 }, { projectId: 'p2', branch: 'main' }, { projectId: 'p3', branch: 'main' }] } : {}) } as unknown as Connection;
/** What the Mac answers for the project page's chats: files changed by the new replies, what the two same-titled chats did. */
const PAGE_RESULTS: Record<string, [number, string]> = { g2: [0, 'Added the 0.174 notes'], g7: [0, 'Draft is ready'], g3: [2, 'Cropped the hero.'], g4: [2, 'Added is_sorted.'], g5: [5, 'Moved the rules.'], g6: [1, 'Added the meter to the header'], g8: [1, 'Moved it under the title'] };
const pageConn = {
  ...drawnCards,
  call: async (method: string, params: { id?: string } = {}) => {
    if (method !== 'session.result') return drawnCards.call(method as 'project.cards', {} as never);
    const [files, said] = PAGE_RESULTS[params.id ?? ''] ?? [0, ''];
    return { spokenSummary: said, files: { count: files }, detail: { checks: [] } };
  },
} as unknown as Connection;
function Searching({ children }: { children: ReactNode }) {
  useEffect(() => { useApp.setState({ chatsQuery: 'crop', chatsSearching: true }); }, []);
  return <>{children}</>;
}

const drawnScripts = (): Data => { const d = drawnInbox(); return { ...d, waiting: { ...d.waiting, h: { ...d.waiting.h!, input: { command: SCRIPTS }, risk: { level: 'serious', reason: 'Loses unsaved changes and unpushed commits' } as never } } }; };

export const WORK_SCENES: Record<string, Scene> = {
  'draw-inbox': { data: drawnInbox, screen: drawnWork(drawnInbox) },
  /** Ticket 2051: a high request whose title only counts the other steps. */
  'inbox-high-scripts': { data: drawnScripts, screen: drawnWork(drawnScripts) },
  'draw-inbox-rare': { data: drawnRare, pr: DRAWN_PR, screen: rareWork(AT_TOP) },
  'draw-inbox-more': { data: rare(AT_FOOT), pr: DRAWN_PR, screen: rareWork(AT_FOOT) },
  'draw-inbox-empty': { data: drawnEmpty, screen: drawnWork(drawnEmpty) },
  'draw-inbox-away': { data: drawnInbox, net: 'offline', screen: drawnWork(drawnInbox) },
  'draw-chats': { data: drawn, screen: () => <Under options={chatsOptions()}><ChatsScreen conn={drawnCards} /></Under> },
  'draw-project': { data: drawnPage, screen: () => <Under options={bareOptions()} pushed><ProjectScreen conn={pageConn} projectId="p" /></Under> },
  'draw-search': { data: drawnSearch, screen: () => <Under options={chatsOptions()}><Searching><ChatsScreen conn={searchConn} /></Searching></Under> },
  inbox: { data: queue, screen: work(queue) },
  'work-review': { data: review, screen: work(review) },
  'work-calm': { data: calm, screen: work(calm) },
  'work-many': { data: many, screen: work(many) },
  'inbox-empty': { data: EMPTY, screen: work(EMPTY) },
  'inbox-offline': { data: EMPTY, net: 'offline', loaded: false, screen: work(EMPTY) },
  'inbox-cached': { data: queue, net: 'offline', screen: work(queue) },
  'inbox-unpaired': { data: queue, net: 'unpaired', screen: work(queue) },
  project: { data: queue, screen: () => <Under options={bareOptions()} pushed><ProjectScreen conn={conn} projectId="p" /></Under> },
  /** Few chats, so the Later fold at the foot is on the first screen. */
  'chats-later': { data: few, screen: () => <Under options={chatsOptions()} pushed><ChatsScreen conn={conn} /></Under> },
  chats: { data: queue, screen: () => <Under options={chatsOptions()} pushed><ChatsScreen conn={conn} /></Under> },
};
