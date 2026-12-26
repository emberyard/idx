import { useEffect, useState, type ReactNode } from 'react';
import type { Attention, ChatResult, Message, Permission, PrCheck, PrInfo, Project, Session } from '@idx/protocol/schemas';
import type { Connection } from '@idx/phone-core';
import { setDraft } from './drafts';
import { useReview } from './review';
import { ChangesScreen } from './screens/Changes';
import { ChatV2 } from './screens/ChatV2';
import { useShotPicked } from './shotFixture';
import { useApp } from './store';
import { Under } from './shots-work';
import { closePhoneStore, keptStorage, openPhoneStore } from './phoneStore';
import { pushedOptions } from './nav';
import { PHONE_REMOTE } from '@idx/protocol/config';

/** ticket 1904: the pictures of the chat and of judging a result (made-up data). `shots.tsx` spreads them into its scenes, so an id here wins over an older one. */
const now = Date.now();
const min = 60_000;
const P = { id: 'p', name: 'idx', path: '/work/idx', kind: 'folder', createdAt: 1, lastOpenedAt: now, pinned: false, archived: false } as unknown as Project;
const ses = (id: string, title: string, status: string, ago: number, extra: Partial<Session> = {}) =>
  ({ id, projectId: 'p', kind: 'claude', title, status, archived: false, pinned: false, lastEventAt: now - ago, createdAt: now - ago, updatedAt: now - ago, permissionMode: 'ask', model: 'opus', profileId: 'acct', ...extra }) as unknown as Session;
const done = (sessionId: string, ago: number): Attention => ({ sessionId, projectId: 'p', kind: 'done', since: now - ago, summary: 'Finished' }) as Attention;
const asks = (sessionId: string, ago: number): Attention => ({ sessionId, projectId: 'p', kind: 'permission', since: now - ago, summary: 'Run the tests' }) as Attention;
const P_TEST = { id: 'ask', sessionId: 'v1', ts: now - 2 * min, tool: 'Bash', title: 'Run the tests', input: { command: 'pnpm --dir apps/mobile test' }, isQuestion: false, risk: { level: 'caution', reason: 'Runs the test suite.' } } as unknown as Permission;

const msg = (id: string, role: string, ago: number, parts: unknown[]): Message => ({ id, sessionId: 'v1', role, ts: now - ago, parts }) as unknown as Message;
const text = (t: string) => ({ type: 'text', text: t });
const ANSWER = [
  'The crop keeps a face inside the frame on a phone. I checked it on the three sizes you care about.',
  '```tsx\nexport function crop(box: { x: number; faceTop: number; w: number; h: number }) {\n  return { x: box.x, y: Math.max(0, box.faceTop - 12), w: box.w, h: box.h };\n}\n```',
  '## What changed\n- keep the face inside the frame\n- do not centre on the artboard\n- leave a 12pt margin on the small phone',
  'Open [the preview](https://example.test/preview) to check it. Run `pnpm test` once more before you ship.',
].join('\n\n');
const ASK = 'Crop the hero so a face stays in frame on a small phone.';
const LONG_ASK = `${'So the hero picture on the small phone still cuts off the top of the face, and I do not want that. Please look at how the crop is made, take the face box and not the middle of the picture, and check it on the three sizes. '.repeat(4)}Do not touch the desktop.`;
const thread = (ask: string, answer = ANSWER): Message[] => [
  ...Array.from({ length: 6 }, (_, i) => [msg(`u${i}`, 'user', (60 - i * 4) * min, [text(`Step ${i + 1}: check the crop on the next screen size and tell me what moved.`)]), msg(`a${i}`, 'assistant', (59 - i * 4) * min, [text('Checked. The face stays inside the frame; the margin is **12 pt** on the small phone.')])]).flat(),
  msg('ask', 'user', 12 * min, [text(ask)]),
  msg('reply', 'assistant', 10 * min, [{ type: 'tool_use', id: 'e1', name: 'Edit', input: { file_path: 'src/Hero.tsx', old_string: 'a', new_string: 'b' } }, text(answer)]),
  msg('tool', 'tool', 10 * min, [{ type: 'tool_result', id: 'e1', output: 'Updated src/Hero.tsx', isError: false }]),
  msg('sum', 'system', 9 * min, [{ type: 'files_changed', files: [{ path: 'src/components/hero/Hero.tsx', add: 6, del: 2 }, { path: 'src/components/hero/crop.test.ts', add: 4, del: 1 }], diff: true }, { type: 'worked', durationMs: 74_000, toolCount: 3 }]),
];
/** A long request and an answer of many screens in many pieces. */
const LONG_THREAD: Message[] = [...thread(LONG_ASK), ...Array.from({ length: 24 }, (_, i) => msg(`more${i}`, 'assistant', (9 * 60 - i) * 1000, [{ type: 'tool_use', id: `m${i}`, name: 'Read', input: { file_path: `src/part-${i}.tsx` } }, text(ANSWER)]))];
const RUNNING: Message[] = [...thread(ASK), msg('more', 'user', 72_000, [text('Do the footer the same way and run its tests.')]),
  msg('work', 'assistant', 60_000, [text('The footer links now stack under 600 points. I am running its tests to check nothing else moved.'), { type: 'tool_use', id: 't3', name: 'Bash', input: { command: 'pnpm test footer' } }]),
  { ...msg('later', 'user', 20_000, [text('And use the same margin there.')]), queued: true, queuedAs: 'next' } as Message];

const RESULT: ChatResult = {
  sessionId: 'v1', projectId: 'p', replyId: 'reply', summaryId: 'sum', spokenSummary: 'Fixed the crop.', finishedAt: now - 9 * min, outcome: 'done',
  files: { count: 2, add: 10, del: 3, list: [{ path: 'src/components/hero/Hero.tsx', add: 6, del: 2 }, { path: 'src/components/hero/crop.test.ts', add: 4, del: 1 }], diff: true }, workedMs: 74_000, steps: 3,
  detail: { happened: [], why: [], notDone: ['The OG image still uses the old crop.'], question: 'Change the OG image too?', checks: [{ id: 'test', label: 'Tests', ok: true }, { id: 'typecheck', label: 'Types', ok: false }] },
};
const HERO = '@@ -10,6 +10,10 @@\n import { crop } from \'./crop\';\n \n-const FRAME = [0, 0];\n-const anchor = height / 2;\n+const FRAME = faceFrame(hero);\n+if (!FRAME) return null;\n+\n+export const HERO_RATIO = 16 / 9;\n+const anchor = height * 0.38 + marginForTheSmallPhoneOnly(viewport, { keepTheFaceInside: true });\n+const top = anchor - 12;\n';
const file = (path: string, patch: string, add: number, del: number) => ({ path, kind: 'text', add, del, patch });
const DIFF = [file('src/components/hero/Hero.tsx', HERO, 6, 2), file('src/components/hero/crop.test.ts', '@@ -1,3 +1,6 @@\n-it(\'crops\', () => {});\n+it(\'keeps a face in frame\', () => {\n+  expect(crop(face)).toContain(face);\n+});\n', 4, 1)];
/** 40 files of 120 lines: what the list must scroll without a stall. */
const MANY = Array.from({ length: 40 }, (_, i) => file(`src/screens/part-${i}/Screen${i}.tsx`, `@@ -1,0 +1,120 @@\n${Array.from({ length: 120 }, (_x, n) => `${n % 5 === 0 ? '-' : n % 3 === 0 ? '+' : ' '}  const value${n} = compute(${n}, { label: '${'y'.repeat(n % 9 === 0 ? 70 : 8)}' });`).join('\n')}\n`, 32, 24));

const connOf = (messages: readonly Message[], pending: readonly Permission[] = [], diff = DIFF): Connection => ({
  call: async (method: string) => {
    if (method === 'session.messages') return { messages, pendingPermissions: pending };
    if (method === 'session.result') return RESULT;
    if (method === 'session.diff') return diff;
    if (method === 'account.models') return { models: [{ value: 'opus', displayName: 'Opus 5.5' }], source: 'cli' };
    if (method === 'session.send') return { messageId: 'm1' };
    if (method === 'voice.status') return { ready: true };
    return null;
  },
  on: () => () => undefined, onState: () => () => undefined, onCompat: () => () => undefined, onOnline: () => () => undefined,
}) as unknown as Connection;

const CONN = { read: connOf(thread(ASK)), long: connOf(LONG_THREAD), asks: connOf(thread(ASK), [P_TEST]), runs: connOf(RUNNING), many: connOf(thread(ASK), [], MANY) };
const ROWS = new Map<Connection, { messages: Message[]; pending: Permission[] }>([[CONN.read, { messages: thread(ASK), pending: [] }], [CONN.long, { messages: LONG_THREAD, pending: [] }], [CONN.asks, { messages: thread(ASK), pending: [P_TEST] }], [CONN.runs, { messages: RUNNING, pending: [] }], [CONN.many, { messages: thread(ASK), pending: [] }]]);

/** Puts the chat's rows, its place in the walk and what is typed there before the screen draws. */
function Set({ conn, pass = null, typed = '', picked = null, children }: { conn: Connection; pass?: number | null; typed?: string; picked?: { from: number; to: number } | null; children: ReactNode }) {
  useState(() => {
    const rows = ROWS.get(conn)!;
    useApp.setState((s) => ({ chats: { ...s.chats, v1: { ...rows, streaming: {}, loaded: true } } }));
    useReview.setState({ held: pass === null ? null : { sessionId: 'v1', at: now - 9 * min }, pass: pass ?? 0, links: [] });
    useShotPicked.setState({ picked });
    setDraft('v1', typed);
    return null;
  });
  return <>{children}</>;
}
type Data = { sessions: Session[]; attention: Attention[]; waiting: Record<string, Permission>; projects: Project[] };
const TITLE = 'Hero image crop on the small phone and the tablet';
const data = (status: string, attention: Attention[]): (() => Data) => () => ({
  projects: [P], waiting: {}, attention,
  sessions: [ses('v1', TITLE, status, 9 * min), ...['a', 'b', 'c', 'd', 'e'].map((x, i) => ses(`o${x}`, `Other work ${i + 1}`, 'idle', (20 + i) * min)), ses('w1', 'Run the mobile tests', 'needs_you', min), ses('w2', 'Resize the hero images', 'needs_you', 2 * min)],
});
const RESULTS = [done('v1', 9 * min), ...['a', 'b', 'c', 'd', 'e'].map((x, i) => done(`o${x}`, (20 + i) * min))];
const chat = (conn: Connection, o: { pass?: number; typed?: string } = {}) => (k: string) => <Set key={k} conn={conn} {...o}><ChatV2 id="v1" conn={conn} /></Set>;
/** One file of this turn was marked reviewed on an earlier visit: read from a made-up Mac's folder, closed again with the picture. */
function Reviewed({ turn, children }: { turn: string; children: ReactNode }) {
  useState(() => { openPhoneStore('shots'); keptStorage.setItem('looked-at', JSON.stringify({ [turn]: ['src/components/hero/crop.test.ts'] })); });
  useEffect(() => closePhoneStore, []);
  return <>{children}</>;
}
const changes = (conn: Connection, o: { pass?: number; picked?: { from: number; to: number } } = {}) => (k: string) => <Set key={k} conn={conn} {...o}><Under options={pushedOptions(PHONE_REMOTE.app.changesTitle)} pushed><ChangesScreen conn={conn} id="v1" summaryId={`sum-${k}`} path="src/components/hero/Hero.tsx" /></Under></Set>;
const PR_FAILING: { pr: PrInfo; checks: PrCheck[] } = { pr: { number: 894, state: 'OPEN', checks: 'failing', draft: false, url: 'https://github.com/o/r/pull/894' }, checks: ['build', 'typecheck'].map((name) => ({ name, workflow: 'CI', state: 'FAIL', bucket: 'fail', link: '', startedAt: null, completedAt: null })) };

export const CHAT_SCENES = {
  /** A finished result opened from To review: his request, the verdict card, the start of the answer, and the walk. */
  'chat-review': { data: data('idle', RESULTS), screen: chat(CONN.read, { pass: 1 }) },
  /** The same with a dictated page as his request and a pull request whose checks fail. */
  'chat-review-long': { data: data('idle', [done('v1', 9 * min)]), pr: { v1: PR_FAILING }, screen: chat(CONN.long, { pass: 0 }) },
  /** Nothing to judge here, two others wait. */
  'chat-others': { data: data('idle', [asks('w1', min), asks('w2', 2 * min)]), screen: chat(CONN.read) },
  /** It works and he types: the step, the time and Stop stay; a message waits. */
  'chat-works': { data: data('working', RESULTS.slice(1)), screen: chat(CONN.runs, { typed: 'Leave the tablet as it is' }) },
  /** A request waits and the keyboard is up. */
  'chat-asks-keyboard': { data: data('needs_you', [asks('v1', 2 * min)]), pending: { v1: [P_TEST] }, focus: true, screen: chat(CONN.asks) },
  'chat-changes': { data: data('idle', RESULTS), screen: changes(CONN.read, { pass: 1 }) },
  'chat-changes-picked': { data: data('idle', RESULTS), screen: changes(CONN.read, { pass: 1, picked: { from: 5, to: 9 } }) },
  /** Ticket 2051: one of two files is reviewed: only that one has the check. */
  'chat-changes-reviewed': { data: data('idle', RESULTS), screen: (k: string) => <Reviewed key={k} turn={`sum-${k}`}>{changes(CONN.read, { pass: 1 })(k)}</Reviewed> },
  'chat-changes-many': { data: data('idle', RESULTS), screen: changes(CONN.many, { pass: 1 }) },
};
