/**
 * Isolated host proof: a fake agent prints each real limit sentence, and the host
 * continues the work. No real agent is started. The host token is never printed.
 *
 * Run: node apps/host/test/limit-sim-proof.mjs
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const WT = process.env.IDX_PROOF_WORKTREE || process.cwd();
const HOST = join(WT, 'apps/host');
const data = mkdtempSync(join(tmpdir(), 'idx-limit-proof-'));
// IDX-1334: the proof gives the host its token (--token), so nothing is written outside the scratch folder and host.json holds none.
const TOKEN = randomBytes(32).toString('hex');
const folder = mkdtempSync(join(tmpdir(), 'idx-limit-proj-'));
const stub = join(data, 'stub-agent');
writeFileSync(stub, '#!/bin/sh\necho 0.0.0\n');
chmodSync(stub, 0o755);

const started = Date.now();
const steps = [];
function note(name, extra = {}) {
  const row = { ...extra, name, at: new Date().toISOString(), ms: Date.now() - started };
  const text = JSON.stringify(row);
  if (/token=|"token"/i.test(text)) throw new Error('refusing to record a host token');
  steps.push(row);
  process.stdout.write(`${text}\n`);
}

function scrub(text) {
  return text.replace(/token=[^&\s"]+/g, 'token=(redacted)');
}

function startHost() {
  const child = spawn('pnpm', [
    '--dir', HOST, 'exec', 'tsx', '--conditions=@idx/source', 'src/main.ts',
    '--headless', '--data', data, '--bind', '127.0.0.1', '--port', '0', '--secrets', 'keyfile', '--token', TOKEN,
  ], {
    cwd: HOST,
    env: {
      ...process.env,
      IDX_DATA_DIR: data,
      IDX_FAKE_DRIVER: '1',
      IDX_INSECURE_SECRETS: '1',
      IDX_BUILD_FLAVOR: 'dev',
      IDX_AUTONOMOUS_DEFAULT: '0',
      IDX_LIMIT_SIM: '1',
      IDX_CLAUDE_PATH: stub,
      IDX_GEMINI_PATH: stub,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  let out = '';
  let err = '';
  child.stdout.on('data', (b) => { out += b.toString(); });
  child.stderr.on('data', (b) => { err += b.toString(); });
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`host did not become ready\n${scrub(err).slice(-800)}`)), 90_000);
    const look = () => {
      const line = out.split('\n').find((l) => l.includes('"type":"ready"') || l.includes('"type": "ready"'));
      if (!line) return;
      clearTimeout(timer);
      resolve(JSON.parse(line));
    };
    child.stdout.on('data', look);
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`host exited ${code} before ready\n${scrub(err).slice(-800)}`)); });
  });
  return { child, ready, stderr: () => scrub(err) };
}

function readLock() {
  const lock = JSON.parse(readFileSync(join(data, 'host.json'), 'utf8'));
  if (typeof lock.port !== 'number') throw new Error('host lock is missing its port');
  return { ...lock, token: TOKEN };
}

function connect(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/?token=${encodeURIComponent(token)}`);
  let seq = 0;
  const waiters = new Map();
  ws.addEventListener('message', (ev) => {
    const decode = typeof ev.data === 'string' ? Promise.resolve(ev.data)
      : typeof ev.data?.text === 'function' ? ev.data.text()
        : Promise.resolve(Buffer.from(ev.data).toString('utf8'));
    void decode.then((raw) => {
    const msg = JSON.parse(raw);
    if (msg.id == null || !waiters.has(msg.id)) return;
    const w = waiters.get(msg.id);
    waiters.delete(msg.id);
    if (msg.error) w.reject(new Error(String(msg.error.message ?? 'rpc failed')));
    else w.resolve(msg.result);
    }).catch(() => undefined);
  });
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('socket timed out')), 20_000);
    ws.addEventListener('open', () => { clearTimeout(timer); resolve(); });
    ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('socket failed')); });
  });
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => { waiters.delete(id); reject(new Error(`${method} timed out`)); }, 30_000);
    waiters.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
    ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
  });
  return { ready, call, close: () => ws.close() };
}

function alive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Signal the host pid and, when it leads a group, every child. pnpm exiting does not stop the host. */
function signalTree(pid, sig) {
  if (!pid) return;
  try { process.kill(-pid, sig); } catch { /* not a group leader */ }
  try { process.kill(pid, sig); } catch { /* already gone */ }
}

async function stopHost(child, hostPid) {
  const targets = [hostPid, child?.pid].filter((n) => typeof n === 'number');
  for (const pid of targets) signalTree(pid, 'SIGTERM');
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    const childGone = !child || child.exitCode !== null || child.signalCode !== null;
    if (childGone && !targets.some(alive)) return;
    await delay(100);
  }
  for (const pid of targets) signalTree(pid, 'SIGKILL');
  const hard = Date.now() + 3_000;
  while (Date.now() < hard && targets.some(alive)) await delay(100);
  if (targets.some(alive)) throw new Error(`host still alive: ${targets.filter(alive).join(',')}`);
}

function titlesOf(page) {
  const titles = [];
  const texts = [];
  let limits = 0;
  let resetsAt;
  let detail = '';
  for (const m of page.messages) {
    for (const p of m.parts ?? []) {
      if (p.type === 'notice') {
        titles.push(p.title);
        if (p.kind === 'limit' && p.limitStatus === 'rejected') {
          limits += 1;
          if (typeof p.resetsAt === 'number') resetsAt = p.resetsAt;
          if (typeof p.detail === 'string') detail = p.detail;
        }
      }
      if (p.type === 'text' && typeof p.text === 'string') texts.push(p.text);
    }
  }
  return { titles, text: texts.join('\n'), limits, resetsAt, detail };
}

function cardSentence(label, resetsAt) {
  const when = resetsAt === undefined ? undefined : new Date(resetsAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return when ? `Claude ${label} hit its limit · resets ${when}` : `Claude ${label} hit its limit`;
}

async function until(fn, ms, label) {
  const start = Date.now();
  let last;
  while (Date.now() - start < ms) {
    last = await fn();
    if (last) return last;
    await delay(250);
  }
  throw new Error(`timed out waiting for ${label}: ${JSON.stringify(last)?.slice(0, 400)}`);
}

let host;
let hostPid;
let rpc;
try {
  if (typeof WebSocket !== 'function') throw new Error('this Node has no WebSocket');
  note('boot');
  host = startHost();
  const ready = await host.ready;
  hostPid = ready.pid;
  const lock = readLock();
  note('ready', { port: ready.port, pid: ready.pid, lockPort: lock.port });
  if (ready.port !== lock.port) throw new Error('ready port and lock port differ');
  rpc = connect(lock.port, lock.token);
  await rpc.ready;
  const project = await rpc.call('project.create', { path: folder, name: 'limit-proof' });
  const projectId = project.id;
  note('project', { projectId });

  await rpc.call('settings.set', { limitContinueMode: 'ask', limitFallbackByProject: {} });
  const ask = await rpc.call('session.create', { projectId, kind: 'claude', title: 'Ask' });
  const sentAsk = Date.now();
  await rpc.call('session.send', { id: ask.id, input: { text: '!limit claude' } });
  const askView = await until(async () => {
    const v = titlesOf(await rpc.call('session.messages', { id: ask.id, limit: 80 }));
    return v.titles.includes('Waiting for you.') && v.limits >= 1 ? v : null;
  }, 20_000, 'ask card');
  const profiles = await rpc.call('profile.list', {});
  const personal = profiles.find((p) => p.id === 'personal');
  const sessions = await rpc.call('session.list', { projectId });
  const askSession = sessions.find((s) => s.id === ask.id);
  if (askView.text.includes('echo:')) throw new Error('ask mode sent a continue');
  if (askView.limits !== 1) throw new Error(`ask mode wrote ${askView.limits} limit notices`);
  if (askSession.profileId !== 'personal') throw new Error('ask mode switched account');
  const resumes = await rpc.call('limitResume.list', {});
  if (resumes.some((r) => r.sessionId === ask.id)) throw new Error('ask mode armed a wait');
  note('ask', {
    msAfterSend: Date.now() - sentAsk,
    profileId: askSession.profileId,
    status: askSession.status,
    limits: askView.limits,
    titles: askView.titles,
    card: cardSentence(personal?.label ?? 'Personal', askView.resetsAt),
    resetsAt: askView.resetsAt ?? null,
    detail: askView.detail.slice(0, 180),
  });

  const api = await rpc.call('account.create', { kind: 'claude-api-key', label: 'API', config: { apiKey: 'sk-ant-xxxxxxxxxxxx' } });
  const work = await rpc.call('account.create', { kind: 'claude-subscription', label: 'Work' });
  await rpc.call('settings.set', {
    limitContinueMode: 'auto',
    limitFallbackByProject: { [projectId]: [{ kind: 'account', profileId: api.id }, { kind: 'account', profileId: work.id }] },
  });
  const tool = await rpc.call('session.create', { projectId, kind: 'claude', title: 'Tool' });
  const sentTool = Date.now();
  await rpc.call('session.send', { id: tool.id, input: { text: '!limit claude tool' } });
  const toolView = await until(async () => {
    const v = titlesOf(await rpc.call('session.messages', { id: tool.id, limit: 80 }));
    return v.text.includes('echo: Continue') && v.titles.includes('Continued on Work.') ? v : null;
  }, 20_000, 'account switch');
  const toolSession = (await rpc.call('session.list', { projectId })).find((s) => s.id === tool.id);
  if (!toolView.titles.includes('Did not switch to API. It is pay per use.')) throw new Error('metered account was not skipped in words');
  if (!toolView.titles.includes('A tool was still running.')) throw new Error('open tool was not mentioned');
  if (!toolView.text.includes('echo: Continue\n\nA tool was still running.')) throw new Error('continue did not mention the open tool');
  if (toolSession.profileId !== work.id) throw new Error('did not continue on Work');
  if (toolView.limits !== 1) throw new Error(`tool path wrote ${toolView.limits} limit notices`);
  note('account-and-tool', {
    msAfterSend: Date.now() - sentTool,
    profileId: toolSession.profileId,
    status: toolSession.status,
    titles: toolView.titles,
  });

  const other = await rpc.call('session.create', { projectId, kind: 'claude', title: 'Other' });
  await rpc.call('session.send', { id: other.id, input: { text: '!limit claude' } });
  const otherView = await until(async () => {
    const v = titlesOf(await rpc.call('session.messages', { id: other.id, limit: 80 }));
    return v.titles.includes('Another chat is using Work.') && v.titles.includes('Waiting for you.') ? v : null;
  }, 20_000, 'second chat');
  const otherSession = (await rpc.call('session.list', { projectId })).find((s) => s.id === other.id);
  if (otherSession.profileId !== 'personal') throw new Error('second chat took the claimed account');
  if (otherView.text.includes('echo:')) throw new Error('second chat continued on its own');
  note('two-chats', { profileId: otherSession.profileId, titles: otherView.titles });

  await rpc.call('settings.set', {
    limitContinueMode: 'auto',
    limitFallbackByProject: { [projectId]: [{ kind: 'agent', agent: 'gemini' }] },
  });
  const hand = await rpc.call('session.create', { projectId, kind: 'claude', title: 'Hand' });
  await rpc.call('session.send', { id: hand.id, input: { text: 'Fix the header spacing' } });
  await until(async () => {
    const v = titlesOf(await rpc.call('session.messages', { id: hand.id, limit: 80 }));
    return v.text.includes('echo: Fix the header spacing') ? v : null;
  }, 15_000, 'first reply');
  const sentHand = Date.now();
  await rpc.call('session.send', { id: hand.id, input: { text: '!limit claude' } });
  const handView = await until(async () => {
    const v = titlesOf(await rpc.call('session.messages', { id: hand.id, limit: 80 }));
    return v.titles.includes('Handed to Gemini.') ? v : null;
  }, 20_000, 'handoff');
  const link = (await rpc.call('session.messages', { id: hand.id, limit: 80 })).messages
    .flatMap((m) => m.parts).find((p) => p.type === 'notice' && p.linkSessionId);
  const nextId = link?.linkSessionId;
  if (!nextId) throw new Error('handoff did not name the next chat');
  const next = (await rpc.call('session.list', { projectId })).find((s) => s.id === nextId);
  const nextView = await until(async () => {
    const v = titlesOf(await rpc.call('session.messages', { id: nextId, limit: 80 }));
    return v.text.includes('The previous chat hit its limit. Continue the same work.') ? v : null;
  }, 15_000, 'handoff body');
  if (next.kind !== 'gemini') throw new Error(`handoff kind ${next.kind}`);
  if (next.title !== 'Continued after a limit') throw new Error(`handoff title ${next.title}`);
  if (!nextView.text.includes('Fix the header spacing')) throw new Error('handoff dropped the work');
  if (nextView.text.includes("You've hit your")) throw new Error('handoff quoted the limit sentence');
  const handSession = (await rpc.call('session.list', { projectId })).find((s) => s.id === hand.id);
  if (handSession.profileId !== 'personal') throw new Error('handoff changed the original account');
  note('handoff', { msAfterSend: Date.now() - sentHand, nextKind: next.kind, titles: handView.titles });

  await rpc.call('settings.set', { limitContinueMode: 'auto', limitFallbackByProject: {} });
  const none = await rpc.call('session.create', { projectId, kind: 'claude', title: 'No time' });
  await rpc.call('session.send', { id: none.id, input: { text: '!limit claude notime' } });
  const noneView = await until(async () => {
    const v = titlesOf(await rpc.call('session.messages', { id: none.id, limit: 80 }));
    return v.titles.includes('It did not say when it resets, so this chat cannot wait on its own.') && v.titles.includes('Waiting for you.') ? v : null;
  }, 15_000, 'unknown reset');
  const noneRows = (await rpc.call('limitResume.list', {})).filter((r) => r.sessionId === none.id);
  if (noneRows.length !== 0) throw new Error('unknown reset armed a wait');
  if (noneView.text.includes('echo:')) throw new Error('unknown reset sent a continue');
  note('unknown-reset', { titles: noneView.titles, card: cardSentence(personal?.label ?? 'Personal', undefined) });

  const waitChat = await rpc.call('session.create', { projectId, kind: 'claude', title: 'Wait' });
  const sentWait = Date.now();
  await rpc.call('session.send', { id: waitChat.id, input: { text: '!limit claude' } });
  const waitView = await until(async () => {
    const v = titlesOf(await rpc.call('session.messages', { id: waitChat.id, limit: 80 }));
    return v.titles.some((t) => t.startsWith('Waiting until ')) ? v : null;
  }, 15_000, 'wait armed');
  const waiting = (await rpc.call('limitResume.list', {})).find((r) => r.sessionId === waitChat.id);
  if (!waiting || waiting.state !== 'waiting') throw new Error('wait row was not waiting');
  note('wait-armed', { msAfterSend: Date.now() - sentWait, state: waiting.state, resetAt: waiting.at, titles: waitView.titles });

  note('stop-for-restart');
  await rpc.close();
  rpc = undefined;
  const stoppedPid = hostPid;
  await stopHost(host.child, hostPid);
  host = undefined;
  hostPid = undefined;
  if (alive(stoppedPid)) throw new Error('host pid stayed alive after stop');
  await delay(300);
  note('stopped', { hostDead: true });

  host = startHost();
  const ready2 = await host.ready;
  hostPid = ready2.pid;
  const lock2 = readLock();
  note('restarted', { port: ready2.port, pid: ready2.pid });
  rpc = connect(lock2.port, lock2.token);
  await rpc.ready;
  const after = (await rpc.call('limitResume.list', {})).find((r) => r.sessionId === waitChat.id);
  if (!after || after.state !== 'waiting') throw new Error(`after restart state ${after?.state}`);
  if (after.at !== waiting.at) throw new Error('restart changed the reset time');
  note('still-waiting', { state: after.state, resetAt: after.at });

  const soon = await rpc.call('session.create', { projectId, kind: 'claude', title: 'Soon' });
  const sentSoon = Date.now();
  await rpc.call('session.send', { id: soon.id, input: { text: '!limit claude soon' } });
  const soonArmed = await until(async () => {
    const row = (await rpc.call('limitResume.list', {})).find((r) => r.sessionId === soon.id);
    return row?.state === 'waiting' ? row : null;
  }, 15_000, 'soon armed');
  note('soon-armed', { msAfterSend: Date.now() - sentSoon, resetAt: soonArmed.at, graceMs: 60_000, checkMs: 30_000, sentenceReset: 'in 2 seconds' });
  const soonDone = await until(async () => {
    const v = titlesOf(await rpc.call('session.messages', { id: soon.id, limit: 80 }));
    return v.text.includes('echo: Continue') ? v : null;
  }, 130_000, 'continue after grace');
  const soonRow = (await rpc.call('limitResume.list', {})).find((r) => r.sessionId === soon.id);
  const still = (await rpc.call('limitResume.list', {})).find((r) => r.sessionId === waitChat.id);
  note('soon-continued', {
    msAfterSend: Date.now() - sentSoon,
    state: soonRow?.state ?? 'gone',
    titles: soonDone.titles.filter((t) => t.startsWith('Waiting') || t.startsWith('Continued') || t.includes('pay per use')),
    weeklyStill: still?.state ?? 'gone',
  });
  if (Date.now() - sentSoon < 60_000) throw new Error('continue fired before the 60s grace');
  if (still?.state !== 'waiting') throw new Error('the later reset was sent early');

  note('pass', { data });
  writeFileSync(join(data, 'proof-steps.json'), JSON.stringify(steps, null, 2));
} catch (err) {
  note('fail', { message: err instanceof Error ? err.message : String(err) });
  try { writeFileSync(join(data, 'proof-steps.json'), JSON.stringify(steps, null, 2)); } catch { /* the data dir may be gone */ }
  if (host) note('stderr-tail', { text: host.stderr().slice(-600) });
  process.exitCode = 1;
} finally {
  try { rpc?.close(); } catch { /* already closed */ }
  if (host) await stopHost(host.child, hostPid);
  note('host-stopped');
}
