import { useEffect, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import type { Connection } from '@idx/phone-core';
import { SENDING } from '@idx/protocol/config';
import type { ChatResult, Message, Permission, Project, Session } from '@idx/protocol/schemas';
import { setAnswerSheet, useAnswer } from './answer';
import { AnswerSheet } from './chat/AnswerSheet';
import { questionKey, setQuestion } from './chat/Approval';
import { setDraft } from './drafts';
import { useReview } from './review';
import { ChatV2 } from './screens/ChatV2';
import { drawnConn, drawnInbox, drawnWork } from './shots-work';
import { sendQueue } from './sender';
import { useShotSheet } from './shotFixture';
import { useApp } from './store';

/** Ticket 2039: the drawing's own data for a waiting request and for the message box (same words, same lengths), so a screen can be laid over it. */
const now = Date.now();
const min = 60_000;
const hour = 60 * min;
const proj = (id: string, name: string): Project => ({ id, name, path: `/work/${name}`, kind: 'folder', createdAt: 1, lastOpenedAt: now, pinned: false, archived: false }) as unknown as Project;
const PROJECTS = [proj('p', 'idx'), proj('p2', 'marketing-site'), proj('p3', 'billing-service')];
const ses = (title: string, status: string, over: object = {}): Session =>
  ({ id: 'v1', projectId: 'p', kind: 'claude', title, status, archived: false, pinned: false, lastEventAt: now - min, createdAt: now - hour, updatedAt: now - min, permissionMode: 'ask', model: 'opus', profileId: 'acct', ...over }) as unknown as Session;
const msg = (id: string, role: string, ago: number, parts: unknown[], over: object = {}): Message => ({ id, sessionId: 'v1', role, ts: now - ago, parts, ...over }) as unknown as Message;
const text = (t: string) => ({ type: 'text', text: t });
const use = (id: string, name: string, input: object) => ({ type: 'tool_use', id, name, input });
const ok = (...ids: string[]) => ids.map((id) => ({ type: 'tool_result', id, output: 'ok', isError: false }));
/** His message, some reading, and what the agent said before it asked. */
const turn = (ask: string, files: number, said: string | null): Message[] => {
  const ids = Array.from({ length: files }, (_, i) => `r${i}`);
  return [msg('ask', 'user', 2 * min, [text(ask)]), msg('reply', 'assistant', min, [...ids.map((id) => use(id, 'Read', { file_path: `src/${id}.ts` })), ...(said ? [text(said)] : [])]), msg('tool', 'tool', min, ok(...ids))];
};
const asks = (id: string, over: object): Permission => ({ id, sessionId: 'v1', ts: now - min, tool: 'Bash', input: {}, isQuestion: false, judgeCwd: '/work/idx', judgeHome: '/Users/me', ...over }) as unknown as Permission;
const LOW = asks('low', { input: { command: 'pnpm --dir apps/mobile test' }, risk: { level: 'safe', reason: 'Runs the tests.' }, allowAlways: true, suggestions: [{ type: 'addRules', behavior: 'allow', destination: 'localSettings', rules: [{ toolName: 'Bash', ruleContent: 'pnpm --dir apps/mobile test:*' }] }] });
const MEDIUM = asks('medium', { input: { command: 'node scripts/resize.mjs --all --out public/img --quality 82' }, risk: { level: 'caution', reason: 'May replace images already in public/img.' }, allowAlways: true, suggestions: LOW.suggestions });
const HIGH = asks('high', { input: { command: 'git reset --hard origin/main && rm -rf ./build ./dist && git clean -fd' }, risk: { level: 'serious', reason: 'Deletes 2 paths: ./build, ./dist' } }); // the Mac's own sentence for this command; the app adds the rest
const question = (id: string, questions: object[]): Permission => asks(id, { tool: 'AskUserQuestion', isQuestion: true, input: { questions } });
const CROP = question('crop', [{ question: 'Which crop should the OG image use?', multiSelect: false, options: [{ label: 'The new face box', description: 'Recommended \u00b7 same as the phone' }, { label: 'Keep the old centre crop' }] }]);
const TWO = [
  { question: 'Which sizes should I check?', multiSelect: true, options: [{ label: 'iPhone SE', description: '375 wide' }, { label: 'iPhone 17 Pro Max', description: '440 wide' }, { label: 'iPad', description: 'Not this app' }] },
  { question: 'Which theme should I check?', multiSelect: false, options: [{ label: 'Both', description: 'Dark and light' }, { label: 'Dark only' }] },
];
const plan = (id: string, lines: string[]): Permission => asks(id, { tool: 'ExitPlanMode', input: { plan: lines.join('\n') } });
const PLAN = plan('plan', ['1. Move the rules into one table.', '2. Point the three readers at it.', '3. Delete the old copies after the type check passes.']);
const PLAN_LONG = plan('plan-long', ['1. Move the rules into one table.', '2. Point the three readers at it.', '3. Keep the old names as aliases for one release.', '4. Change the tests that read the old files.', ...Array.from({ length: 12 }, (_, i) => `${i + 5}. Check reader ${i + 1} on both devices.`)]);
const TASK = (id: string) => ({ type: 'task', taskId: id, taskType: 'local_agent', subagentType: 'Explore', description: 'Check the other pages', status: 'running', background: true, startedAt: now - 3 * min });
const FOOTER = (queued: boolean): Message[] => [
  msg('ask', 'user', 4 * min + 8_000, [text('Rewrite the footer so the links stack on a phone.')]),
  msg('reply', 'assistant', 3 * min, [use('t1', 'Read', { file_path: 'src/Footer.tsx' }), use('t2', 'Edit', { file_path: 'src/Footer.tsx', old_string: 'a', new_string: 'b' }), text('The footer links now stack under 600 points. I am running the footer tests to check that nothing else moved.'), use('t3', 'Bash', { command: 'pnpm test footer', description: 'Running the footer tests' })]),
  msg('tool', 'tool', 3 * min, ok('t1', 't2')), msg('tasks', 'system', 2 * min, [TASK('h1'), TASK('h2')]),
  ...(queued ? [msg('later', 'user', 20_000, [text('And use the same margin there.')], { queued: true, queuedAs: 'next' })] : []),
];
const HERO: Message[] = [
  msg('ask', 'user', 12 * min, [text('Crop the hero so a face stays in frame on a small phone, and show me the table and the code.')]),
  msg('reply', 'assistant', 10 * min, [use('e1', 'Edit', { file_path: 'src/Hero.tsx', old_string: 'a', new_string: 'b' }), text('The hero crop now keeps a face in frame.\n\n```tsx\nexport function crop(box: Box) {\n  const y = Math.max(0, box.faceTop - 24);\n  return { x: box.x, y };\n}\n```\n\n| Viewport | Width | Crop |\n| --- | --- | --- |\n| iPhone SE | 375 | face box |\n| iPhone 17 Pro Max | 440 | same as phone |\n| iPad | not this app | unchanged |\n\nNot done: the OG image still uses the old crop. Change it too?')]),
  msg('tool', 'tool', 10 * min, ok('e1')),
  msg('sum', 'system', 9 * min, [{ type: 'files_changed', files: [{ path: 'src/Hero.tsx', add: 6, del: 2 }, { path: 'src/crop.test.ts', add: 4, del: 1 }], diff: true }, { type: 'worked', durationMs: 74_000, toolCount: 3 }]),
];
const reset = now + 50 * hour;
const HELD = { paused: { reason: SENDING.returned.limit, resumeAt: reset } };
const SITEMAP: Message[] = [...turn('Update the sitemap and check the links.', 1, 'I added the new pages.'), msg('p1', 'user', 9 * min, [text('Also update the sitemap.')], HELD), msg('p2', 'user', 8 * min, [text('Then run the link check.')], HELD)];
const RESULT = { sessionId: 'v1', projectId: 'p', replyId: 'reply', summaryId: 'sum', spokenSummary: '', finishedAt: now - 9 * min, outcome: 'done', files: { count: 2, add: 10, del: 3, list: [{ path: 'src/Hero.tsx', add: 6, del: 2 }, { path: 'src/crop.test.ts', add: 4, del: 1 }], diff: true }, workedMs: 74_000, steps: 3,
  detail: { happened: [], why: [], notDone: [], question: null, checks: [{ id: 'typecheck', label: 'Typecheck', ok: false }, { id: 'build', label: 'Build', ok: true }] } } as unknown as ChatResult;

interface Shot { chat: Session; messages: Message[]; ask?: Permission; typed?: string; focus?: boolean; /** The week's use, per cent; null = the agent did not say. */ used?: number | null; result?: ChatResult; sheet?: 'answer' | 'always'; /** A message that did not reach the Mac. */ unsent?: string; /** The question it stands at, and what was picked before it. */ at?: { step: number; picked: Record<string, string[]> } }
const connOf = (o: Shot): Connection => ({
  state: 'online',
  call: async (method: string) => {
    if (method === 'session.messages') return { messages: o.messages, pendingPermissions: o.ask ? [o.ask] : [] };
    if (method === 'session.result') return o.result ?? null;
    if (method === 'account.models') return { models: [{ value: 'opus', displayName: 'Opus 5.5' }, { value: 'composer-2', displayName: 'Composer' }], source: 'cli' };
    if (method === 'account.usage') return useApp.getState().accountUsage;
    if (method === 'voice.status') return { ready: true };
    return null;
  },
  on: () => () => undefined, onState: () => () => undefined, onCompat: () => () => undefined, onOnline: () => () => undefined,
}) as unknown as Connection;
function Seeded({ o, conn, children }: { o: Shot; conn: Connection; children: ReactNode }) {
  useState(() => {
    const used = o.used === undefined ? 81 : o.used;
    useApp.setState((s) => ({
      accountUsage: [...(used === null ? [] : [{ accountId: 'acct', updatedAt: now, windows: [{ id: 'seven_day', percent: used, at: now, resetsAt: reset, ...(used >= 100 ? { status: 'rejected' } : {}) }] }]), { accountId: 'acct-cursor', updatedAt: now, windows: [{ id: 'monthly', percent: 36, at: now, resetsAt: now + 200 * hour }] }] as never,
      chats: { ...s.chats, v1: { messages: o.messages, pending: o.ask ? [o.ask] : [], streaming: {}, loaded: true } },
    }));
    useReview.setState({ held: null, pass: 0, links: [] });
    useShotSheet.setState({ always: o.sheet === 'always' });
    const kept = o.unsent ? JSON.stringify([{ clientId: 'c1', chatId: 'v1', text: o.unsent, pictures: [], at: Date.now(), state: 'failed', error: 'session.send timed out' }]) : null;
    sendQueue.open({ getItem: () => kept, setItem: () => undefined, removeItem: () => undefined } as never);
    setDraft('v1', o.typed ?? '');
    if (o.ask) setQuestion(questionKey(o.ask), () => o.at ?? { step: 0, picked: {} });
    return null;
  });
  useEffect(() => {
    if (o.sheet !== 'answer') return undefined;
    // Opened over its own chat.
    const { route } = useApp.getState();
    useApp.setState({ route: { name: 'chat', id: 'v1' } });
    setAnswerSheet(true);
    useAnswer.setState({ chatId: 'v1' });
    return () => { useAnswer.setState({ chatId: null }); useApp.setState({ route }); };
  }, [o]);
  return <View style={{ flex: 1 }}>{children}{o.sheet === 'answer' ? <AnswerSheet conn={conn} /> : null}</View>;
}
const scene = (o: Shot) => {
  const conn = connOf(o);
  return { data: () => ({ projects: PROJECTS, sessions: [o.chat], attention: [], waiting: o.ask ? { v1: o.ask } : {} }), focus: !!o.focus, screen: (k: string) => <Seeded key={k} o={o} conn={conn}><ChatV2 id="v1" conn={conn} /></Seeded> };
};
const low = { chat: ses('Run the mobile tests after the tab bar fix', 'needs_you'), messages: turn('Run the mobile tests after the tab bar fix.', 6, 'The tab bar fix is in. I will run the phone tests before I call it done.'), ask: LOW };
const medium = { chat: ses('Resize the hero images for the new landing page', 'needs_you', { projectId: 'p2' }), messages: turn('Make the hero images small enough for the web. Same file names.', 6, 'The originals are in git, so this can be put back.'), ask: MEDIUM };
const high = { chat: ses('Clean the release branch', 'needs_you'), messages: turn('Get the release branch back to a clean state.', 6, 'The branch has local commits and old build folders. This removes both.'), ask: HIGH };
const crop = { chat: ses('Crop the OG image to match', 'needs_you'), messages: turn('Crop the OG image to match.', 1, 'The hero is done. The OG image has its own crop.') };
const rules = { chat: ses('Move the approval rules into one place', 'needs_you'), messages: turn('Plan the move of the approval rules into one place.', 14, null), used: null };
const footer = ses('Rewrite the footer', 'working', { kind: 'cursor', projectId: 'p2', profileId: 'acct-cursor', model: 'composer-2', activity: { step: 'Running the footer tests', since: now - 248_000 } });
const typing = { typed: 'Keep the old names too', focus: true };

/** Over the Inbox: the second step of a medium request (its Allow was pressed; the next scene's seed clears it), or the sheet of a chat (its row was pressed). */
function OverInbox({ sheet, id }: { sheet: 'confirm' | 'answer'; id: string }) {
  const [list] = useState(() => { if (sheet === 'confirm') useShotSheet.setState({ confirm: id }); return drawnWork(drawnInbox); });
  useEffect(() => {
    if (sheet !== 'answer') return undefined;
    setAnswerSheet(true);
    useAnswer.setState({ chatId: id });
    return () => useAnswer.setState({ chatId: null });
  }, [sheet, id]);
  return <View style={{ flex: 1 }}>{list()}{sheet === 'answer' ? <AnswerSheet conn={inboxConn} /> : null}</View>;
}
const inboxConn = drawnConn(drawnInbox);
const overInbox = (sheet: 'confirm' | 'answer', id: string) => ({ data: drawnInbox, screen: (k: string) => <OverInbox key={k} sheet={sheet} id={id} /> });

export const REQUEST_SCENES = {
  'draw-inbox-confirm': overInbox('confirm', 'm'),
  'draw-inbox-answer': overInbox('answer', 'm'),
  'draw-inbox-answer-high': overInbox('answer', 'h'),
  'draw-low': scene(low),
  'draw-low-kb': scene({ ...low, ...typing }),
  'draw-medium': scene(medium),
  'draw-medium-kb': scene({ ...medium, ...typing }),
  'draw-high': scene(high),
  'draw-high-kb': scene({ ...high, ...typing }),
  'draw-review-high': scene({ ...high, sheet: 'answer' }),
  'draw-review-medium': scene({ ...medium, sheet: 'answer' }),
  'draw-always': scene({ ...low, sheet: 'always' }),
  'draw-question': scene({ ...crop, ask: CROP }),
  'draw-question-kb': scene({ ...crop, ask: CROP, ...typing }),
  'draw-question-2': scene({ ...crop, ask: question('two', TWO) }),
  'draw-question-3': scene({ ...crop, ask: question('two', TWO), at: { step: 1, picked: { 'Which sizes should I check?': ['iPhone SE'] } } }),
  'draw-plan': scene({ ...rules, ask: PLAN }),
  'draw-plan-kb': scene({ ...rules, ask: PLAN, ...typing }),
  'draw-plan-long': scene({ ...rules, ask: PLAN_LONG }),
  'draw-typing': scene({ chat: ses('Hero image crop', 'idle'), messages: HERO, result: RESULT, typed: 'Good. Now do the same crop for the OG image and add a picture test at 375 points', focus: true }),
  'draw-work': scene({ chat: footer, messages: FOOTER(true) }),
  'draw-work-typed': scene({ chat: footer, messages: FOOTER(false), typed: 'Keep the logo on the left', focus: true }),
  'draw-work-typed-claude': scene({ chat: { ...footer, kind: 'claude', profileId: 'acct', model: 'opus', permissionMode: 'bypass' } as Session, messages: FOOTER(false), typed: 'Keep the logo on the left and put the links on two lines on a small phone', focus: true }),
  'draw-question-2-kb': scene({ ...crop, ask: question('two', TWO), at: { step: 0, picked: { 'Which sizes should I check?': ['iPhone SE'] } }, ...typing }),
  'draw-unsent': scene({ chat: ses('Update the sitemap', 'idle', { projectId: 'p3' }), messages: SITEMAP, used: 100, unsent: 'And tell me what changed.' }),
};
