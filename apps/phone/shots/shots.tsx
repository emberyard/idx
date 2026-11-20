// Dev-only harness. Renders the real phone web app against a fake Mac.
// /shots/?s=approval|empty|one|error|queued|offline|resultfail|answered&theme=dark|light#/chat/s2
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@idx/tokens/tokens.css';
import '../src/styles.css';
import { App } from '../src/app';
import { markAnswerUnsent, markAnsweredElsewhere } from '../src/unsent';
import { setChat, setHome, usePhone } from '../src/store';
import { applyTheme, useV2 } from '../src/v2';
usePhone.setState({ macName: 'Studio' });
import { putPr } from '../src/ship';

const q = new URLSearchParams(location.search);
const S = q.get('s') ?? 'approval';
const theme = q.get('theme') === 'light' ? 'light' : 'dark';
applyTheme(theme);
useV2.setState({ theme });
const route = q.get('route') ?? (S === 'newchat' || S === 'newchat-old' || S === 'newchat-off' ? '/new-chat' : S === 'empty' || S === 'one' || S === 'offline' || S === 'done' ? '/' : S === 'changes' ? '/c/s2/changes/sum1' : S === 'usage' ? '/usage' : '/c/s2');
if (location.hash !== `#${route}`) history.replaceState(null, '', `${location.pathname}${location.search}#${route}`);

const now = Date.now();
let projects = [
  { id: 'p', name: 'idx', path: '/work/idx', kind: 'folder', createdAt: 1, lastOpenedAt: now, pinned: true, archived: false, quick: false },
];
const sess = (id: string, o: Record<string, unknown>) => ({
  id, projectId: 'p', profileId: 'a', kind: 'claude', title: 'Crop the hero', status: 'idle',
  createdAt: now - 5 * 3600_000, updatedAt: now, lastEventAt: now - 60_000, pinned: false, archived: false, permissionMode: 'ask', preview: 'Keep the face inside the frame', ...o,
});
let sessions = [sess('s2', { title: 'Crop the hero', lastEventAt: now - 120_000 })];
let attention: Record<string, unknown>[] = [
  { sessionId: 's2', projectId: 'p', kind: 'permission', since: now - 120_000, summary: 'Run the resize' },
];
// IDX-1166 lane F: ship states. ship-changed | ship-pending | ship-passing | ship-failing | ship-merged | ship-held | comments | changes | done
const SHIP = S.startsWith('ship-') ? S.slice(5) : S === 'comments' || S === 'changes' || S === 'done' ? S : null;
const prOf = (k: string) => (k === 'pending' ? { number: 894, state: 'OPEN', checks: 'pending', draft: false, url: 'https://github.com/o/r/pull/894' }
  : k === 'passing' ? { number: 894, state: 'OPEN', checks: 'passing', draft: false, url: 'https://github.com/o/r/pull/894' }
    : k === 'failing' || k === 'held' || k === 'done' ? { number: 894, state: 'OPEN', checks: 'failing', draft: false, url: 'https://github.com/o/r/pull/894' }
      : k === 'merged' ? { number: 894, state: 'MERGED', checks: 'passing', draft: false, url: 'https://github.com/o/r/pull/894' } : null);
const ck = (name: string, bucket: string) => ({ name, workflow: 'CI', state: bucket.toUpperCase(), bucket, link: '', startedAt: null, completedAt: null });
const checksOf = (k: string) => (k === 'pending' ? [ck('lint', 'pass'), ck('build', 'pass'), ck('typecheck', 'pass'), ck('test (1/3)', 'pending'), ck('test (2/3)', 'pending'), ck('test (3/3)', 'pending')]
  : k === 'passing' || k === 'merged' ? [ck('lint', 'pass'), ck('build', 'pass'), ck('test', 'pass')]
    : k === 'failing' || k === 'held' || k === 'done' ? [ck('lint', 'pass'), ck('build', 'fail'), ck('typecheck', 'fail'), ck('test', 'pass')] : []);
const shipResult = {
  sessionId: 's2', projectId: 'p', replyId: 'a1', summaryId: 'sum1', spokenSummary: 'Added the is_sorted helper and its tests.', finishedAt: now - 30_000, outcome: 'done',
  files: { count: 7, add: 210, del: 34, diff: true, list: [
    { path: 'src/sort/is_sorted.py', add: 62, del: 0 }, { path: 'src/sort/__init__.py', add: 3, del: 1 }, { path: 'tests/sort/test_is_sorted.py', add: 118, del: 0 },
    { path: 'docs/guides/sorting-with-the-standard-library.md', add: 21, del: 12 }, { path: 'pyproject.toml', add: 6, del: 21 } ] },
  workedMs: 192_000, steps: 14,
  detail: { happened: ['Added is_sorted to src/sort.', 'Wrote tests for empty, sorted and unsorted input.'], why: [], notDone: [], question: null, checks: [{ id: 'test', label: 'pnpm test', ok: true }] },
};
const diffFiles = [
  { path: 'src/sort/is_sorted.py', kind: 'text', add: 6, del: 1, patch: '@@ -1,5 +1,10 @@\n from typing import Iterable\n \n-def check(xs):\n+def is_sorted(xs: Iterable[int]) -> bool:\n+    prev = None\n+    for x in xs:\n+        if prev is not None and x < prev:\n+            return False\n+        prev = x\n+    return True\n' },
  { path: 'tests/sort/test_is_sorted.py', kind: 'text', add: 4, del: 0, patch: '@@ -0,0 +1,4 @@\n+from sort import is_sorted\n+\n+def test_empty():\n+    assert is_sorted([])\n' },
];
if (S === 'bare') { sessions = []; attention = []; }
if (S === 'running') {
  sessions = [sess('s2', { title: 'Crop the hero', status: 'working', lastEventAt: now - 45_000 })];
  attention = [];
}
if (S === 'empty' || S === 'offline' || S === 'newchat' || S === 'newchat-old' || S === 'newchat-off') { sessions = []; attention = []; projects = []; }
if (SHIP) { sessions = [sess('s2', { title: 'Add an is_sorted helper', lastEventAt: now - 30_000 })]; attention = SHIP === 'done' ? [{ sessionId: 's2', projectId: 'p', kind: 'done', since: now - 30_000 }] : []; }
if (S === 'one') { sessions = [sess('s2', { title: 'Crop the hero' })]; attention = []; }
if (S === 'queued') {
  sessions = [sess('s2', { title: 'Crop the hero', status: 'working', lastEventAt: now - 20_000 })];
  attention = [];
}
if (S === 'bypass') {
  sessions = [sess('s2', { title: 'Composer', permissionMode: 'bypass', lastEventAt: now - 60_000 })];
  attention = [];
}
if (S === 'error') {
  sessions = [sess('s2', { title: 'Run the tests', status: 'error', lastEventAt: now - 7_000 })];
  attention = [];
}

const messages = () => {
  if (SHIP === 'comments') return [
    { id: 'c0', sessionId: 's2', role: 'user', ts: now - 90_000, parts: [{ type: 'text', text: 'Add an is_sorted helper.' }] },
    { id: 'c1', sessionId: 's2', role: 'assistant', ts: now - 80_000, parts: [{ type: 'text', text: 'Added it in src/sort/is_sorted.py.' }] },
    { id: 'c2', sessionId: 's2', role: 'user', ts: now - 40_000, parts: [{ type: 'agent_note', text: 'Note from IDX: since your last turn the owner reverted some of your changes. src/sort/__init__.py: whole file put back to before turn 1. tests/sort/test_is_sorted.py: change 2 of 3 put back (lines 4-9). Re-read these files before editing them again.' }, { type: 'text', text: 'Review comments on your changes (2). Address each one, then reply with what you changed for each number.' }, { type: 'review_comments', items: [{ id: 'k1', path: 'src/sort/is_sorted.py', line: 12, endLine: 12, text: 'Why a loop and not all()?' }, { id: 'k2', path: 'tests/sort/test_is_sorted.py', line: 3, endLine: 5, text: 'Add a case for equal neighbours.' }] }] },
  ];
  if (SHIP) return [
    { id: 'm0', sessionId: 's2', role: 'user', ts: now - 200_000, parts: [{ type: 'text', text: 'Add an is_sorted helper with tests.' }] },
    { id: 'm1', sessionId: 's2', role: 'assistant', ts: now - 40_000, parts: [{ type: 'text', text: 'Added is_sorted in src/sort and its tests.' }] },
  ];
  if (S === 'error') return [
    { id: 'e1', sessionId: 's2', role: 'user', ts: now - 9000, parts: [{ type: 'text', text: 'Run the full test suite and fix what fails.' }] },
    { id: 'e2', sessionId: 's2', role: 'assistant', ts: now - 8000, parts: [{ type: 'tool_use', id: 'tb1', name: 'Bash', input: { command: 'pnpm -r test' } }] },
    { id: 'e3', sessionId: 's2', role: 'tool', ts: now - 7000, parts: [{ type: 'tool_result', id: 'tb1', output: 'TypeError: Cannot read properties of undefined (reading token)\n at gateway.ts:120', isError: true }] },
  ];
  if (S === 'queued') return [
    { id: 'q1', sessionId: 's2', role: 'user', ts: now - 40_000, parts: [{ type: 'text', text: 'Crop the hero so a face stays in frame.' }] },
    { id: 'q2', sessionId: 's2', role: 'assistant', ts: now - 20_000, parts: [{ type: 'tool_use', id: 'tu1', name: 'Edit', input: { file_path: 'src/Hero.tsx' } }] },
    { id: 'q3', sessionId: 's2', role: 'user', ts: now - 5_000, queued: true, parts: [{ type: 'text', text: 'Also update the OG image when this finishes.' }] },
  ];
  return [
    { id: 'm1', sessionId: 's2', role: 'user', ts: now - 5000, parts: [{ type: 'text', text: 'Resize the hero for a small phone and tell me before you write files.' }] },
  ];
};
const perm = {
  id: 'perm1', sessionId: 's2', ts: now - 120_000, tool: 'Bash', title: 'Run the resize',
  input: { command: 'node scripts/resize.mjs --all' },
  risk: S === 'serious'
    ? { level: 'serious', reason: 'This throws away commits that are not on the remote' }
    : { level: 'caution', reason: 'Runs a script in this project' },
  held: false, isQuestion: false, resolvedAs: null,
};
if (SHIP === 'held') { perm.title = 'Push the fix'; perm.input = { command: 'git push -u origin feat/IDX-12-sort-helper' }; perm.risk = { level: 'serious', reason: 'You asked to review fixes before they are pushed' }; sessions = [sess('s2', { title: 'Fix the failing build', lastEventAt: now - 20_000, status: 'needs_you' })]; attention = [{ sessionId: 's2', projectId: 'p', kind: 'permission', since: now - 20_000 }]; }
if (S === 'serious') {
  perm.title = 'Reset the branch';
  perm.input = { command: 'git reset --hard' };
  sessions = [sess('s2', { title: 'Tidy the branch', lastEventAt: now - 120_000 })];
}

// IDX-1247: voice-note states (?s=voice | voice-working | voice-error). Microphone input cannot be simulated in a browser test, so the
// recorder and its level are fakes here; a real iPhone/Safari recording is not covered by these pictures.
const VOICE = S.startsWith('voice');
if (VOICE) {
  let t = 0;
  class FakeRecorder {
    static isTypeSupported = (x: string) => x === 'audio/mp4';
    mimeType = 'audio/mp4';
    ondataavailable: ((e: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    start() { /* fake */ }
    stop() { this.ondataavailable?.({ data: new Blob([new Uint8Array(20_000)], { type: 'audio/mp4' }) }); this.onstop?.(); }
  }
  (window as unknown as { MediaRecorder: unknown }).MediaRecorder = FakeRecorder;
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [{ stop() { /* fake */ } }] }) } });
  class FakeAudio {
    createAnalyser() { return { fftSize: 512, getByteTimeDomainData(b: Uint8Array) { t += 1; const amp = 18 + 40 * Math.abs(Math.sin(t / 3)) * (0.5 + 0.5 * Math.sin(t / 11)); for (let i = 0; i < b.length; i += 1) b[i] = 128 + Math.round(amp * Math.sin(i / 3)); } }; }
    createMediaStreamSource() { return { connect() { /* fake */ } }; }
    close() { return Promise.resolve(); }
  }
  (window as unknown as { AudioContext: unknown }).AudioContext = FakeAudio;
}

async function call(m: string, p: Record<string, unknown>): Promise<unknown> {
  if (VOICE && m === 'host.hello') return { hostVersion: '0.1.89', protocol: { current: 1, min: 1 }, features: ['voice.notes'], methods: ['voice.status', 'voice.transcribe'], events: [], deprecated: [] };
  if (VOICE && m === 'voice.status') return { ready: true, engine: 'assemblyai', reason: null, maxSeconds: 300, maxBytes: 10485760, chunkBytes: 524288 };
  if (VOICE && m === 'voice.transcribe') {
    if (S === 'voice-working') return new Promise(() => undefined);
    if (S === 'voice-error') throw new Error('offline');
    return { text: 'Run the tests again, then fix the login page so the error shows under the field.', engine: 'assemblyai' };
  }
  if (S === 'resultfail' && (m === 'session.answerPermission' || m === 'session.result')) throw new Error('connection reset');
  if (SHIP && m === 'session.result') return shipResult;
  if (SHIP && m === 'session.results') return SHIP === 'done' ? [shipResult] : [];
  if (SHIP && m === 'session.diff') return diffFiles;
  if (SHIP && (m === 'pr.checks' || m === 'pr.status')) { const pr = prOf(SHIP); return m === 'pr.status' ? pr : pr ? { pr, checks: checksOf(SHIP) } : null; }
  if (SHIP && m === 'pr.failureReport') return { text: 'The pull request checks failed. PR #894 "IDX-12 Add is_sorted helper", branch feat/IDX-12-sort-helper, commit a1b2c3d.\n\nFailed checks (2 of 4):\n1. CI / build: failure.\n   Last lines of the log:\n   error TS2322: Type string is not assignable to type number\n2. CI / typecheck: failure.', failing: 2 };
  if (SHIP && m === 'pr.sendFailure') { if (new URLSearchParams(location.search).get('third') === '1' && p.confirmThird !== true) throw new Error('The agent has tried 3 times on this PR. Send again?'); return { messageId: 'x' }; }
  switch (m) {
    case 'project.list': return projects;
    case 'session.list': return sessions;
    case 'attention.list': return attention;
    case 'profile.list': return [{ id: 'a', label: 'Personal', provider: 'claude', kind: 'claude-subscription' }];
    case 'snooze.list': return [];
    case 'safety.get': return { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null };
    case 'session.results': return [];
    case 'labs.get': return S === 'newchat-off' ? { features: [{ id: 'phone.new-screens', state: 'off' }] } : { features: [] };
    case 'host.hello': return S === 'newchat'
      ? { hostVersion: '0.1.85', protocol: { current: 1, min: 1 }, features: ['quick.chat'], methods: ['session.quickStart'], events: [], deprecated: [] }
      : { hostVersion: '0.1.78', protocol: { current: 1, min: 1 }, features: [], methods: [], events: [], deprecated: [] };
    case 'host.version': return { version: S === 'newchat' ? '0.1.85' : '0.1.78', protocol: 1 };
    case 'session.messages': return { messages: messages(), pendingPermissions: S === 'approval' || S === 'serious' || S === 'resultfail' || S === 'answered' || SHIP === 'held' ? [perm] : [] };
    case 'session.result': return null;
    case 'account.usage': return S === 'usage'
      ? [{ accountId: 'a', windows: [{ id: 'five_hour', percent: 42, resetsAt: now + 3_600_000 }, { id: 'seven_day', percent: 61, resetsAt: now + 3 * 86_400_000 }], updatedAt: now }]
      : [];
    case 'phone.alerts.get': return { enabled: false, kinds: {}, subscribed: false };
    default: return {};
  }
}

type L = (x: unknown) => void;
const stateL = new Set<L>();
const onlineL = new Set<() => void>();
const conn = {
  state: S === 'offline' ? 'offline' : 'online',
  start() {
    const target = S === 'offline' ? 'offline' : 'online';
    conn.state = target;
    for (const l of stateL) l(target);
    if (target === 'online') for (const l of onlineL) l();
  },
  stop() { /* harness */ },
  retryNow() { /* harness */ },
  async resume() { return 'kept'; },
  call: (m: string, p: Record<string, unknown>) => (conn.state === 'online' ? call(m, p ?? {}) : Promise.reject(new Error('The Mac is not reachable.'))),
  on: () => () => undefined,
  onState: (l: L) => { stateL.add(l); return () => stateL.delete(l); },
  onOnline: (l: () => void) => { onlineL.add(l); return () => onlineL.delete(l); },
};

try {
  const online = S !== 'offline';
  usePhone.setState({ conn: online ? 'online' : 'offline', loadedAt: now, fromCache: false, lastOnlineAt: now });
  setHome({
    projects: projects as never,
    sessions: sessions as never,
    attention: attention as never,
    profiles: [{ id: 'a', label: 'Personal', provider: 'claude', kind: 'claude-subscription' }] as never,
  }, now);
  if (route.startsWith('/c/')) setChat('s2', messages() as never, (S === 'approval' || S === 'serious' || S === 'resultfail' || S === 'answered' || SHIP === 'held' ? [perm] : []) as never);
  if (S === 'resultfail') markAnswerUnsent('perm1', 'allow');
  if (S === 'answered') markAnsweredElsewhere('perm1');
  if (SHIP && prOf(SHIP)) putPr('s2', { pr: prOf(SHIP) as never, checks: checksOf(SHIP) as never, loaded: true });
  createRoot(document.getElementById('root')!).render(<StrictMode><App conn={conn as never} /></StrictMode>);
} catch (e) {
  document.body.textContent = e instanceof Error ? e.stack ?? e.message : String(e);
}
