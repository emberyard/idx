import { useEffect, type ReactNode } from 'react';
import { View } from 'react-native';
import type { Attention, Permission, Project, Session } from '@idx/protocol/schemas';
import type { Connection } from '@idx/phone-core';
import { setAnswerSheet, useAnswer } from './answer';
import { AnswerSheet } from './chat/AnswerSheet';
import { previewVoice } from './chat/voice';
import { emitWake } from './live';
import { closeDrafts } from './drafts';
import { NewChatScreen, previewStarting } from './screens/NewChat';
import { useTheme } from './theme';

/** ticket 1904: the pictures of the Answer sheet and of New chat while it records and while it starts (made-up data). `shots.tsx` spreads them into its scenes. */
const now = Date.now();
const min = 60_000;
/** After the sheet has drawn what it read first, and before a picture is taken. */
const CHANGE_AFTER_MS = 50;
const proj = (id: string, name: string, ago: number) => ({ id, name, path: `/work/${name}`, kind: 'folder', createdAt: 1, lastOpenedAt: now - ago, pinned: false, archived: false }) as unknown as Project;
const PROJECTS = [proj('p', 'idx', 0), proj('p2', 'marketing-site', 40 * min), proj('p3', 'billing-service', 90 * min), proj('p4', 'docs-site', 300 * min)];
const ses = (id: string, projectId: string, title: string, status: string, ago: number) =>
  ({ id, projectId, kind: 'claude', title, status, archived: false, pinned: false, lastEventAt: now - ago, createdAt: now - ago, updatedAt: now - ago, permissionMode: 'ask', model: 'opus', profileId: 'acct' }) as unknown as Session;
const SESSIONS = [
  ses('a1', 'p', 'Clean the release branch', 'needs_you', min), ses('a2', 'p', 'Run the mobile tests after the tab bar fix', 'needs_you', 2 * min),
  ses('a3', 'p2', 'Resize the hero images for the new landing page', 'needs_you', 4 * min), ses('a4', 'p2', 'Fix the flaky sitemap test', 'error', 50 * min),
];
const ATTENTION = [
  { sessionId: 'a1', projectId: 'p', kind: 'permission', since: now - min, summary: 'Reset the branch' }, { sessionId: 'a2', projectId: 'p', kind: 'permission', since: now - 2 * min, summary: 'Run the tests' },
  { sessionId: 'a3', projectId: 'p2', kind: 'question', since: now - 4 * min, summary: 'Which crop?' }, { sessionId: 'a4', projectId: 'p2', kind: 'error', since: now - 50 * min, summary: 'Tests failed: 2 of 118. The sitemap test timed out twice.' },
] as Attention[];
const ask = (id: string, sessionId: string, over: Partial<Permission>) => ({ id, sessionId, ts: now - min, tool: 'Bash', input: {}, isQuestion: false, ...over }) as unknown as Permission;
const SERIOUS = 'git reset --hard origin/main && rm -rf ./build ./dist ./node_modules/.cache && git clean -fdx -e .env.local';
const HIGH = ask('q-high', 'a1', { input: { command: SERIOUS }, risk: { level: 'serious', reason: 'Deletes ./build, ./dist and untracked files, and throws away local changes.' } as never });
const LONG = ask('q-long', 'a1', { input: { command: Array.from({ length: 26 }, (_, i) => `rm -rf ./packages/part-${i}/dist ./packages/part-${i}/.cache`).join(' && \\\n') }, risk: { level: 'serious', reason: 'Deletes 52 folders.' } as never });
/** Ticket 2051: one loss and three scripts that each only "run a program": the lines over the command must say they are three. */
export const SCRIPTS = 'git reset --hard origin/main && ./migrate.sh prod && ./deploy.sh prod && ./notify.sh';
const LOW = ask('q-low', 'a2', { input: { command: 'pnpm --dir apps/mobile test' }, risk: { level: 'safe', reason: 'Reads files and runs the test suite.' } as never, allowAlways: true });
const QUESTION = ask('q-ask', 'a3', { tool: 'AskUserQuestion', isQuestion: true, input: { questions: [{ question: 'Which crop should the OG image use?', multiSelect: false, options: [
  { label: 'The new face box', description: 'Same as the phone' }, { label: 'Keep the old centre crop' }, { label: 'The whole picture', description: 'With bars at the sides' }, { label: 'No picture, only the title' }] }] } });
const PLAN = ask('q-plan', 'a3', { tool: 'ExitPlanMode', input: { plan: '1. Move the crop into **one helper**.\n2. Use it for the hero and the OG image.\n3. Add a picture test at 375, 402 and 440 points.\n4. Update the changelog.' } });

const never = new Promise<never>(() => undefined);
/** `waits` = what the Mac says waits when it is asked. The start of a chat never answers, so its picture stays. */
const connOf = (waits: Readonly<Record<string, Permission>>): Connection => ({
  state: 'online',
  call: async (method: string, params: { id?: string } = {}) => {
    if (method === 'session.messages') { const p = waits[params.id ?? '']; return { messages: [], pendingPermissions: p ? [p] : [] }; }
    if (method === 'account.models') return { models: [{ value: 'opus', displayName: 'Opus 5.5' }], source: 'cli' };
    if (method === 'session.create' || method === 'session.quickStart') return never;
    if (method === 'voice.status') return { ready: true };
    return null;
  },
  on: () => () => undefined, onState: () => () => undefined, onOnline: () => () => undefined,
}) as unknown as Connection;

function Opened({ chatId, conn }: { chatId: string; conn: Connection }) {
  const { c } = useTheme();
  useEffect(() => { setAnswerSheet(true); useAnswer.setState({ chatId }); return () => useAnswer.setState({ chatId: null }); }, [chatId]);
  return <View style={{ flex: 1, backgroundColor: c.background }}><AnswerSheet conn={conn} /></View>;
}
/**
 * The request changes while the sheet is open (ticket 1904: the sheet holds what was read first): the first read answers `before`, then the
 * app is woken, as on coming back to the front, and every later read answers what waits now.
 */
const changing = (chatId: string, before: Permission, after: Permission): Connection => {
  let asked = 0;
  const first = connOf({ [chatId]: before });
  const later = connOf({ [chatId]: after });
  return { ...later, call: (async (method: string, params: { id?: string } = {}) => {
    if (method !== 'session.messages' || asked++ > 0) return later.call(method as never, params as never);
    setTimeout(emitWake, CHANGE_AFTER_MS);
    return first.call(method as never, params as never);
  }) as Connection['call'] } as Connection;
};
const data = (waiting: Record<string, Permission>) => () => ({ sessions: SESSIONS, attention: ATTENTION, waiting, projects: PROJECTS });
const sheet = (chatId: string, shown: Permission | null, mac: Permission | null = shown): { data: ReturnType<typeof data>; screen: () => ReactNode } =>
  ({ data: data(shown ? { [chatId]: shown } : {}), screen: () => <Opened chatId={chatId} conn={connOf(mac ? { [chatId]: mac } : {})} /> });
const newChat = (before: () => void, record = false): { data: ReturnType<typeof data>; screen: () => ReactNode } =>
  ({ data: data({}), screen: () => { closeDrafts(); previewStarting(null); before(); return <NewChatScreen conn={connOf({})} projectId="p" autoFocus={!record} />; } });

export const ANSWER_SCENES = {
  'answer-low': sheet('a2', LOW),
  'answer-high': sheet('a1', HIGH),
  'answer-high-long': sheet('a1', LONG),
  'answer-high-scripts': sheet('a1', ask('q-scripts', 'a1', { input: { command: SCRIPTS }, risk: { level: 'serious', reason: 'Loses unsaved changes and unpushed commits' } as never })),
  'answer-question': sheet('a3', QUESTION),
  'answer-plan': sheet('a3', PLAN),
  'answer-error': sheet('a4', null),
  /** The Mac filled in another command under the same request while the sheet was open. */
  'answer-changed': { data: data({ a1: { ...LOW, id: HIGH.id, sessionId: 'a1' } }), screen: () => <Opened chatId="a1" conn={changing('a1', { ...LOW, id: HIGH.id, sessionId: 'a1' }, HIGH)} /> },
  /** Answered on the Mac meanwhile. */
  'answer-elsewhere': sheet('a2', LOW, null),
  'new-words': newChat(() => undefined),
  'new-starting': newChat(() => previewStarting('Crop the hero so a face stays in frame on a small phone, and check it on the three sizes.')),
  'new-recording': newChat(() => previewVoice({ phase: 'recording', ms: 12_000, levels: Array.from({ length: 29 }, (_, i) => 0.12 + 0.8 * Math.abs(Math.sin(i / 2.3)) * Math.abs(Math.cos(i / 5))) }), true),
};
