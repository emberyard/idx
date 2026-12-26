import { previewVoice } from './chat/voice';
import { VOICE_NOTES } from '@idx/protocol/config-voice';
import { useEffect, useRef, useState } from 'react';
import { LogBox, Settings, Text, View } from 'react-native';
LogBox.ignoreAllLogs();
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import type { Attention, ChatResult, Message, Permission, PrCheck, PrInfo, Profile, Project, Session, Snooze } from '@idx/protocol/schemas';
import type { Connection } from '@idx/phone-core';
import { featureSince } from '@idx/protocol/config-compat';
import { useShotFind, useShotFocus, useShotMenu, useShotSheet } from './shotFixture';
import { finderOverride, type MacFinder } from './find/finder';
import { deviceSecurityOverride, type DeviceSecurity } from './secure/device';
import { NewChatScreen } from './screens/NewChat';
import { WorkScreen } from './screens/Work';
import { ChatV2 } from './screens/ChatV2';
import { PairScreen } from './screens/Pair';
import { ChatsScreen, ProjectScreen } from './screens/Chats';
import { SettingsScreen } from './screens/Settings';
import { UpdateNeededScreen } from './screens/UpdateNeeded';
import { ChangesScreen } from './screens/Changes';
import { Gallery } from './screens/Gallery';
import { putPr, usePrs } from './ship';
import { setChat, useApp, type AppState } from './store';
import { pickers } from './chat/attach';
import { ANSWER_SCENES } from './shots-answer';
import { SHOT_PICTURE, SHOT_PICTURE_URI } from './shotsPicture';
import { CHAT_SCENES } from './shots-chat';
import { REQUEST_SCENES } from './shots-request';
import { Under, WORK_SCENES } from './shots-work';
import { bareOptions, chatsOptions, pushedOptions, workOptions } from './nav';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { useTheme } from './theme';
import { perfCount } from './perfCount';
import { setCutReporting } from './truncation';
import { measureLayout, setProbeInsets } from './probe';

/**
 * Layout inventory only. Compiled in when EXPO_PUBLIC_PHONE_SHOTS=1; a normal build never enters this. Data is made up.
 * The capture script runs a tiny server on the Mac (the simulator shares its localhost): the app asks it which scene to show,
 * draws it, and says so only once the scene's own view has been laid out and two frames have been presented; only then is the screenshot
 * taken (and the script still refuses a flat-colour picture). No timer, no clock walk, no "one screen off".
 * An id that is not a scene is refused (a message on screen and /fail), never shown as another screen.
 * Without the server (a plain launch) the app shows the Inbox.
 * The server's port is a launch argument (`-IDX_SHOT_PORT <n>`, read as a user default), so runs in parallel do not share one; the build's port is the fallback.
 */
const BAKED_PORT = process.env.EXPO_PUBLIC_SHOT_PORT ?? '8765';
export function shotPort(): string {
  try {
    const v: unknown = Settings.get('IDX_SHOT_PORT');
    if ((typeof v === 'string' && /^\d+$/.test(v)) || typeof v === 'number') return String(v);
  } catch { /* no user defaults: use the build's port */ }
  return BAKED_PORT;
}
const sceneUrl = () => `http://127.0.0.1:${shotPort()}`;
/** Two presented frames after `cb` is asked for: layout is done and the first draw has gone to the screen. Returns a cancel. */
export function afterFrames(cb: () => void, frames = 2): () => void {
  let id = 0;
  let left = frames;
  const step = () => { left -= 1; if (left <= 0) cb(); else id = requestAnimationFrame(step); };
  id = requestAnimationFrame(step);
  return () => cancelAnimationFrame(id);
}
const report = (path: 'ack' | 'fail', key: string, why?: string) =>
  void fetch(`${sceneUrl()}/${path}?id=${encodeURIComponent(key)}${why ? `&why=${encodeURIComponent(why)}` : ''}`).catch(() => undefined);

/**
 * IDX-1354: `-IDX_SHOT_LONG 1` at launch (shots.mjs --long) draws every scene with long names: project, chat title, branch, file path, account,
 * model and Mac, so a picture shows how each one is cut.
 */
const LONG_NAMES = (() => { try { const v: unknown = Settings.get('IDX_SHOT_LONG'); return v === '1' || v === 1 || v === true; } catch { return false; } })();
const L = (short: string, long: string): string => (LONG_NAMES ? long : short);
const now = Date.now();
const min = 60_000;
const hour = 60 * min;
const proj = (id: string, name: string, extra: Partial<Project> = {}) => ({ id, name, path: `/work/${name}`, kind: 'folder', createdAt: 1, lastOpenedAt: now - hour, pinned: false, archived: false, ...extra }) as unknown as Project;
const PROJECTS = [proj('p', L('idx', 'customer-onboarding-identity-verification-service'), { pinned: true, lastOpenedAt: now }), proj('p2', L('marketing-site', 'marketing-site-redesign-for-the-autumn-campaign-2026')), proj('p3', 'billing-service-with-a-long-name'), proj('p4', 'docs-site')];
const profile = { id: 'acct', provider: 'claude', label: L('Personal', 'Personal account for the long-running agency work'), metered: false } as unknown as Profile;
const ses = (id: string, projectId: string, kind: string, title: string, status: string, ago: number, extra: Partial<Session> = {}) =>
  ({ id, projectId, kind, title, status, archived: false, pinned: false, lastEventAt: now - ago, createdAt: now - ago - hour, updatedAt: now - ago, permissionMode: 'ask', model: kind === 'claude' ? 'opus' : 'auto', profileId: kind === 'claude' ? 'acct' : `acct-${kind}`, ...extra }) as unknown as Session;

const LONG = [
  'The crop keeps a face inside the frame on a phone. I checked it on the three sizes you care about.',
  '',
  '```tsx',
  'export function crop(box: { x: number; faceTop: number; w: number; h: number }) {',
  '  return { x: box.x, y: Math.max(0, box.faceTop - 12), w: box.w, h: box.h };',
  '}',
  '```',
  '',
  '| Viewport | Width | Crop |',
  '| --- | --- | --- |',
  '| iPhone SE | 375 | face box, biased up |',
  '| iPhone 17 Pro Max | 440 | same anchor, wider gutters |',
  '| iPad | not this app | unchanged |',
  '',
  '## What changed',
  '- keep the face inside the frame',
  '- do not centre on the artboard',
  '- leave a 12pt margin on the small phone',
  '',
  'Open [the preview](https://example.test/preview) to check it. Run `pnpm test` once more before you ship.',
].join('\n');

const SERIOUS_CMD = 'git reset --hard origin/main && rm -rf ./build ./dist ./node_modules/.cache && git clean -fdx -e .env.local';
const perm = (id: string, sessionId: string, over: Partial<Permission>) => ({ id, sessionId, ts: now - 2 * min, tool: 'Bash', input: {}, isQuestion: false, ...over }) as unknown as Permission;
const P_LOW = perm('pl', 'n1', { title: 'Run the tests', input: { command: 'pnpm --dir apps/mobile test' }, risk: { level: 'safe', reason: 'Reads files and runs the test suite.' } as never });
const P_MED = perm('pm', 'n2', { title: 'Run the resize script on every image', input: { command: 'node scripts/resize.mjs --all --out public/img --quality 82' }, risk: { level: 'caution', reason: 'Writes new files into public/img.' } as never, allowAlways: true });
const P_SER = perm('ps', 'n3', { title: 'Reset the branch and delete build folders', input: { command: SERIOUS_CMD }, risk: { level: 'serious', reason: 'Deletes ./build, ./dist and untracked files, and throws away local changes.' } as never });
const P_Q = perm('pq', 'n4', { tool: 'AskUserQuestion', isQuestion: true, input: { questions: [{ question: 'Which crop should the OG image use?', multiSelect: false, options: [{ label: 'The new face box', description: 'Same as the phone' }, { label: 'Keep the old centre crop' }] }] } });
const P_EDIT = perm('pe', 'n1', { tool: 'Edit', displayName: 'Edit', input: { file_path: 'src/images/crop.ts' }, risk: { level: 'caution', reason: 'Changes a file.' } as never, allowAlways: true, suggestions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }] as never });
const P_PLAN = perm('pp', 'n5', { tool: 'ExitPlanMode', title: 'Plan', input: { plan: '1. Move the crop into one helper.\n2. Use it for the hero and the OG image.\n3. Add a picture test at 375, 402 and 440 points.\n4. Update the changelog.' } });

type Data = { sessions: Session[]; attention: Attention[]; waiting: Record<string, Permission>; projects: Project[]; snoozes?: Snooze[] };
const base = (): Data => {
  const sessions = [
    ses('n1', 'p', 'claude', L('Run the mobile tests after the tab bar fix', `${'Run the mobile tests after the tab bar fix'} and then check every screen size on the small phone before the release goes out`), 'needs_you', 2 * min),
    ses('n2', 'p2', 'cursor', L('Resize the hero images for the new landing page', `${'Resize the hero images for the new landing page'} and then check every screen size on the small phone before the release goes out`), 'needs_you', 4 * min),
    ses('n3', 'p', 'claude', L('Clean the release branch', `${'Clean the release branch'} and then check every screen size on the small phone before the release goes out`), 'needs_you', 1 * min),
    ses('r1', 'p2', 'cursor', L('Rewrite the footer', `${'Rewrite the footer'} and then check every screen size on the small phone before the release goes out`), 'working', 30_000, { activity: { step: 'Running pnpm test', since: now - 72_000 } }),
    ses('r2', 'p3', 'gemini', 'Summarise yesterday’s interviews into themes', 'working', 3 * min, { activity: { step: 'Reading interviews-q3.md', since: now - 41_000 } }),
    ses('d1', 'p', 'claude', L('Hero image crop', `${'Hero image crop'} and then check every screen size on the small phone before the release goes out`), 'idle', 9 * min),
    ses('lg', 'p', 'claude', 'Long chat for the scroll measure', 'idle', 30 * min),
    ses('sh1', 'p', 'claude', 'Add an is_sorted helper', 'idle', 10 * min),
    ses('d2', 'p4', 'claude', L('Draft the follow-up email', `${'Draft the follow-up email'} and then check every screen size on the small phone before the release goes out`), 'idle', 45 * min),
    ses('d3', 'p2', 'cursor', L('Fix the flaky sitemap test', `${'Fix the flaky sitemap test'} and then check every screen size on the small phone before the release goes out`), 'error', 2 * hour),
  ];
  return {
    sessions, projects: PROJECTS,
    attention: [
      { sessionId: 'n3', projectId: 'p', kind: 'permission', since: now - 1 * min, summary: 'Reset the branch and delete build folders' },
      { sessionId: 'n1', projectId: 'p', kind: 'permission', since: now - 2 * min, summary: 'Run the tests' },
      { sessionId: 'n2', projectId: 'p2', kind: 'permission', since: now - 4 * min, summary: 'Run the resize script on every image' },
      { sessionId: 'd1', projectId: 'p', kind: 'done', since: now - 9 * min, summary: 'Fixed the crop.' },
      // Ticket 1375: a failed run not opened yet waits in Needs you (`quiet` drops it: that is the same run after it was opened, in Recent, marked Failed).
      { sessionId: 'd3', projectId: 'p2', kind: 'error', since: now - 2 * hour, summary: 'Tests failed: 2 of 118' },
    ] as Attention[],
    waiting: { n1: P_LOW, n2: P_MED, n3: P_SER },
  };
};
/** `base` with nothing waiting on the person. */
const quiet = (): Data => { const d = base(); return { ...d, sessions: d.sessions.filter((x) => x.status !== 'needs_you'), attention: [], waiting: {} }; };
const many = (): Data => {
  const titles = ['Wire the usage meter into the inbox header and the activity tab', 'Audit phone copy for developer words', 'Refactor the pairing flow so a Mac that sleeps is woken first', 'Fix the flaky sidebar order test', 'Crop the hero image', 'Write the release notes for 0.1.75', 'Move the approval rules into one place', 'Check the TestFlight build on the SE'];
  const sessions: Session[] = [];
  const attention: Attention[] = [];
  const waiting: Record<string, Permission> = {};
  const kinds = ['claude', 'cursor', 'gemini', 'grok'];
  for (let i = 0; i < 40; i += 1) {
    const id = `m${i}`;
    const pj = PROJECTS[i % PROJECTS.length]!;
    const status = i < 6 ? 'needs_you' : i < 14 ? 'working' : i % 9 === 0 ? 'error' : 'idle';
    sessions.push(ses(id, pj.id, kinds[i % kinds.length]!, `${titles[i % titles.length]}${i > 7 ? ` (${i})` : ''}`, status, (i + 1) * 7 * min));
    if (i < 6) {
      attention.push({ sessionId: id, projectId: pj.id, kind: i === 4 ? 'error' : 'permission', since: now - (i + 1) * 7 * min, summary: i === 4 ? 'Tests failed: 3 of 412' : 'Run npm install' } as Attention);
      if (i !== 4) waiting[id] = perm(`w${i}`, id, i === 2 ? { title: 'Reset to origin', input: { command: SERIOUS_CMD }, risk: { level: 'serious', reason: 'Throws away local changes.' } as never } : { title: 'Run npm install', input: { command: 'npm install --no-audit --no-fund' }, risk: { level: i % 2 ? 'caution' : 'safe', reason: 'Changes node_modules.' } as never });
    }
  }
  return { sessions, attention, waiting, projects: PROJECTS };
};
/** Edge cases: unbroken strings, emoji, CJK and right-to-left text, a 4,000-character command, 1,500 chats, 300 projects. */
const UNBROKEN = `${'build-artifact-'.repeat(3)}${'x'.repeat(160)}`;
const HUGE_CMD = `curl -sS https://example.test/api/v1/upload?token=${'A'.repeat(1200)} -H 'Content-Type: application/json' -d '${JSON.stringify({ files: Array.from({ length: 60 }, (_, i) => `assets/images/hero-${i}.png`) })}'`;
const edge = (): Data => {
  const projects = [...PROJECTS, proj('pe', `client-${'very-long-project-name-'.repeat(4)}end`), ...Array.from({ length: 300 }, (_, i) => proj(`px${i}`, `project-${i}`, { lastOpenedAt: now - i * hour }))];
  const sessions: Session[] = [
    ses('e1', 'pe', 'claude', UNBROKEN, 'needs_you', 1 * min),
    ses('e2', 'p', 'claude', '🚀🔥 Ship the 🎉 release notes 🧪✅ and tell the team 👋', 'needs_you', 2 * min),
    ses('e3', 'p2', 'gemini', '修复移动端标签栏的布局问题并添加截图测试，确保小屏幕也能正常显示', 'working', 3 * min),
    ses('e4', 'p3', 'grok', 'إصلاح شريط التبويب في تطبيق الهاتف وإضافة اختبار للصور', 'idle', 4 * min),
    ...Array.from({ length: 1500 }, (_, i) => ses(`b${i}`, `px${i % 300}`, 'claude', `Background chat ${i}`, i % 50 === 0 ? 'working' : 'idle', (i + 5) * min)),
  ];
  return {
    sessions, projects,
    attention: [
      { sessionId: 'e1', projectId: 'pe', kind: 'permission', since: now - min, summary: UNBROKEN } as Attention,
      { sessionId: 'e2', projectId: 'p', kind: 'permission', since: now - 2 * min, summary: 'Upload 60 images 📸' } as Attention,
    ],
    waiting: {
      e1: perm('we1', 'e1', { title: UNBROKEN, input: { command: HUGE_CMD }, risk: { level: 'serious', reason: 'Sends a token and 60 files to an outside address.' } as never }),
      e2: perm('we2', 'e2', { title: 'Upload 60 images 📸', input: { command: HUGE_CMD }, risk: { level: 'caution', reason: 'Sends files to an outside address.' } as never }),
    },
  };
};
const EDGE_TEXT = [
  `See ${'https://example.test/a/very/long/path/'.repeat(4)}?q=${'z'.repeat(80)} for the log.`,
  '',
  '移动端的标签栏现在可以正常显示四个标签。小屏幕上的标题不会再被截断。',
  '',
  'تم إصلاح شريط التبويب. العناوين الطويلة لا تُقطع على الشاشات الصغيرة.',
  '',
  'Emoji check: ✅ 🚀 👩🏽‍💻 🇮🇳 — mixed with `inline_code_that_is_quite_long_and_unbroken_${"x".repeat(30)}`.',
  '',
  '| A | B | C | D | E | F | G | H |',
  '| --- | --- | --- | --- | --- | --- | --- | --- |',
  ...Array.from({ length: 4 }, (_, r) => `| ${Array.from({ length: 8 }, (_, c) => `r${r}c${c} value`).join(' | ')} |`),
  '',
  '```ts',
  ...Array.from({ length: 400 }, (_, i) => `export const line${i} = compute(${i}, { verbose: true, label: "${'y'.repeat(i % 7 === 0 ? 120 : 10)}" });`),
  '```',
].join('\n');
const EMPTY: Data = { sessions: [], attention: [], waiting: {}, projects: [] };

/** IDX-2057: the agents of the model sheet's pictures, each with its own made-up list, and the Mac's stars and marks. */
const AGENT_PROFILES = [['codex', 'Codex'], ['opencode', 'OpenCode'], ['gemini', 'Gemini'], ['grok', 'Grok'], ['cursor', 'Cursor']].map(([k, label]) => ({ id: `acct-${k}`, provider: k, label, metered: false }) as unknown as Profile);
const named = (value: string, displayName: string, description?: string) => ({ value, displayName, ...(description ? { description } : {}) });
const AGENT_MODELS: Record<string, unknown[]> = {
  'acct-opencode': [
    named('ollama/qwen3.8-abliterated:27b', 'Ollama/Qwen3.8 abliterated 27b'), named('ollama/qwen4', 'Ollama/qwen4'), named('ollama/gemma4:26b', 'Ollama/gemma4 26b'),
    ...['DeepSeek V4.1 Flash Uncensored', 'Venice Uncensored 1.2', 'GLM 5.3 Flash', 'Kimi K3.1 Pro', 'Qwen 3.8 Max', 'MiniMax M4', 'Claude Sonnet 5.6'].map((n) => ({ ...named(`venice/${n.toLowerCase().replace(/ /g, '-')}`, `Venice/${n}`), venice: { inputPerM: 0.165, outputPerM: 0.66, privacy: 'private' } })),
    named('opencode/big-pickle', 'OpenCode/Big Pickle'), named('opencode/flint', 'OpenCode/Flint V1.1'),
  ],
  'acct-codex': [named('gpt-6.3-sol', 'GPT-6.3 Sol'), named('gpt-6.2-astra', 'GPT-6.2 Astra')],
  'acct-cursor': [named('composer-2', 'Composer 2', 'Included in your plan')],
};
const PICKS = { starred: { claude: ['sonnet'], opencode: ['venice/venice-uncensored-1.2'], codex: ['gpt-6.3-sol'] }, marks: {}, imported: true };
const withContext = (list: Message[]): Message[] => list.map((m, i) => (i === list.length - 1 ? { ...m, parts: [...m.parts, { type: 'context', usedTokens: 24_000, maxTokens: 200_000, percentage: 12 }] } as Message : m));

const chatMessages = (id: string): Message[] => (id === 'd1' ? withContext(rawMessages(id)) : rawMessages(id));
const rawMessages = (id: string): Message[] => {
  if (id === 'sh1') return [
    { id: 'sh-u', sessionId: 'sh1', role: 'user', ts: now - 12 * min, parts: [{ type: 'text', text: 'Add an is_sorted helper with tests.' }] },
    { id: 'sh-a', sessionId: 'sh1', role: 'assistant', ts: now - 10 * min, parts: [{ type: 'text', text: 'Added is_sorted in src/sort and its tests.' }] },
  ] as Message[];
  // A long chat (300 turns of mixed prose, lists, code and work lines) for the scroll frame-rate measure.
  if (id === 'lg') {
    return Array.from({ length: 300 }, (_, i) => [
      { id: `u${i}`, sessionId: id, role: 'user', ts: now - (600 - 2 * i) * min, parts: [{ type: 'text', text: `Step ${i + 1}: check the crop on the next screen size and tell me what moved.` }] },
      { id: `a${i}`, sessionId: id, role: 'assistant', ts: now - (599 - 2 * i) * min, parts: [
        { type: 'tool_use', id: `r${i}`, name: 'Read', input: { file_path: `src/screens/Screen${i}.tsx` } },
        { type: 'text', text: i % 3 === 0 ? LONG : `Checked screen ${i + 1}. The face stays inside the frame; the margin is **12 pt** on the small phone.\n\n- title wraps to two lines\n- the button keeps 44 pt\n\n\`pnpm test crop\` passes.` },
      ] },
      { id: `t${i}`, sessionId: id, role: 'tool', ts: now - (599 - 2 * i) * min, parts: [{ type: 'tool_result', id: `r${i}`, output: 'ok', isError: false }] },
    ]).flat() as Message[];
  }
  if (id === 'r1') {
    return [
      { id: 'u', sessionId: id, role: 'user', parts: [{ type: 'text', text: 'Rewrite the footer so the links stack on a phone.' }], ts: now - 4 * min },
      { id: 'a', sessionId: id, role: 'assistant', ts: now - 3 * min, parts: [
        { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'src/Footer.tsx' } },
        { type: 'tool_use', id: 't2', name: 'Edit', input: { file_path: 'src/Footer.tsx', old_string: '<nav className="row">', new_string: '<nav className="stack sm:row">' } },
        { type: 'tool_use', id: 't3', name: 'Bash', input: { command: 'pnpm test footer' } },
      ] },
      { id: 'tr', sessionId: id, role: 'tool', ts: now - 2 * min, parts: [{ type: 'tool_result', id: 't1', output: 'ok', isError: false }, { type: 'tool_result', id: 't2', output: 'ok', isError: false }] },
    ] as Message[];
  }
  if (id === 'r2') {
    return [
      { id: 'u', sessionId: id, role: 'user', parts: [{ type: 'text', text: 'Summarise yesterday’s interviews into themes.' }], ts: now - 4 * min },
      { id: 'a', sessionId: id, role: 'assistant', ts: now - 3 * min, parts: ['one', 'two', 'three'].map((n, i) => ({ type: 'tool_use', id: `p${i}`, name: 'Read', input: { file_path: `interviews/${n}.md` } })) },
    ] as Message[];
  }
  if (id === 'e3' || id === 'e1') {
    return [
      { id: 'u', sessionId: id, role: 'user', parts: [{ type: 'text', text: UNBROKEN }], ts: now - 5 * min },
      { id: 'a', sessionId: id, role: 'assistant', ts: now - 4 * min, parts: [{ type: 'text', text: EDGE_TEXT }] },
    ] as Message[];
  }
  if (id === 'd2') {
    return [
      { id: 'u', sessionId: id, role: 'user', parts: [{ type: 'text', text: 'Here is the bug on my screen.' }, { type: 'image', path: '/Users/me/Library/IDX/images/screenshot-1.png' }], ts: now - 50 * min },
      { id: 'a', sessionId: id, role: 'assistant', ts: now - 46 * min, parts: [{ type: 'text', text: 'I see it: the tab bar stacks its tabs. Here is the fixed screen.' }, { type: 'image', path: '/Users/me/Library/IDX/images/after.png' }] },
    ] as Message[];
  }
  if (id === 'd3') {
    return [
      { id: 'u', sessionId: id, role: 'user', parts: [{ type: 'text', text: 'Run the full test suite and fix what fails.' }], ts: now - 3 * hour },
      { id: 'a', sessionId: id, role: 'assistant', ts: now - 2 * hour, parts: [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'pnpm -r test --reporter=verbose' } }, { type: 'text', text: 'Three tests fail in `gateway.test.ts`. The token is read before the pairing record loads. I will move the read behind `await store.ready()`.' }] },
      { id: 't', sessionId: id, role: 'tool', ts: now - 2 * hour, parts: [{ type: 'tool_result', id: 'b1', output: `${Array.from({ length: 30 }, (_, i) => (i > 26 ? `FAIL gateway.test.ts > pairs ${i}: expected token, got undefined` : `ok ${i} test`)).join('\n')}\n\n      Tests  3 failed | 409 passed (412)`, isError: true }] },
    ] as Message[];
  }
  return [
    { id: 'u', sessionId: id, role: 'user', parts: [{ type: 'text', text: 'Crop the hero so a face stays in frame on a small phone, and show me the table, the list and the code.' }], ts: now - 10 * min },
    { id: 'a', sessionId: id, role: 'assistant', ts: now - 9 * min, parts: [
      { type: 'tool_use', id: 'e1', name: 'Edit', input: { file_path: L('src/Hero.tsx', 'src/features/customer-onboarding/identity-verification/components/IdentityVerificationStepWithDocumentUpload.tsx'), old_string: 'const FRAME = [0, 0];\nconst anchor = height / 2;', new_string: 'const FRAME = faceFrame(hero);\nif (!FRAME) return null;\n\nexport const HERO_RATIO = 16 / 9;\nconst anchor = height * 0.38;\nconst top = anchor - 12;' } },
      { type: 'text', text: LONG },
    ] },
    { id: 't', sessionId: id, role: 'tool', ts: now - 9 * min, parts: [{ type: 'tool_result', id: 'e1', output: 'Updated src/Hero.tsx', isError: false }] },
    { id: 's', sessionId: id, role: 'system', ts: now - 9 * min, parts: [{ type: 'files_changed', files: [{ path: L('src/components/hero/Hero.tsx', 'src/features/customer-onboarding/identity-verification/components/IdentityVerificationStepWithDocumentUpload.tsx'), add: 6, del: 2 }, { path: L('src/components/hero/crop.test.ts', 'src/features/customer-onboarding/identity-verification/components/IdentityVerificationStepWithDocumentUpload.test.ts'), add: 4, del: 1 }], diff: true }, { type: 'worked', durationMs: 74_000, toolCount: 3 }] },
  ] as Message[];
};

const result: ChatResult = {
  sessionId: 'd1', projectId: 'p', replyId: 'a', summaryId: 's', spokenSummary: 'Fixed the crop so faces stay inside the frame.', finishedAt: now - 9 * min, outcome: 'done',
  files: { count: 2, add: 10, del: 3, list: [{ path: L('src/components/hero/Hero.tsx', 'src/features/customer-onboarding/identity-verification/components/IdentityVerificationStepWithDocumentUpload.tsx'), add: 6, del: 2 }, { path: L('src/components/hero/crop.test.ts', 'src/features/customer-onboarding/identity-verification/components/IdentityVerificationStepWithDocumentUpload.test.ts'), add: 4, del: 1 }], diff: true }, workedMs: 74_000, steps: 3,
  detail: {
    happened: ['The hero crop now keeps faces inside the frame on a phone.', 'A table of viewports is in the reply.'],
    why: ['The old crop was centred, so faces were cut off on the small phone.'],
    notDone: ['The OG image still uses the old crop.'],
    question: 'Change the OG image too?',
    checks: [{ id: 'build', label: 'Build', ok: true }, { id: 'typecheck', label: 'Typecheck', ok: false }],
  },
};

// IDX-1166 lane F: pull request scenes (the Mac's `pr.checks` answer per chat).
type PrScene = { pr: PrInfo; checks: PrCheck[] };
const ck = (name: string, bucket: PrCheck['bucket']): PrCheck => ({ name, workflow: 'CI', state: bucket.toUpperCase(), bucket, link: '', startedAt: null, completedAt: null });
const PR_URL = 'https://github.com/o/r/pull/894';
const PR_FAILING: PrScene = { pr: { number: 894, state: 'OPEN', checks: 'failing', draft: false, url: PR_URL }, checks: [ck('lint', 'pass'), ck('build', 'fail'), ck('typecheck', 'fail'), ck('test', 'pass')] };
const PR_RUNNING: PrScene = { pr: { number: 894, state: 'OPEN', checks: 'pending', draft: false, url: PR_URL }, checks: [ck('lint', 'pass'), ck('build', 'pass'), ck('typecheck', 'pass'), ck('test (1/3)', 'pending'), ck('test (2/3)', 'pending'), ck('test (3/3)', 'pending')] };
const PR_PASSING: PrScene = { pr: { number: 894, state: 'OPEN', checks: 'passing', draft: false, url: PR_URL }, checks: [ck('lint', 'pass'), ck('build', 'pass'), ck('test', 'pass')] };
let prFor: Record<string, PrScene> = {};
const DIFF = [
  { path: L('src/components/hero/Hero.tsx', 'src/features/customer-onboarding/identity-verification/components/IdentityVerificationStepWithDocumentUpload.tsx'), kind: 'text', add: 6, del: 2, patch: '@@ -10,6 +10,10 @@\n import { crop } from \'./crop\';\n \n-const FRAME = [0, 0];\n+const FRAME = faceFrame(hero);\n+if (!FRAME) return null;\n+\n+export const HERO_RATIO = 16 / 9;\n' },
  { path: L('src/components/hero/crop.test.ts', 'src/features/customer-onboarding/identity-verification/components/IdentityVerificationStepWithDocumentUpload.test.ts'), kind: 'text', add: 4, del: 1, patch: '@@ -1,3 +1,6 @@\n-it(\'crops\', () => {});\n+it(\'keeps a face in frame\', () => {\n+  expect(crop(face)).toContain(face);\n+});\n' },
];
let pendingFor: Record<string, Permission[]> = {};
let attachSeq = 0;
// The fixture build attaches a bundled picture instead of opening the system picker.
pickers.current = { library: async () => [{ uri: SHOT_PICTURE_URI, width: SHOT_PICTURE.width, height: SHOT_PICTURE.height }], camera: async () => ({ uri: SHOT_PICTURE_URI, width: SHOT_PICTURE.width, height: SHOT_PICTURE.height }) };
let waitingSeed: Record<string, Permission> = {};
const conn = {
  call: async (method: string, params: { id?: string } = {}) => {
    if (method === 'session.messages') return { messages: chatMessages(params.id ?? 'd1'), pendingPermissions: pendingFor[params.id ?? ''] ?? (waitingSeed[params.id ?? ''] ? [waitingSeed[params.id ?? '']!] : []) };
    if (method === 'session.result') return params.id === 'd3' ? { ...result, outcome: 'failed', detail: { ...result.detail!, checks: [{ id: 'tests', label: 'Tests', ok: false }] } } : result;
    if (method === 'phone.usage') return useApp.getState().usage;
    if (method === 'account.usage') return useApp.getState().accountUsage;
    if (method === 'pr.checks') { const r = prFor[(params as { sessionId?: string }).sessionId ?? '']; return r ?? null; }
    if (method === 'pr.status') return null;
    if (method === 'pr.failureReport') return { text: 'The pull request checks failed. PR #894.', failing: 2 };
    if (method === 'session.diff') return DIFF;
    if (method === 'session.results') return [result];
    // Each agent offers its own models: a Cursor, Gemini or Grok chat is never shown on a Claude model.
    if (method === 'account.models') {
      const account = (params as { id?: string }).id ?? 'acct';
      return account === 'acct' ? { models: [{ value: 'opus', displayName: L('Opus 5.5', 'Opus 5.5 with the one million token context window') }, { value: 'sonnet', displayName: 'Sonnet 5.5' }], source: 'cli' }
        : { models: AGENT_MODELS[account] ?? [{ value: 'auto', displayName: 'Auto' }], source: 'cli' };
    }
    // IDX-1113: the start of a chat with no project and a mode change answer like the Mac, so the pictures and the Maestro flows run the real screens end to end.
    if (method === 'session.quickStart') return { project: proj('q', 'chat-scratch', { quick: true } as never), session: ses('qs1', 'q', 'claude', 'New chat', 'idle', 0) };
    if (method === 'session.create') return ses('qs1', (params as { projectId?: string }).projectId ?? 'p', 'claude', 'New chat', 'idle', 0);
    if (method === 'phone.attachment.put') { const { part, parts } = params as unknown as { part: number; parts: number }; return part === parts - 1 ? { id: `att-${++attachSeq}`, type: 'image/jpeg', bytes: 1000 } : { received: part + 1 }; }
    if (method === 'session.image') return { mime: 'image/jpeg', data: SHOT_PICTURE.base64 };
    if (method === 'session.send') {
      // A message with pictures shows up in the thread, as the Mac's reply would bring it.
      const { id, input } = params as unknown as { id: string; input: { text: string; attachments?: string[] } };
      if (input.attachments && input.attachments.length > 0) {
        const msg = { id: `sent-${++attachSeq}`, sessionId: id, role: 'user', ts: Date.now(), parts: [...(input.text ? [{ type: 'text', text: input.text }] : []), ...input.attachments.map((a) => ({ type: 'image', path: `/Users/me/Library/IDX/images/phone/${a}.jpg` }))] } as Message;
        const cur = useApp.getState().chats[id];
        setChat(id, [...(cur?.messages ?? []), msg], cur?.pending ?? []);
      }
      return { messageId: 'm1' };
    }
    if (method === 'session.setMode') { const { id, mode } = params as { id: string; mode: string }; return { ...useApp.getState().sessions[id]!, permissionMode: mode }; }
    if (method === 'project.cards') return { cards: [{ projectId: 'p', branch: L('feat/hero-crop', 'feature/NW-4821-customer-onboarding-identity-verification-document-upload'), dirty: 3, unpushed: 2 }] };
    if (method === 'labs.get') return { features: [] };
    if (method === 'phone.alerts.get') return { subscribed: false, enabled: false };
    if (method === 'session.search') return [{ messageId: 'a', sessionId: 'd1', projectId: 'p', cli: 'claude', ts: now, snippet: 'keep the face inside the frame on a phone' }];
    if (method === 'search.status') return { state: 'ready' };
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

type Net = 'online' | 'connecting' | 'offline' | 'unpaired';
type SceneDef = { pr?: Record<string, PrScene>; data: () => Data; net?: Net; loaded?: boolean; tab?: AppState['tab']; screen: (k: string) => React.ReactNode; pending?: Record<string, Permission[]>; /** Focuses the message box (the keyboard-up picture). */ focus?: boolean; /** Opens "This chat" (or its model page). */ page?: 'root' | 'model' | 'mode' | 'limits'; newPicker?: 'project' | 'account' | 'model' | 'mode'; /** IDX-1356: a made-up Mac on this Wi-Fi (no real browse in pictures); 'none': nothing found yet, after a few seconds. */ /** ticket 2000: how old the account reading is. */ usageAgeMs?: number; find?: boolean | 'none'; /** IDX-1356: the find code screen with this number. */ code?: string; /** IDX-2057: every agent has an account. */ agents?: boolean; models?: { view?: string; query?: string; place?: string } };
/** The Inbox under its header. */
const inbox = (node: React.ReactNode) => <Under options={workOptions()}>{node}</Under>;
const projectPage = (node: React.ReactNode) => <Under options={bareOptions()} pushed>{node}</Under>;
const chatsPage = (node: React.ReactNode) => <Under options={chatsOptions()}>{node}</Under>;
const page = (title: string, node: React.ReactNode) => <Under options={pushedOptions(title)} pushed>{node}</Under>;
const chat = (id: string) => () => <ChatV2 key={id} id={id} conn={conn} />;
/**
 * Pictures build only: while mounted, counts presented JS frames each second (requestAnimationFrame) and posts the count, the longest gap
 * and the number of gaps over 25 ms to the scene server, so a scroll run can report a frame rate without a profiler.
 */
function PerfProbe() {
  useEffect(() => {
    // Measure what a normal build does: no per-text cut check while the scroll runs (turned back on when the scene goes).
    setCutReporting(false);
    let raf = 0;
    let last = 0;
    let start = 0;
    let frames = 0;
    let longGaps = 0;
    let maxGap = 0;
    const tick = (t: number) => {
      if (last) {
        const gap = t - last;
        frames += 1;
        if (gap > 25) longGaps += 1;
        if (gap > maxGap) maxGap = gap;
      } else start = t;
      last = t;
      if (t - start >= 1000) {
        void fetch(`${sceneUrl()}/perf?frames=${frames}&ms=${Math.round(t - start)}&long=${longGaps}&max=${Math.round(maxGap)}&screen=${perfCount.screen}&rows=${perfCount.rows}&prose=${perfCount.prose}`).catch(() => undefined);
        perfCount.screen = 0; perfCount.rows = 0; perfCount.prose = 0;
        start = t; frames = 0; longGaps = 0; maxGap = 0;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); setCutReporting(true); };
  }, []);
  return null;
}
export const SCENES: Record<string, SceneDef> = {
  inbox: { data: base, screen: () => inbox(<WorkScreen conn={conn} />) },
  'inbox-many': { data: many, screen: () => inbox(<WorkScreen conn={conn} />) },
  'inbox-empty': { data: () => EMPTY, screen: () => inbox(<WorkScreen conn={conn} />) },
  'inbox-loading': { data: () => EMPTY, net: 'connecting', loaded: false, screen: () => inbox(<WorkScreen conn={conn} />) },
  'inbox-offline': { data: () => EMPTY, net: 'offline', loaded: false, screen: () => inbox(<WorkScreen conn={conn} />) },
  'inbox-cached': { data: base, net: 'offline', screen: () => inbox(<WorkScreen conn={conn} />) },
  'inbox-unpaired': { data: base, net: 'unpaired', screen: () => inbox(<WorkScreen conn={conn} />) },
  chat: { data: base, screen: chat('d1') },
  'ship-changed': { data: base, screen: chat('sh1') },
  'ship-failing': { data: base, pr: { sh1: PR_FAILING }, page: 'root', screen: chat('sh1') },
  'ship-running': { data: base, pr: { sh1: PR_RUNNING }, page: 'root', screen: chat('sh1') },
  'ship-passing': { data: base, pr: { sh1: PR_PASSING }, page: 'root', screen: chat('sh1') },
  'ship-changes': { data: base, screen: () => page(PHONE_REMOTE.app.changesTitle, <ChangesScreen conn={conn} id="d1" summaryId="sum" />) },
  'inbox-done': { data: quiet, pr: { d1: PR_FAILING }, screen: () => inbox(<WorkScreen conn={conn} />) },
  /** Nothing waits on you, so the Done rows are on the first screen; three chats carry a pull request in different states. */
  'inbox-pr': { data: quiet, pr: { d1: PR_PASSING, sh1: PR_RUNNING, d2: PR_FAILING }, screen: () => inbox(<WorkScreen conn={conn} />) },
  'chat-low': { data: base, pending: { n1: [P_LOW] }, screen: chat('n1') },
  'chat-medium': { data: base, pending: { n2: [P_MED] }, screen: chat('n2') },
  'chat-serious': { data: base, pending: { n3: [P_SER] }, screen: chat('n3') },
  /** Ticket 2020: Always allow on an edit says that it lets every file change through, deletes too. */
  'chat-edit': { data: base, pending: { n1: [P_EDIT] }, screen: chat('n1') },
  'chat-details-sheet': { data: base, page: 'root', screen: chat('d1') },
  /** Ticket 2051: the Mac is away: the low plan limit is the last known one, and quiet. */
  'chat-details-away': { data: base, net: 'offline', page: 'root', screen: chat('d1') },
  'chat-model-sheet': { data: base, page: 'model', screen: chat('d1') },
  'chat-mode-sheet': { data: base, page: 'mode', screen: chat('d1') },
  'chat-limits-sheet': { data: base, page: 'limits', screen: chat('d1') },
  /** ticket 2000: the Mac's last reading is old: the figure at the top says how old. */
  'chat-limit-old': { data: base, usageAgeMs: 2 * hour, screen: chat('d1') },
  /** IDX-2057: the one model sheet: an agent's favourites first; OpenCode's places; search with the keyboard up; the account and its windows. */
  'new-model-sheet': { data: base, agents: true, newPicker: 'model', models: { view: 'claude' }, screen: () => <NewChatScreen conn={conn} autoFocus={false} /> },
  'new-model-opencode': { data: base, agents: true, newPicker: 'model', models: { view: 'opencode' }, screen: () => <NewChatScreen conn={conn} autoFocus={false} /> },
  'new-model-search': { data: base, agents: true, newPicker: 'model', models: { view: 'claude', query: 'so' }, screen: () => <NewChatScreen conn={conn} autoFocus={false} /> },
  'new-account-sheet': { data: base, newPicker: 'account', screen: () => <NewChatScreen conn={conn} autoFocus={false} /> },
  'new-mode-sheet': { data: base, newPicker: 'mode', screen: () => <NewChatScreen conn={conn} autoFocus={false} /> },
  'new-project-sheet': { data: base, newPicker: 'project', screen: () => <NewChatScreen conn={conn} autoFocus={false} /> },
  'chat-question': { data: base, pending: { n1: [P_Q] }, screen: chat('n1') },
  'chat-plan': { data: base, pending: { n1: [P_PLAN] }, screen: chat('n1') },
  'chat-running': { data: base, screen: chat('r1') },
  /** The keyboard up over a chat: the message box must sit right above it (IDX-1256). */
  'chat-keyboard': { data: base, focus: true, screen: chat('d1') },
  /** IDX-1343: the medium decision card (with Always allow) and the keyboard up: the card must stay clear of the message box. */
  'chat-medium-keyboard': { data: base, pending: { n2: [P_MED] }, focus: true, screen: chat('n2') },
  /** Ticket 2020: a High request and the keyboard up: the command and its Review stay on screen. */
  'chat-serious-keyboard': { data: base, pending: { n3: [P_SER] }, focus: true, screen: chat('n3') },
  'new-keyboard': { data: base, focus: true, screen: () => <NewChatScreen conn={conn} autoFocus /> },
  /** ticket 2000: Run without asking with the keyboard up: the mode word in the message box is red. */
  'chat-bypass-keyboard': { data: () => { const d = base(); return { ...d, sessions: d.sessions.map((x) => (x.id === 'd1' ? { ...x, permissionMode: 'bypass' as const } : x)) }; }, focus: true, screen: chat('d1') },
  'chat-running-many': { data: base, screen: chat('r2') },
  /** Ticket 2050: Claude Code crashed. The words are in the order its driver stores them: the exit first, the program's own output after it. */
  'chat-error': { data: () => { const d = base(); return { ...d, sessions: d.sessions.map((x) => (x.id === 'd3' ? { ...x, kind: 'claude' as const, model: 'opus', profileId: 'acct', lastError: 'Claude Code process exited with code 1. stderr: Error: ENOSPC: no space left on device, write\n    at writeSync (node:fs:918:3)\n    at append (cli.js:118:9)' } : x)) }; }, screen: chat('d3') },
  'chat-offline': { data: base, net: 'offline', pending: { n2: [P_MED] }, screen: chat('n2') },
  'inbox-edge': { data: edge, screen: () => inbox(<WorkScreen conn={conn} />) },
  'chat-edge': { data: edge, screen: chat('e3') },
  'chat-edge-approval': { data: edge, pending: { e1: [edge().waiting.e1!] }, screen: chat('e1') },
  'chats-edge': { data: edge, tab: 'chats', screen: () => chatsPage(<ChatsScreen conn={conn} />) },
  'chat-image': { data: base, screen: chat('d2') },
  'chat-long': { data: base, screen: () => <><ChatV2 key="lg" id="lg" conn={conn} /><PerfProbe /></> },
  // IDX-1247: voice-note states in the message box (the recorder is a preview state: a simulator has no microphone to record).
  'chat-voice-recording': { data: base, screen: () => { previewVoice({ phase: 'recording', ms: 12_000, levels: Array.from({ length: 29 }, (_, i) => i < 5 ? 0 : 0.12 + 0.8 * Math.abs(Math.sin(i / 2.3)) * Math.abs(Math.cos(i / 5))) }); return chat('d1')(); } },
  'chat-voice-holding': { data: base, screen: () => { previewVoice({ phase: 'recording', ms: 4_000, holding: true, levels: Array.from({ length: 29 }, (_, i) => i < 5 ? 0 : 0.12 + 0.8 * Math.abs(Math.sin(i / 2.3)) * Math.abs(Math.cos(i / 5))) }); return chat('d1')(); } },
  'chat-voice-working': { data: base, screen: () => { previewVoice({ phase: 'working', where: 'mac' }); return chat('d1')(); } },
  /** IDX-1113: after a note the muted line says who wrote it down. */
  'chat-voice-wrote': { data: base, screen: () => { previewVoice({ phase: 'idle', wrote: 'phone' }); return chat('d1')(); } },
  'chat-voice-error': { data: base, screen: () => { previewVoice({ phase: 'error', error: VOICE_NOTES.copy.errors.unreachable, canRetry: true }); return chat('d1')(); } },
  new: { data: base, screen: () => <NewChatScreen conn={conn} autoFocus={false} /> },
  /** Ticket 1375: the app's root is the Inbox again (all three sections), and the same with nothing needing you. The first-time welcome is `inbox-empty`. */
  home: { data: base, screen: () => inbox(<WorkScreen conn={conn} />) },
  'home-quiet': { data: quiet, screen: () => inbox(<WorkScreen conn={conn} />) },
  chats: { data: base, tab: 'chats', screen: () => chatsPage(<ChatsScreen conn={conn} />) },
  project: { data: base, tab: 'chats', screen: () => projectPage(<ProjectScreen projectId="p" conn={conn} />) },
  results: { data: base, screen: () => inbox(<WorkScreen conn={conn} />) },
  settings: { data: base, screen: () => <Under options={pushedOptions(PHONE_REMOTE.v2.settings.title)}><SettingsScreen conn={conn} origin="http://studio.tail1234.ts.net:7421" /></Under> },
  pair: { data: () => EMPTY, screen: () => <PairScreen /> },
  /** IDX-1356: the Mac found on this Wi-Fi, with Connect (made-up Mac), and the number to compare after the tap. */
  'pair-find': { data: () => EMPTY, find: true, screen: () => <PairScreen /> },
  'pair-find-code': { data: () => EMPTY, find: true, code: '482913', screen: () => <PairScreen /> },
  'pair-find-looking': { data: () => EMPTY, find: 'none', screen: () => <PairScreen /> },
  gallery: { data: base, screen: () => <Gallery /> },
  update: { data: base, screen: () => <UpdateNeededScreen kind="macOld" hostVersion="0.1.40" minVersion={featureSince('pair.native')} origin="http://shot.local" onTryAgain={() => undefined} /> },
  ...ANSWER_SCENES,
  ...WORK_SCENES,
  ...CHAT_SCENES,
  ...REQUEST_SCENES,
};

const SHOT_MAC = { key: 'Studio Mac', name: 'Studio Mac', id: '3f9c2a7be41d8065' };
const SHOT_FINDER: MacFinder = {
  type: '_idx-phone._tcp',
  browse: (on) => { on.state?.('ready'); on.found(SHOT_MAC); return () => undefined; },
  originOf: async () => null,
};
const SHOT_FINDER_NONE: MacFinder = { ...SHOT_FINDER, browse: (on) => { on.state?.('ready'); return () => undefined; } };
const SHOT_SECURITY = { secureEnclave: false, random: (n: number) => new Uint8Array(n).fill(7), publicKey: async () => '', sign: async () => new Uint8Array(0) } as DeviceSecurity;

/** A scene by id, or null. Never another scene's definition. */
export const sceneOf = (id: string): SceneDef | null => (Object.hasOwn(SCENES, id) ? SCENES[id]! : null);

export function seed(id: string): void {
  previewVoice(null);
  const sc = sceneOf(id);
  if (!sc) return;
  const d = sc.data();
  const net = sc.net ?? 'online';
  pendingFor = sc.pending ?? {};
  prFor = sc.pr ?? {};
  usePrs.setState({ byChat: {}, fixSentAt: {} });
  useShotSheet.setState({ always: false, confirm: null });
  useShotMenu.setState({ page: sc.page ?? null, newPicker: sc.newPicker ?? null, models: sc.models ?? null });
  useShotFocus.setState({ focus: !!sc.focus });
  // IDX-1356: pictures never browse the real Wi-Fi. A find scene shows one made-up Mac; every other scene has no finder (as before).
  finderOverride.current = sc.find === 'none' ? SHOT_FINDER_NONE : sc.find ? SHOT_FINDER : null;
  deviceSecurityOverride.current = sc.find ? SHOT_SECURITY : undefined;
  useShotFind.setState({ finding: sc.code ? { mac: SHOT_MAC.name, code: sc.code } : null, waited: sc.find === 'none' });
  for (const [cid, v] of Object.entries(prFor)) putPr(cid, { pr: v.pr, checks: v.checks, loaded: true });
  waitingSeed = d.waiting;
  const loaded = sc.loaded ?? true;
  const readAt = now - (sc.usageAgeMs ?? 0);
  useApp.setState({
    hosts: id === 'pair' || id.startsWith('pair-') ? [] : [{ origin: 'http://studio.tail1234.ts.net:7421', deviceId: 'd', token: 'ab'.repeat(32), label: L('Studio Mac', 'The studio desktop in the upstairs office (M4 Ultra)'), pairedAt: 1 }],
    conn: net, offlineSince: net === 'offline' ? now - 18 * min : null, homeLoaded: loaded, homeAt: loaded ? now - (net === 'online' ? 0 : 21 * min) : null, v2: true, labs: [],
    projects: loaded ? d.projects : [], profiles: sc.agents ? [profile, ...AGENT_PROFILES] : [profile], picks: PICKS,
    // ticket 2000: the chat's own account limits (the same made-up 81% of the week as `usage` below).
    accountUsage: loaded ? [{ accountId: 'acct', updatedAt: readAt, windows: [{ id: 'five_hour', percent: 42, at: readAt, resetsAt: now + 2 * hour }, { id: 'seven_day', percent: 81, at: readAt, resetsAt: now + 50 * hour }] }] : null,
    sessions: loaded ? Object.fromEntries(d.sessions.map((x) => [x.id, x])) : {},
    attention: loaded ? d.attention : [], snoozes: loaded ? d.snoozes ?? [] : [], waiting: loaded ? d.waiting : {}, inboxNote: null,
    chats: loaded ? Object.fromEntries(d.sessions.map((x) => [x.id, { messages: chatMessages(x.id), pending: pendingFor[x.id] ?? [], streaming: x.id === 'r1' ? { live: 'The footer links now stack under 600 points. Running the footer tests to check nothing else moved' } : {}, loaded: true }])) : {},
    usage: { enabled: true, accounts: [
      { label: L('Claude · Personal', 'Claude · Personal account for the long-running agency work'), provider: 'claude', windows: [{ id: 'five_hour', percent: 42 }, { id: 'seven_day', percent: 81 }] },
      { label: 'Codex', provider: 'cursor', windows: [{ id: 'five_hour', percent: 96 }] },
    ] } as never,
    compat: { source: 'hello', hostVersion: '0.1.74', protocol: { current: 1, min: 1 }, features: new Set(['results.v1', 'chat.model', 'model.picks']), phoneMin: null, phoneLatest: null, verdict: 'ok' },
    cards: { p: { projectId: 'p', branch: L('feat/hero-crop', 'feature/NW-4821-customer-onboarding-identity-verification-document-upload'), dirty: 3, unpushed: 2 } as never },
    tab: sc.tab ?? 'inbox', route: { name: 'inbox' }, history: [],
  });
}

/** Says "drawn" for one scene: after its own view has been laid out and two frames have gone out. */
function Drawn({ k, children }: { k: string; children: React.ReactNode }) {
  const [laid, setLaid] = useState(false);
  useEffect(() => (laid ? afterFrames(() => report('ack', k)) : undefined), [laid, k]);
  return <View style={{ flex: 1 }} onLayout={() => setLaid(true)}>{children}</View>;
}

function UnknownScene({ k, id }: { k: string; id: string }) {
  useEffect(() => { report('fail', k, `unknown scene ${id}`); }, [k, id]);
  return <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#ffffff' }}><Text testID="unknown-scene" style={{ color: '#000000' }}>{`Unknown scene: ${id}`}</Text></View>;
}

/** Hands the safe-area insets to the layout probe. */
function ProbeInsets() {
  const i = useSafeAreaInsets();
  useEffect(() => { setProbeInsets({ top: i.top, bottom: i.bottom, left: i.left, right: i.right }); }, [i.top, i.bottom, i.left, i.right]);
  return null;
}
/** IDX-1354: measures the drawn layout when the shots script asks (`layout` in the scene answer goes up) and posts the findings. */
async function sendLayout(req: number): Promise<void> {
  const { frame, findings, items } = await measureLayout();
  const compact = items.map((x) => ({ k: x.kind, id: x.id, l: x.label.slice(0, 60), x: Math.round(x.x), y: Math.round(x.y), w: Math.round(x.w), h: Math.round(x.h), s: [x.slop.x, x.slop.y] }));
  await fetch(`${sceneUrl()}/layout?req=${req}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ frame, findings, items: compact }) }).catch(() => undefined);
}

export function ShotApp() {
  const [scene, setScene] = useState<{ id: string; n: number } | null>(null);
  const { name, c } = useTheme();
  const cur = useRef('');
  const layoutAsked = useRef(0);
  useEffect(() => {
    let live = true;
    const tick = async () => {
      try {
        const r = await fetch(`${sceneUrl()}/scene`);
        const j = (await r.json()) as { id: string; n: number; layout?: number };
        const key = `${j.id}:${j.n}`;
        if (live && j.layout && j.layout !== layoutAsked.current && key === cur.current) { layoutAsked.current = j.layout; void sendLayout(j.layout); }
        if (live && key !== cur.current) { cur.current = key; seed(j.id); setScene(j); }
      } catch {
        if (live && !cur.current) { cur.current = 'inbox:0'; seed('inbox'); setScene({ id: 'inbox', n: 0 }); }
      }
    };
    const t = setInterval(() => void tick(), 250);
    void tick();
    return () => { live = false; clearInterval(t); };
  }, []);
  const key = scene ? `${scene.id}:${scene.n}` : '';
  const sc = scene ? sceneOf(scene.id) : null;
  return (
    <SafeAreaProvider>
      <ProbeInsets />
      <StatusBar style={name === 'dark' ? 'light' : 'dark'} />
      {/* The root paints the theme's page colour, so a scene that is still mounting is never a black frame. */}
      <View style={{ flex: 1, backgroundColor: c.background }}>
        {scene && !sc ? <UnknownScene key={key} k={key} id={scene.id} /> : null}
        {sc && scene ? <Drawn key={key} k={key}>{sc.screen(scene.id)}</Drawn> : null}
      </View>
    </SafeAreaProvider>
  );
}
