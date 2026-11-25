#!/usr/bin/env node
// Chat process lifecycle test (IDX-157/158): live, hidden, scratch. Run after `pnpm build`:
//
//   node scripts/live/lifecycle-test.mjs [outDir] [--chats 20] [--idle-ms 20000] [--cap 6]
//   node scripts/live/lifecycle-test.mjs [outDir] --auto      (IDX-164: no env cap or idle time; a simulated machine drives the budget)
//
// A hidden scratch IDX Dev with the REAL chat drivers pointed at fake CLIs (scripts/live/fake-claude-sdk.mjs speaks the
// Agent SDK's stream-json, scripts/live/fake-gemini-acp.mjs speaks ACP as a parent + relaunched child pair). Each fake
// holds FAKE_CLI_MB of memory and has a grandchild, like the real CLIs. Never the user's data, Keychain, CLIs or screen.
//   1. launch: nothing but the model-list probe runs (it exits).
//   2. open N chats (Claude and Gemini), one prompt each: never more than the cap run at once.
//   3. idle: every chat CLI stops within idle + check interval + grace; nothing of theirs (grandchildren) is left.
//   4. resume: a stopped Claude chat and a stopped Gemini chat answer the next message in the same conversation
//      (claude --resume <same id>, ACP session/load <same id>) with their history intact.
//   5. Diagnostics: processes.list shows each live CLI with its chat and memory; Stop frees one.
//   6. kill -9 the host with chats live: after the supervisor's restart no process of the old host's groups remains.
//   7. quit: zero CLI processes (and zero spawn-helpers of this checkout) remain.
//   Automatic mode (--auto): the limit and the idle time come from the resource budget of a pretend 4 GB Mac written to a
//   sim file: the cap is the computed one (10), an explicit idle setting wins over Automatic, idle chats stay while memory
//   is plentiful, and flipping the sim to memory pressure sheds them (never a busy one).
//   --auto --mac8 (IDX-1445): a pretend 8 GB Mac with the SHIPPED budget config (only the idle timings are fast): the limit
//   is 3 at 3.5 GB available (it was a fixed 4), critical pressure drops it to 1 and sheds idle chats, two busy chats keep running.
// Numbers (processes and MB at launch, after N chats, after the idle period) go to outDir/lifecycle-results.json.
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hold, hostRpc, killLeftovers, launch, log, results, sleep, until, livePorts } from './lib.mjs';

const args = process.argv.slice(2);
const opt = (name, d) => { const i = args.indexOf(name); return i >= 0 ? Number(args[i + 1]) : d; };
const OUT = args[0] && !args[0].startsWith('--') ? args[0] : mkdtempSync(join(tmpdir(), 'idx-lifecycle-'));
mkdirSync(OUT, { recursive: true });
const MAC8 = args.includes('--mac8');
const AUTO = args.includes('--auto') || MAC8;
const CHATS = opt('--chats', MAC8 ? 8 : AUTO ? 14 : 20);
const IDLE_MS = opt('--idle-ms', 20_000);
const CAP = opt('--cap', MAC8 ? 3 : AUTO ? 10 : 6); // auto: what the budget below computes (4000 MB x 25% / 100 MB); mac8: (3.5 GB - 2 GB reserve) / 500 MB
const CHECK_MS = 2000;
const FAKE_MB = 60;
// The host's own bound for a startup probe (model list, catalog, usage): a probe still up after it is a leak, not a slow probe.
const PROBE_MS = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', `import * as c from ${JSON.stringify(join(ROOT, 'packages/protocol/dist/config.js'))}; console.log(JSON.stringify(c.MODELS?.probeTimeoutMs ?? null));`], { encoding: 'utf8' }).trim() || 'null') ?? 20_000;
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-lifecycle-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
const numbers = { chats: CHATS, idleMs: IDLE_MS, cap: CAP, fakeCliMb: FAKE_MB, auto: AUTO, mac8: MAC8 };
// Automatic mode: a pretend Mac (4000 MB, 3000 MB available, 100 MB per chat) and fast timings, re-read from this file at every refresh.
const SIM = join(DIR, 'budget-sim.json');
const PRESSURE_IDLE_S = 8;
// IDX-1446: the low-memory cooldown the host is given for this run (env override; the shipped one is 2 minutes).
const LOW_COOLDOWN_MS = 15_000;
const sim = (system) => writeFileSync(SIM, JSON.stringify(MAC8 ? {
  // IDX-1445: an 8 GB MacBook Air with 3.5 GB available and a real-sized chat (500 MB); the shipped budget config.
  system: { totalMb: 8192, availableMb: 3584, perChatMb: 500, cpuCount: 8, pressure: 'normal', ...system },
} : {
  system: { totalMb: 4000, availableMb: 3000, perChatMb: 100, cpuCount: 24, pressure: 'normal', ...system },
  config: { minFreeGb: 0.1, keepFreePct: 0.1, floorChats: 2, warnHonourBelowFreePct: 0.9, idleAutoMinMinutes: 0.2, idleAutoStepMinutes: 0, idleWarnMinutes: PRESSURE_IDLE_S / 60, idleCriticalMinutes: PRESSURE_IDLE_S / 60 },
}));
if (AUTO) sim({});

// ---------- fake CLIs (absolute node shebang: the scratch login shell has no nvm) ----------
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
const install = (name, src) => {
  const body = readFileSync(join(ROOT, 'scripts/live', src), 'utf8').replace(/^#!.*\n/, '');
  writeFileSync(join(BIN, name), `#!${process.execPath}\n${body}`);
  chmodSync(join(BIN, name), 0o755);
};
install('claude', 'fake-claude-sdk.mjs');
// IDX-1446: Claude terminal tabs run `claude` from the login shell's PATH: a fake TUI there, first (chats use IDX_CLAUDE_PATH above).
const TBIN = join(DIR, 'tbin');
mkdirSync(TBIN, { recursive: true });
// A node script named `claude` (as an npm install is): the host finds it in the tab's process tree as `node …/claude`.
writeFileSync(join(TBIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(TBIN, 'claude'), 0o755);
for (const rc of ['.zshenv', '.zprofile', '.zshrc']) writeFileSync(join(DIR, 'home', rc), `export PATH="${TBIN}:$PATH"\n`);
install('gemini', 'fake-gemini-acp.mjs');
const CLAUDE_LOG = join(DIR, 'fake-claude.jsonl');
const GEMINI_LOG = join(DIR, 'fake-gemini.jsonl');
writeFileSync(CLAUDE_LOG, '');
writeFileSync(GEMINI_LOG, '');
const readLog = (f) => readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const ENV = {
  IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), IDX_GEMINI_PATH: join(BIN, 'gemini'),
  GEMINI_API_KEY: 'fake-key-never-sent', FAKE_CLAUDE_LOG: CLAUDE_LOG, FAKE_GEMINI_LOG: GEMINI_LOG, FAKE_CLI_MB: String(FAKE_MB),
  IDX_CHAT_CHECK_INTERVAL_MS: String(CHECK_MS),
  ...(AUTO ? { IDX_CHAT_BUDGET_SIM_FILE: SIM } : { IDX_CHAT_IDLE_STOP_MS: String(IDLE_MS), IDX_CHAT_MAX_LIVE: String(CAP) }),
  // IDX-1446: a short low-memory cooldown, so each critical spell of --mac8 can show its own warning.
  ...(MAC8 ? { IDX_LOW_MEMORY_COOLDOWN_MS: String(LOW_COOLDOWN_MS) } : {}),
};

// ---------- process accounting: every group a fake CLI leads (claude pid; gemini parent pid) and all its members ----------
const ps = () => execFileSync('ps', ['-axo', 'pid=,ppid=,pgid=,rss=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  .split('\n').map((l) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter(Boolean)
  .map((m) => ({ pid: +m[1], ppid: +m[2], pgid: +m[3], rssKb: +m[4], command: m[5] }));
/** Fake CLI processes and everything in their groups (grandchildren whose leader already exited too). */
function cliProcesses() {
  const rows = ps();
  const leaders = new Set(rows.filter((r) => r.command.includes(`${BIN}/`)).map((r) => r.pgid));
  for (const e of readLog(CLAUDE_LOG)) if (e.event === 'start') leaders.add(e.pid);
  for (const e of readLog(GEMINI_LOG)) if (e.event === 'parent') leaders.add(e.pid);
  return rows.filter((r) => leaders.has(r.pgid) || r.command.includes(`${BIN}/`));
}
const groupsOf = (rows) => new Set(rows.map((r) => r.pgid));
async function sample(label, run) {
  const rows = cliProcesses();
  const hostPid = run ? await run.main.eval('__idxWindows.hostPid()').catch(() => null) : null;
  const hostRow = hostPid ? ps().find((r) => r.pid === hostPid) : undefined;
  const s = {
    cliProcesses: rows.length, cliGroups: groupsOf(rows).size, cliMb: Math.round(rows.reduce((a, r) => a + r.rssKb, 0) / 1024),
    hostMb: hostRow ? Math.round(hostRow.rssKb / 1024) : null,
  };
  numbers[label] = s;
  log(label, JSON.stringify(s));
  return s;
}
const liveChatGroups = () => {
  // A chat group = a fake claude (stream-json) or a fake gemini parent; probes are short and excluded by their args.
  const rows = cliProcesses();
  return rows.filter((r) => r.pid === r.pgid && r.command.includes(`${BIN}/`) && !r.command.includes('--version') && !r.command.includes('auth status'));
};

let run;
let host;
/** Host RPC with a deadline: a call that never answers fails the run instead of hanging it. */
const rpc = async (dir) => {
  const h = await hostRpc(dir);
  return { close: h.close, on: h.on, call: (m, p, ms = 30_000) => Promise.race([h.call(m, p), new Promise((_, j) => setTimeout(() => j(new Error(`${m}: no answer in ${ms} ms`)), ms))]) };
};
try {
  // ================= 1. launch =================
  run = await launch(DIR, PORTS, ENV);
  host = await rpc(DIR);
  const allEvents = new Map();
  const offAll = host.on('memory.low', (p) => { allEvents.set('memory.low', [...(allEvents.get('memory.low') ?? []), { at: Date.now(), ...p }]); });
  void offAll;
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20_000);
  log('host pid', await run.main.eval('__idxWindows.hostPid()').catch((e) => String(e)));
  // Startup probes (`--version`, `auth status`, the promptless model-list and usage reads, the Gemini catalog probe) run under
  // the data root and exit; a chat CLI runs in a project and stays. Judged by that state for as long as the host itself allows
  // a probe, never by a fixed wait (a loaded Mac starts the probes late): a leader whose folder is not under the data root is
  // a chat, and the check holds only once every probe has gone and stayed gone for a check interval.
  const DATA = join(DIR, 'data');
  const probeByArgs = (cmd) => cmd.includes('--version') || cmd.includes('auth status') || cmd.includes('--no-session-persistence');
  const loggedCwds = () => {
    const m = new Map();
    for (const e of readLog(CLAUDE_LOG)) if (e.event === 'start') m.set(e.pid, e.cwd);
    for (const e of readLog(GEMINI_LOG)) if (e.event === 'parent') m.set(e.pid, e.cwd);
    return m;
  };
  const chatsAtLaunch = new Map();
  let probesLeft = [];
  let quietSince = null;
  for (const t = Date.now(); Date.now() - t < PROBE_MS + CHECK_MS * 2 && chatsAtLaunch.size === 0; await sleep(250)) {
    const cwds = loggedCwds();
    probesLeft = cliProcesses().filter((r) => r.command.includes(`${BIN}/`));
    for (const r of probesLeft) {
      const cwd = cwds.get(r.pid);
      if (r.pid === r.pgid && !probeByArgs(r.command) && typeof cwd === 'string' && !cwd.startsWith(`${DATA}/`)) chatsAtLaunch.set(r.pid, { cwd, command: r.command.slice(0, 160) });
    }
    if (probesLeft.length === 0) { quietSince ??= Date.now(); if (Date.now() - quietSince >= CHECK_MS) break; } else quietSince = null;
  }
  const atLaunch = await sample('atLaunch', run);
  check('launch: no chat CLI runs at launch (only a probe may, and it exits)', chatsAtLaunch.size === 0 && probesLeft.length === 0,
    { ...atLaunch, chats: [...chatsAtLaunch.values()], probesLeft: probesLeft.map((r) => r.command.slice(0, 160)) });

  // ================= 2. open N chats =================
  const proj = join(DIR, 'projects', 'alpha');
  mkdirSync(proj, { recursive: true });
  const project = await host.call('project.create', { path: proj });
  const chats = [];
  let peakLive = 0;
  const watch = setInterval(() => { peakLive = Math.max(peakLive, liveChatGroups().length); }, 200);
  const t0 = Date.now();
  for (let i = 0; i < CHATS; i++) {
    const gemini = i % 4 === 3;
    const s = await host.call('session.create', { projectId: project.id, kind: gemini ? 'gemini' : 'claude', ...(gemini ? { profileId: 'gemini' } : {}) });
    await host.call('session.send', { id: s.id, input: { text: `hello ${i}` } });
    await until(`reply in chat ${i}`, async () => {
      const m = await host.call('session.messages', { id: s.id });
      return m.messages.some((x) => x.role === 'assistant');
    }, 30_000);
    chats.push({ id: s.id, kind: gemini ? 'gemini' : 'claude' });
    peakLive = Math.max(peakLive, liveChatGroups().length);
  }
  numbers.openChatsMs = Date.now() - t0;
  const lastUse = Date.now(); // the last reply: the newest chat's idle clock starts here
  await hold('under the cap', async () => liveChatGroups().length <= CAP, 1500);
  clearInterval(watch);
  const after = await sample('afterChats', run);
  numbers.peakLiveChatGroups = peakLive;
  check(`cap: never more than ${CAP} chat CLIs at once while opening ${CHATS} chats`, peakLive <= CAP, { peakLive });
  check(`cap: ${CAP} or fewer chat CLIs after ${CHATS} chats`, liveChatGroups().length <= CAP, after);

  // ================= 5. Diagnostics: Running now (before the idle period empties it) =================
  const running = await host.call('processes.list', {});
  const chatRows = running.processes.filter((p) => p.sessionId);
  numbers.runningNow = { rows: chatRows.length, totalMb: Math.round(running.totalRssBytes / 1048576), idleStopMinutes: running.idleStopMinutes, maxLive: running.maxLive };
  check('Diagnostics: Running now lists each live chat CLI with its chat and memory', chatRows.length === liveChatGroups().length && chatRows.every((p) => p.title && p.rssBytes > FAKE_MB * 1048576 * 0.5 && p.processCount >= 2), running.processes.map((p) => ({ k: p.kind, t: p.title, mb: Math.round(p.rssBytes / 1048576), n: p.processCount })));
  const victim = chatRows[0];
  const stop = await host.call('processes.stop', { sessionId: victim.sessionId });
  await until('stopped group gone', async () => stop.stopped && !ps().some((r) => r.pgid === victim.pid) ? true : null, 8000);
  check('Diagnostics: Stop frees that chat\'s CLI (its whole group)', stop.stopped && !ps().some((r) => r.pgid === victim.pid), { stop, pid: victim.pid });

  // ================= 3. idle stop =================
  if (MAC8) {
    // IDX-1445: an 8 GB Mac. The shipped config, so the numbers are what an 8 GB owner gets.
    const view = async () => host.call('processes.list', {});
    const before = await view();
    numbers.mac8Normal = { maxLive: before.maxLive, budget: before.budget, idle: before.idleStopMinutes };
    check('mac8: Automatic limit on an 8 GB Mac with 3.5 GB available is 3 (was a fixed 4)', before.maxLive === 3 && before.budget.automatic && before.budget.totalBytes === 8192 * 1048576, numbers.mac8Normal);
    // Two chats start a turn that never ends (working), one more is idle.
    // Not the first Claude chat: section 4 resumes that one and counts its messages.
    const claudes = chats.filter((c) => c.kind === 'claude');
    if (claudes.length < 4) throw new Error(`--mac8 needs at least 4 Claude chats (got ${claudes.length}); use --chats 6 or more`);
    const busy = claudes.slice(1, 3);
    for (const c of busy) await host.call('session.send', { id: c.id, input: { text: '!hold busy' } });
    await until('two busy chats working', async () => {
      const l = await host.call('session.list', { projectId: project.id });
      return busy.every((b) => l.find((s) => s.id === b.id)?.status === 'working') ? true : null;
    }, 30_000);
    const idleOne = claudes[3];
    await host.call('session.send', { id: idleOne.id, input: { text: 'one more idle chat' } });
    await until('idle chat replied', async () => (await host.call('session.messages', { id: idleOne.id })).messages.filter((m) => m.role === 'assistant').length >= 2 ? true : null, 30_000);
    numbers.mac8BeforeCritical = { live: liveChatGroups().length };
    sim({ pressure: 'critical', availableMb: 1024 });
    const crit = await until('critical limit is 1', async () => ((await view()).maxLive === 1 ? view() : null), 20_000).catch(async () => view());
    numbers.mac8Critical = { maxLive: crit.maxLive, pressure: crit.budget.pressure, idle: crit.idleStopMinutes };
    check('mac8: critical pressure drops the limit to 1 (was 4)', crit.maxLive === 1 && crit.budget.pressure === 'critical', numbers.mac8Critical);
    const shed = await until('idle chats shed, busy ones left', () => (liveChatGroups().length === 2 ? 2 : null), 20_000).catch(() => liveChatGroups().length);
    numbers.mac8AfterShed = { live: liveChatGroups().length };
    check('mac8: at critical every idle chat CLI stops (over the limit of 1)', shed === 2, numbers.mac8AfterShed);
    const l = await host.call('session.list', { projectId: project.id });
    const stillWorking = busy.every((b) => l.find((s) => s.id === b.id)?.status === 'working');
    const heldLive = await hold('busy chats keep running', () => liveChatGroups().length === 2, CHECK_MS * 3);
    check('mac8: the two busy chats are never stopped, even over the limit', stillWorking && heldLive, { live: liveChatGroups().length, statuses: busy.map((b) => l.find((s) => s.id === b.id)?.status) });
    for (const b of busy) await host.call('processes.stop', { sessionId: b.id }).catch(() => undefined);
    sim({});
    const recovered = await until('limit recovers to 3', async () => ((await view()).maxLive === 3 ? view() : null), 20_000).catch(async () => view());
    check('mac8: when pressure ends the limit comes back to 3', recovered.maxLive === 3 && recovered.budget.pressure === 'normal', { maxLive: recovered.maxLive, pressure: recovered.budget.pressure });
    // IDX-1446: Claude terminal tabs take places of the same limit. Three chats live, then two Claude terminals: one chat slot is left.
    for (const c of claudes.slice(3, 6)) await host.call('session.send', { id: c.id, input: { text: 'back for the terminal check' } });
    await until('three chat CLIs live', () => (liveChatGroups().length === 3 ? true : null), 30_000).catch(() => null);
    numbers.mac8BeforeTerminals = { live: liveChatGroups().length };
    check('mac8: three chat CLIs live before the terminals open (the limit is 3)', liveChatGroups().length === 3, numbers.mac8BeforeTerminals);
    const lows = [];
    const offLow = host.on('memory.low', (p) => lows.push(p));
    let seen = 0;
    const offSeen = host.on('session.event', () => { seen++; });
    const tabs = [];
    for (let i = 0; i < 2; i++) tabs.push((await host.call('terminal.open', { projectId: project.id, cwd: proj, cols: 100, rows: 30, launch: { type: 'claude' } })).terminalId);
    const shared = await until('terminals take their places', async () => { const v = await view(); return v.maxLive === 1 && v.budget.agentTerminals === 2 ? v : null; }, 20_000).catch(async () => view());
    numbers.mac8Terminals = { maxLive: shared.maxLive, agentTerminals: shared.budget.agentTerminals };
    check('mac8: two Claude terminals take 2 of the 3 places: 1 chat place left (was: terminals outside the limit)', shared.maxLive === 1 && shared.budget.agentTerminals === 2, numbers.mac8Terminals);
    const made = await until('idle chat CLIs stop for the terminals', () => (liveChatGroups().length <= 1 ? liveChatGroups().length : null), 20_000).catch(() => liveChatGroups().length);
    numbers.mac8AfterTerminals = { live: liveChatGroups().length };
    check('mac8: opening the terminals stops idle chat CLIs down to the 1 place left; the terminals keep running', made <= 1 && (await host.call('processes.list', {})).terminals.count >= 2, numbers.mac8AfterTerminals);
    check('mac8: no low-memory warning while pressure is normal', lows.length === 0, { lows });
    // Critical: the agents running fill the limit, so one more Claude terminal warns first (once) and still opens.
    sim({ pressure: 'critical', availableMb: 1024 });
    await until('critical again', async () => ((await view()).budget.pressure === 'critical' ? true : null), 20_000).catch(() => null);
    await sleep(LOW_COOLDOWN_MS); // any warning from section 1's critical spell has cooled down
    const tCrit2 = Date.now();
    tabs.push((await host.call('terminal.open', { projectId: project.id, cwd: proj, cols: 100, rows: 30, launch: { type: 'claude' } })).terminalId);
    await until('low-memory warning', () => (lows.length > 0 ? true : null), 10_000).catch(() => null);
    const atWarn = await view();
    numbers.mac8LowMemory = { allRun: allEvents.get('memory.low') ?? [], warnings: lows, sessionEventsSeen: seen, maxLive: atWarn.maxLive, pressure: atWarn.budget.pressure, agentTerminals: atWarn.budget.agentTerminals, chatCLIs: liveChatGroups().length };
    // The cooldown is LOW_COOLDOWN_MS for this run: each critical spell gets its own warning. (Also: apps/host/test/idx-1446-agent-terminals.e2e.test.ts.)
    const atTab = (allEvents.get('memory.low') ?? []).filter((e) => e.at >= tCrit2);
    check('mac8: at critical with the limit full, opening one more Claude terminal sends one low-memory warning naming the agents running, and it still opens', atTab.length === 1 && atTab[0].agents >= 2 && (await host.call('processes.list', {})).terminals.count >= 3, numbers.mac8LowMemory);
    const c0 = claudes[4];
    await host.call('session.send', { id: c0.id, input: { text: 'one more chat at critical' } });
    await until('reply at critical', async () => ((await host.call('session.messages', { id: c0.id })).messages.filter((m) => m.role === 'assistant').length >= 3 ? true : null), 30_000).catch(() => null);
    const later = (allEvents.get('memory.low') ?? []).filter((e) => e.at >= tCrit2);
    check('mac8: a chat started inside the cooldown does not warn again, and it still answers', later.length === 1 && (await host.call('session.messages', { id: c0.id })).messages.filter((m) => m.role === 'assistant').length >= 3, { warnings: later });
    offLow();
    offSeen();
    for (const t of tabs) await host.call('terminal.close', { terminalId: t }).catch(() => undefined);
    sim({});
  } else if (AUTO) {
    // Automatic: the budget decides. Plentiful memory keeps idle chats; an explicit Settings choice wins; pressure sheds.
    const view = async () => host.call('processes.list', {});
    const before = await view();
    check('auto: Diagnostics reports the computed limit (10 = 25% of 4000 MB / 100 MB) and Automatic idle stop', before.maxLive === CAP && before.budget.automatic && before.budget.pressure === 'normal' && before.idleStopMinutes >= 0.2, { maxLive: before.maxLive, budget: before.budget, idle: before.idleStopMinutes });
    await host.call('settings.set', { chatIdleStopMinutes: 30 });
    const manual = await view();
    check('auto: an explicit idle choice (30 min) wins over Automatic', manual.idleStopMinutes === 30 && !manual.budget.automatic, { idle: manual.idleStopMinutes, automatic: manual.budget.automatic });
    await host.call('settings.set', { chatIdleStopMinutes: -1 });
    check('auto: choosing Automatic again hands the idle time back to the budget', (await view()).budget.automatic, {});
    const liveNow = liveChatGroups().length;
    // longer than a minimum idle time would allow if memory were tight
    check('auto: while memory is plentiful, idle chats stay alive', await hold('idle chats stay', () => liveChatGroups().length === liveNow && liveNow > 0, IDLE_MS / 2 + CHECK_MS * 2), { liveNow, after: liveChatGroups().length });
    sim({ pressure: 'warn' }); // the host re-reads the file at each refresh
    const shed = await until('pressure warn sheds chats down to the halved limit', () => (liveChatGroups().length <= CAP / 2 ? liveChatGroups().length : null), 15_000).catch(() => liveChatGroups().length);
    numbers.afterPressureWarn = { live: liveChatGroups().length };
    check(`auto: memory pressure (warn) sheds idle chats down to ${CAP / 2} at once`, typeof shed === 'number' && shed <= CAP / 2, { live: liveChatGroups().length });
    const pressured = await view();
    check('auto: Diagnostics shows the pressure and the shorter idle time', pressured.budget.pressure === 'warn' && pressured.maxLive === CAP / 2 && pressured.idleStopMinutes < 0.2, { maxLive: pressured.maxLive, idle: pressured.idleStopMinutes, pressure: pressured.budget.pressure });
    let emptyAt = null;
    const t = Date.now();
    for (; Date.now() - t < (PRESSURE_IDLE_S + CHECK_MS * 3 + 10_000); await sleep(500)) {
      if (liveChatGroups().length === 0 && cliProcesses().length === 0) { emptyAt = Date.now(); break; }
    }
    numbers.pressureIdleStopMs = emptyAt ? emptyAt - t : null;
    await sample('afterIdle', run);
    check('auto: under pressure every idle chat (and its grandchildren) stops within the short idle time', emptyAt !== null, { liveLeft: liveChatGroups().length });
    sim({}); // memory recovers
    await until('limit recovers', async () => (await view()).maxLive === CAP, 10_000).then(async () => check('auto: when pressure ends the limit comes back', (await view()).maxLive === CAP, await view()), (e) => check('auto: when pressure ends the limit comes back', false, String(e)));
    const statuses0 = (await host.call('session.list', { projectId: project.id })).map((s) => s.status);
    check('auto: a shed chat still reads as it did (done/idle, never error)', statuses0.every((s) => s === 'done' || s === 'idle'), [...new Set(statuses0)]);
  } else {
  let emptyAt = null;
  for (;;) {
    const n = liveChatGroups().length;
    if (n === 0 && cliProcesses().length === 0) { emptyAt = Date.now(); break; }
    if (Date.now() - lastUse > IDLE_MS + CHECK_MS * 3 + 10_000) break;
    if (Date.now() - lastUse < IDLE_MS - 2000 && n === 0) { check('idle: no chat stops before the idle time', false, { atMs: Date.now() - lastUse }); break; }
    await sleep(500);
  }
  numbers.idleStopAfterMs = emptyAt ? emptyAt - lastUse : null;
  const afterIdle = await sample('afterIdle', run);
  check(`idle: every chat CLI (and its grandchildren) stops ${IDLE_MS / 1000}s after last use (within a check interval + grace)`, emptyAt !== null && emptyAt - lastUse >= IDLE_MS - CHECK_MS && emptyAt - lastUse <= IDLE_MS + CHECK_MS * 2 + 4000, { ...afterIdle, stoppedAfterMs: numbers.idleStopAfterMs });
  const statuses = (await host.call('session.list', { projectId: project.id })).map((s) => s.status);
  check('idle: a stopped chat still reads as it did (done/idle, never error)', statuses.every((s) => s === 'done' || s === 'idle'), [...new Set(statuses)]);
  }

  // ================= 4. resume after stop =================
  for (const kind of ['claude', 'gemini']) {
    const c = chats.find((x) => x.kind === kind);
    const before = await host.call('session.list', { projectId: project.id }).then((l) => l.find((s) => s.id === c.id));
    const msgsBefore = (await host.call('session.messages', { id: c.id })).messages.length;
    const since = Date.now();
    await host.call('session.send', { id: c.id, input: { text: `back again ${kind}` } });
    const replied = await until(`resumed reply (${kind})`, async () => (await host.call('session.messages', { id: c.id })).messages.filter((m) => m.role === 'assistant').length >= 2, 30_000).then(() => true, () => false);
    const afterS = await host.call('session.list', { projectId: project.id }).then((l) => l.find((s) => s.id === c.id));
    // Ticket 770: a reply starts a promptless usage read (`--no-session-persistence`). That is not a second conversation.
    const starts = readLog(kind === 'claude' ? CLAUDE_LOG : GEMINI_LOG).filter((e) => e.event === 'start' && e.t >= since && !(e.args ?? []).some((a) => a === '--no-session-persistence'));
    const ok = starts.length === 1 && starts[0].mode === (kind === 'claude' ? 'resume' : 'load')
      && afterS.providerSessionId === before.providerSessionId
      && (kind === 'claude' ? starts[0].sessionId === before.providerSessionId : before.providerSessionId.endsWith(starts[0].sessionId));
    const msgs = (await host.call('session.messages', { id: c.id })).messages;
    const count = (role) => msgs.filter((m) => m.role === role).length;
    check(`resume (${kind}): the next message resumes the same conversation, history intact`, replied && ok && count('user') === 2 && count('assistant') === 2,
      { starts, provider: before.providerSessionId, msgsBefore, msgsAfter: msgs.length, roles: msgs.map((m) => m.role), status: afterS.status, lastError: afterS.lastError });
  }

  // ================= 6. kill -9 the host with chats live =================
  for (const c of chats.slice(0, 3)) await host.call('session.send', { id: c.id, input: { text: 'keep me alive' } });
  await until('chats working before the kill', async () => {
    const list = await host.call('session.list', {});
    const ids = new Set(chats.slice(0, 3).map((c) => c.id));
    return list.some((s) => ids.has(s.id) && s.status === 'working') ? true : null;
  }, 8000).catch(() => {});
  const doomed = groupsOf(cliProcesses());
  const hostPid = await run.main.eval('__idxWindows.hostPid()');
  numbers.beforeHostKill = { groups: doomed.size, processes: cliProcesses().length };
  host.close();
  process.kill(hostPid, 'SIGKILL');
  const newPid = await until('host restarted by the supervisor', async () => {
    const p = await run.main.eval('__idxWindows.hostPid()').catch(() => null);
    return p && p !== hostPid ? p : null;
  }, 45_000);
  // The killed host's lockfile may still name its old port until the new one writes its own: retry the connect.
  host = await until('new host answers', async () => {
    const lock = JSON.parse(readFileSync(join(DIR, 'data', 'host.json'), 'utf8'));
    if (lock.pid !== newPid) return null;
    const h = await rpc(DIR);
    await h.call('host.ping', {}, 5000);
    return h;
  }, 30_000);
  const leftover = await until('old groups gone', () => { const l = ps().filter((r) => doomed.has(r.pgid)); return l.length === 0 ? [] : null; }, 20_000).catch(() => ps().filter((r) => doomed.has(r.pgid)));
  numbers.afterHostKill = { oldHost: hostPid, newHost: newPid, leftover: leftover.length };
  check('kill -9 host: after the next start no process of the old host\'s chat groups remains', leftover.length === 0, leftover.map((r) => r.command.slice(0, 120)));

  // ================= 7. quit =================
  for (const c of chats.slice(3, 5)) await host.call('session.send', { id: c.id, input: { text: 'one more before quit' } });
  await until('chats working before quit', async () => {
    const list = await host.call('session.list', {});
    const ids = new Set(chats.slice(3, 5).map((c) => c.id));
    return list.some((s) => ids.has(s.id) && s.status === 'working') ? true : null;
  }, 8000).catch(() => {});
  numbers.beforeQuit = { processes: cliProcesses().length };
  host.close();
  await run.close();
  run = null;
  await sleep(500);
  const afterQuit = cliProcesses();
  const helpers = ps().filter((r) => r.command.includes('spawn-helper') && r.command.includes(ROOT));
  numbers.afterQuit = { cliProcesses: afterQuit.length, spawnHelpers: helpers.length };
  check('quit: zero CLI processes (and no spawn-helper of this checkout) remain', afterQuit.length === 0 && helpers.length === 0, { cli: afterQuit.map((r) => r.command.slice(0, 120)), helpers: helpers.length });
} catch (err) {
  check('run completed', false, String(err?.stack ?? err));
} finally {
  try { host?.close(); } catch { /* gone */ }
  try { await run?.close(); } catch { /* gone */ }
  // Electron's helpers exit a moment after the main process; give them that moment before calling anything a leak.
  for (let i = 0; i < 20 && ps().some((r) => r.command.includes(DIR)); i++) await sleep(250);
  const left = killLeftovers(DIR);
  if (left.length > 0) check('teardown: nothing of this run outlives it', false, left.map((r) => r.command.slice(0, 120)));
  writeFileSync(join(OUT, 'lifecycle-results.json'), JSON.stringify({ numbers, checks: list }, null, 2));
  if (args.includes('--keep')) log(`scratch kept: ${DIR}`); else rmSync(DIR, { recursive: true, force: true });
}
const failed = list.filter((c) => !c.ok);
log(`numbers: ${JSON.stringify(numbers)}`);
log(`${list.length - failed.length}/${list.length} checks passed; results in ${OUT}`);
process.exit(failed.length === 0 ? 0 : 1);
