#!/usr/bin/env node
// Coordinator chain, end to end (IDX-1587): live, hidden scratch IDX Dev, REAL Claude driver on a FAKE CLI that plays the CEO, the Team Leads and the
// Workers by scripted tool calls (scripts/live/fake-claude-coordinator.mjs). No sign-in, no model call, no spend. CDP and host RPC only.
//
//   pnpm build && scripts/live/live-lock.sh coordinator pnpm live:coordinator [outDir]
//
// The fake CLI reads what the person (or another chat) sends and makes the tool calls a well-behaved coordinator would, through the app's own tool
// server, so this checks the APP's side: tools, guards, state words, counts, chips, cards and screens. Sections (each stands alone; every wait is
// capped at 20 s and a section failing to finish is a FAIL, never a hang):
//   1  seed: two projects and chats with no project in every state (done, working with a live job, waiting on a question, unread reply, Run without asking, old)
//   2  Team Lead of project A, opened from its pinned row (no chat yet): "what is being worked on?" lists exactly the project's active chats, with the right
//      state words, never itself or project B; the Work column, its header and the sidebar count agree
//   3  Team Lead hands out new work: a Worker chat, a work item linked to it, the chip in the answer, the crumb back, the task text arrived
//   4  Team Lead follows up on existing work: the owning chat is found and a note arrives (also in Run without asking), marked as from the coordinator;
//      refused when the same call is made in a turn the person did not start
//   5  a Worker asks a question: the coordinator chat shows it naming the Worker, the answer reaches the Worker, Needs you counts go up then down everywhere
//   6  a Worker finishes: exactly one "Ready for review" update, none for interim states
//   7  CEO from its pinned row: overview grouped by project, nothing silently cut, itself left out; work for project B goes through B's Team Lead and the
//      Worker starts in B, never in A; a project with no Team Lead gets one
//   8  guards: a Team Lead cannot send to, stop or rename a chat of another project; an ordinary chat still needs the person's tool switch; the
//      coordinator's CLI starts with no edit or shell tools
//   9  restart: the app killed mid-Worker turn and started again: the Worker is carried on, one row, not Done; nothing replays (6, after the relaunch)
//   10 screens at 2576x1449 dark: Team Lead chat, CEO chat, Work column and Home go to the out folder, with the layout audit on each
//   13 (ticket 1628) Settings > Labs > CEO and Team Lead Off: every surface and coordinator tool gone at once, no row deleted; On brings it all back
// A check named in EXPECTED_FAIL is a bug known on the current dev (its ticket is named): it prints XFAIL loudly and does not fail the run; when it
// passes the run fails with XPASS so the entry is removed. Exit 0 only when every other check passes.
import { DatabaseSync } from 'node:sqlite';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hold, hostRpc, killLeftovers, listLeftovers, quiet, settled, launch, log, openProject, rendererFor, results, sleep, until, livePorts } from './lib.mjs';
import { AUDIT, CATS } from './layout-audit.mjs';

/**
 * Known bugs on the current dev, by exact check name. Every entry names the ticket that fixes it. A listed check that fails is XFAIL (printed, run
 * still exits 0); one that passes is XPASS and fails the run so the list is cleaned up. Nothing else may fail.
 */
const EXPECTED_FAIL = new Map([
  // ['<exact check name>', 'IDX-n: what is broken on dev and which branch or ticket fixes it'],
]);

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-coordinator-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-coordinator-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check: record } = results();
const ONLY = (process.env.IDX_COORD_ONLY ?? '').split(',').filter(Boolean); // dev aid: `IDX_COORD_ONLY=2,3` runs only those sections (1 always runs)
const WAIT = 20_000;
// The words a person reads, as config-master.ts / config.ts spell them (that file imports config.js, which a plain node cannot load; a drift in
// any of them fails the first check of section 2 by name, and the self-check below fails the run when the source no longer has them).
const R = {
  master: { copy: { newReply: 'New reply', crumbNoItem: 'Team Lead', openCount: (n) => `${n} open`, panelHead: (open, needs) => (needs > 0 ? `${open} open \u00b7 ${needs} need you` : `${open} open`) } },
  copy: { state: { needs_you: 'Needs you', stuck: 'Stuck', working: 'Working', open: 'Open', done: 'Done' } },
};
{
  const src = readFileSync(join(ROOT, 'packages/protocol/src/config-master.ts'), 'utf8');
  for (const lit of ['`${n} open`', '`${open} open \\u00b7 ${needsYou} need you`', "needs_you: ATTENTION_STATE.states.needs_you.word"]) if (!src.includes(lit)) throw new Error(`config-master.ts no longer has ${lit}: update the words in coordinator-check.mjs`);
}
const xfail = [];
const check = (name, ok, detail) => {
  const why = EXPECTED_FAIL.get(name);
  if (why === undefined) { record(name, ok, detail); return; }
  if (!ok) { xfail.push(name); log(`XFAIL (known on dev: ${why})`, name, JSON.stringify(detail ?? null).slice(0, 300)); record(`${name} [expected failure]`, true, { xfail: why }); return; }
  record(`${name} [XPASS: remove it from EXPECTED_FAIL]`, false, { why });
};

// ---------- the fake CLI and the scratch app ----------
const BIN = join(DIR, 'bin');
const LOG = join(DIR, 'fake-claude.jsonl');
for (const d of [BIN, join(DIR, 'home')]) mkdirSync(d, { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-coordinator.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'claude'), 0o755);
writeFileSync(LOG, '');
const ENV = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: LOG, PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin`, IDX_LIVE_ALLOW_DIALOGS: 'working or waiting|are working' };

let run; let host; let M; let first;
const events = () => { try { return readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const sess = async (id) => (await host.call('session.list', { includeArchived: true })).find((s) => s.id === id);
const prov = async (id) => (await sess(id))?.providerSessionId;
const msgs = async (id) => host.call('session.messages', { id });
const plain = (s) => String(s).replace(/^(?:<system-reminder>[\s\S]*?<\/system-reminder>\s*)+/, '').trim();
const q = (sel) => M.eval(`document.querySelector(${JSON.stringify(sel)})?.innerText.replace(/\\s+/g, ' ').trim() ?? null`);
const qn = (sel) => M.eval(`document.querySelectorAll(${JSON.stringify(sel)}).length`);

const boot = async () => {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1700,height:1000})`);
};
/** The app dies without any cleanup (restart-check's crash): host first, so it never sees its CLIs die. */
const crash = async () => {
  const hostPid = await run.main.eval('__idxWindows.hostPid()');
  host.close();
  try { process.kill(hostPid, 'SIGKILL'); } catch { /* gone */ }
  run.app.kill('SIGKILL');
  await until('app killed', () => (run.app.exitCode !== null || run.app.signalCode !== null) ? true : null, 4000, 50);
  run.dropAfterCrash();
  killLeftovers(DIR);
  rmSync(join(DIR, 'data', 'host.json'), { force: true });
  run = null;
};

// ---------- the person's approval of a coordinator's tool call (a card in its chat), and the keyboard ----------
const approve = new Set();
let approvals = 0;
let approverBusy = false;
const approver = setInterval(async () => {
  if (approverBusy || !host) return;
  approverBusy = true;
  try {
    for (const id of [...approve]) {
      const m = await msgs(id).catch(() => null);
      for (const p of m?.pendingPermissions ?? []) {
        if (p.resolvedAs || !String(p.tool).startsWith('mcp__idx__')) continue;
        approvals++;
        await host.call('session.answerPermission', { id, permissionId: p.id, decision: 'allow' }).catch(() => undefined);
      }
    }
  } catch { /* the app is restarting */ } finally { approverBusy = false; }
}, 300);
approver.unref();

const BOX = '[data-testid=composer-slot] textarea[aria-label=Message]';
const typeAndSend = async (text, box = BOX) => {
  await until('message box', () => M.eval(`(() => { const t = document.querySelector(${JSON.stringify(box)}); if (!t || t.disabled) return false; t.focus(); return document.activeElement === t; })()`), WAIT);
  await M.send('Input.insertText', { text });
  await until('text in the box', () => M.eval(`document.querySelector(${JSON.stringify(box)})?.value.includes(${JSON.stringify(text)})`), 5000);
  await M.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', unmodifiedText: '\r', windowsVirtualKeyCode: 13 });
  await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
};

/** Sends `text` to a chat and waits until its CLI ends that turn. Returns what the CLI did in it. */
async function turnOf(chatId, text, { via = 'rpc', since } = {}) {
  const t0 = since ?? Date.now();
  if (via === 'rpc') await host.call('session.send', { id: chatId, input: { text } });
  const p = await until('provider id', () => prov(chatId), WAIT);
  const mine = (e) => e.sessionId === p && e.t >= t0;
  const key = text.slice(0, 40);
  await until(`the CLI ends the turn "${key}"`, () => {
    const ev = events().filter(mine);
    const at = ev.findIndex((e) => e.event === 'turn' && e.prompt.startsWith(key));
    return at >= 0 && ev.slice(at).some((e) => e.event === 'end') ? true : null;
  }, WAIT);
  const ev = events().filter(mine);
  const at = ev.findIndex((e) => e.event === 'turn' && e.prompt.startsWith(key));
  const mineTurn = ev.slice(at);
  const endAt = mineTurn.findIndex((e) => e.event === 'end');
  const steps = mineTurn.slice(0, endAt + 1);
  return { turn: steps[0], tools: steps.filter((e) => e.event === 'tool'), asked: steps.filter((e) => e.event === 'asked'), end: steps.at(-1), reply: steps.at(-1)?.reply ?? '' };
}
const leads = new Map(); // project id -> its Team Lead chat id
/** The Team Lead of a project: the one that exists, else made the way the first send makes it (`master.ensure`, Ask first). */
const leadOf = async (project) => {
  if (leads.has(project.id)) return leads.get(project.id);
  const r = await host.call('master.ensure', { projectId: project.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
  leads.set(project.id, r.sessionId); approve.add(r.sessionId);
  return r.sessionId;
};
/** A Worker started by a Team Lead's hand-out: its chat id (from the tool's own answer). */
const handOut = async (lead, task) => {
  const t = await turnOf(lead, `hand out: ${task}`);
  const d = dataOf(toolOf(t, 'idx_worker_start') ?? { text: '{}' });
  return { t, chatId: d?.chatId ?? d?.workers?.[0]?.chatId ?? null, start: toolOf(t, 'idx_worker_start') };
};
/** What Needs you reads on every surface: the host's count, the Work column header, the sidebar's Needs you rows, the CEO card on Home. */
const surfaces = async (project, lead) => {
  const host_ = (await counts(project.id)).needsYou;
  const global = (await host.call('session.list', {})).filter((x) => x.status === 'needs_you' && !x.archived).length;
  await M.eval(`window.__idxTest.actions.openChat(${JSON.stringify(project.id)}, ${JSON.stringify(lead)})`);
  await until('the Work column', () => M.eval(`!!document.querySelector('[data-master-work="${project.id}"] [data-work-head]')`), WAIT);
  const n = (txt) => Number(/(\d+) need you/.exec(txt ?? '')?.[1] ?? 0);
  const header = n(await q(`[data-master-work="${project.id}"] [data-work-head]`));
  const sidebar = Number(await M.eval(`document.querySelector('[data-sidebar-section=needs-you]')?.getAttribute('data-count') ?? 0`));
  await M.eval('window.__idxTest.actions.openHome()');
  await until('the Home card', () => M.eval(`!!document.querySelector('[data-home-master-card="${project.id}"]')`), WAIT);
  const home = n(await q(`[data-home-master-card="${project.id}"]`));
  return { host: host_, global, header, sidebar, home };
};
const toolOf = (t, name) => t.tools.find((e) => e.tool === name);
const noteArrived = async (chatId, text) => { const p = await prov(chatId); return !!(await until('the note arrived', () => events().find((e) => e.event === 'turn' && e.sessionId === p && plain(e.full).includes(text)), WAIT).catch(() => null)); };
const dataOf = (e) => { try { const j = JSON.parse(e.text); return j.data ?? j; } catch { return null; } };

// ---------- the world ----------
const W = {}; // ids by name
const mkChat = async (projectId, title, o = {}) => {
  const s = await host.call('session.create', { projectId, kind: 'claude', profileId: 'personal', permissionMode: o.mode ?? 'ask', title });
  if (o.say) {
    await host.call('session.send', { id: s.id, input: { text: o.say } });
    if (o.settle !== false) await until(`${title} settles`, async () => { const x = await sess(s.id); return x?.status !== 'working' ? true : null; }, WAIT);
  }
  return s;
};
const wl = (projectId) => host.call('work.list', { projectId, withChats: true, includeDone: false });
const counts = (projectId) => host.call('work.counts', { projectId, withChats: true });
const idOf = (row) => row.owner?.sessionId ?? row.chats?.[0]?.sessionId; // a host row
const toolId = (row) => row.owner?.chatId ?? row.chats?.[0]?.chatId; // a row as the tools hand it out

const SECTIONS = [];
const section = (n, name, fn) => SECTIONS.push({ n, name, fn });
const runSection = async ({ n, name, fn }) => {
  if (ONLY.length > 0 && n !== 1 && !ONLY.includes(String(n))) return;
  step(`section ${n}`);
  const t0 = Date.now();
  try { await fn(); } catch (e) { record(`${n} ${name}: the section ran to the end`, false, String(e?.stack ?? e).slice(0, 700)); }
  log(`section ${n} (${name}) took ${Math.round((Date.now() - t0) / 1000)} s`);
};
const step = (s) => log(`--- ${s}`);

// =====================================================================================================================
section(1, 'seed', async () => {
  const mkp = async (name) => { const path = join(DIR, 'projects', name); mkdirSync(path, { recursive: true }); const p = await host.call('project.create', { path }); await openProject(M, p.id); return p; };
  W.A = await mkp('alpha'); W.B = await mkp('beta');
  // Project A: done (read), working with a live background job, waiting on a question, a finished unread reply, Run without asking (read), old (read).
  const dismiss = (id) => host.call('attention.dismiss', { sessionId: id }).catch(() => undefined);
  W.aBypass = await mkChat(W.A.id, 'Bypasskw nightly run', { mode: 'bypass', say: 'Bypasskw nightly run' }); await dismiss(W.aBypass.id); // first: a new chat in a project starts in the mode last used
  W.aDone = await mkChat(W.A.id, 'Donekw release notes', { say: 'Donekw finished work' }); await dismiss(W.aDone.id);
  W.aTitle = await mkChat(W.A.id, 'Titlekw named only in the title', { say: 'finished work' }); await dismiss(W.aTitle.id);
  W.aWork = await mkChat(W.A.id, 'Cachekw warm the cache', { say: '!bg:900000 warm the cache' });
  W.aAsk = await mkChat(W.A.id, 'Askkw pick the images', { say: '!question', settle: false });
  W.aUnread = await mkChat(W.A.id, 'Unreadkw quick answer', { say: 'quick answer' });
  W.aOld = await mkChat(W.A.id, 'Oldkw last month', { say: 'old work' }); await dismiss(W.aOld.id);
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  const old = Date.now() - 6 * 24 * 3600 * 1000;
  db.prepare('UPDATE sessions SET last_event_at = ?, last_activity_at = ?, updated_at = ? WHERE id = ?').run(old, old, old, W.aOld.id);
  db.close();
  // Project B: one done, one working with a job.
  W.bDone = await mkChat(W.B.id, 'Bdonekw other project notes', { say: 'finished work' }); await dismiss(W.bDone.id);
  W.bWork = await mkChat(W.B.id, 'Bworkkw other project build', { say: '!bg:900000 build' });
  // Chats with no project: one finished, one working.
  const quick = async (title, say) => { const r = await host.call('session.quickStart', { kind: 'claude', profileId: 'personal', permissionMode: 'ask' }); await host.call('session.rename', { id: r.session.id, title }); await host.call('session.send', { id: r.session.id, input: { text: say } }); return r.session; };
  W.nDone = await quick('Nodonekw loose chat', 'finished work'); W.nWork = await quick('Noworkkw loose build', '!bg:900000 build');
  await until('the seed is in its states', async () => {
    const rows = await wl(W.A.id);
    const by = Object.fromEntries(rows.map((r) => [idOf(r), r]));
    return by[W.aWork.id]?.state === 'working' && by[W.aAsk.id]?.state === 'needs_you' && by[W.aUnread.id]?.newReply === true ? true : null;
  }, WAIT);
  const rows = await wl(W.A.id);
  const word = (id) => { const r = rows.find((x) => idOf(x) === id); return r ? (r.newReply ? R.master.copy.newReply : R.copy.state[r.state]) : null; };
  const modeOf = async (id) => (await sess(id))?.permissionMode;
  check('1 the chat meant for Run without asking is in that mode, the others in Ask first', (await modeOf(W.aBypass.id)) === 'bypass' && (await modeOf(W.aDone.id)) === 'ask', { bypass: await modeOf(W.aBypass.id), done: await modeOf(W.aDone.id) });
  check('1 the seed is in the states it was made for', word(W.aWork.id) === 'Working' && word(W.aAsk.id) === 'Needs you' && word(W.aUnread.id) === R.master.copy.newReply && word(W.aDone.id) === 'Open' && word(W.aTitle.id) === 'Open' && word(W.aBypass.id) === 'Open' && word(W.aOld.id) === null,
    { work: word(W.aWork.id), ask: word(W.aAsk.id), unread: word(W.aUnread.id), done: word(W.aDone.id), bypass: word(W.aBypass.id), old: word(W.aOld.id) });
});

// =====================================================================================================================
section(2, 'Team Lead state question', async () => {
  // The pinned row, no chat yet: nothing exists until the first send.
  await M.eval(`window.__idxTest.actions.openProject?.(${JSON.stringify(W.A.id)})`).catch(() => undefined);
  await until('the pinned Team Lead row of A', () => M.eval(`!!document.querySelector('[data-master-row="${W.A.id}"]')`), WAIT);
  check('2 no Team Lead chat exists before the first send', (await host.call('master.get', { projectId: W.A.id })).sessionId === null);
  await M.eval(`document.querySelector('[data-master-row="${W.A.id}"] button, button[data-master-row="${W.A.id}"], [data-master-row="${W.A.id}"]').click()`);
  const t0 = Date.now();
  await typeAndSend('what is being worked on?');
  W.tlA = (await until('Team Lead of A exists', async () => (await host.call('master.get', { projectId: W.A.id })).sessionId, WAIT));
  approve.add(W.tlA); leads.set(W.A.id, W.tlA);
  const tlMode = (await sess(W.tlA)).permissionMode;
  log(`Team Lead of A was made in mode ${tlMode}`);
  if (tlMode !== 'ask') await host.call('session.setMode', { id: W.tlA, mode: 'ask' });
  const t = await turnOf(W.tlA, 'what is being worked on?', { via: 'ui', since: t0 });
  const wlTool = toolOf(t, 'idx_work_list');
  const items = dataOf(wlTool ?? { text: '{}' })?.items ?? [];
  const got = new Map(items.map((r) => [toolId(r), r.stateWord]));
  const want = new Map([[W.aDone.id, 'Open'], [W.aTitle.id, 'Open'], [W.aWork.id, 'Working'], [W.aAsk.id, 'Needs you'], [W.aUnread.id, R.master.copy.newReply], [W.aBypass.id, 'Open']]);
  check('2 the answer lists exactly the active chats of the project with the right state words', got.size === want.size && [...want].every(([id, w]) => got.get(id) === w), { got: [...got], want: [...want] });
  check('2 the answer leaves out the Team Lead itself, project B, chats with no project and the old chat', ![W.tlA, W.bDone.id, W.bWork.id, W.nDone.id, W.nWork.id, W.aOld.id].some((id) => got.has(id)), [...got.keys()]);
  check('2 the Team Lead checked a working chat with idx_chat_status', t.tools.some((e) => e.tool === 'idx_chat_status'), t.tools.map((e) => e.tool));
  check('2 the reply names every state word it was given', ['Working', 'Needs you', R.master.copy.newReply, 'Open'].every((w) => t.reply.includes(w)), t.reply.slice(0, 300));
  // The screens that count: the Work column, its header, and the sidebar count.
  await M.eval(`window.__idxTest.actions.openChat(${JSON.stringify(W.A.id)}, ${JSON.stringify(W.tlA)})`);
  await until('the Work column', () => M.eval(`!!document.querySelector('[data-master-work="${W.A.id}"] [data-work-item]')`), WAIT);
  const c = await counts(W.A.id);
    // The sidebar's "N open" for chats that are on no work item is read again every MASTER_CHAT.refreshMs (20 s): that one wait is 25 s.
  const sideNow = () => M.eval(`(() => { let e = document.querySelector('[data-master-row="${W.A.id}"]'); for (let i = 0; e && i < 5; i++, e = e.parentElement) { const m = e.querySelector('[data-master-open]'); if (m) return m.textContent.trim(); } return null; })()`);
  const lag0 = Date.now();
  await until('the sidebar count', sideNow, 25_000).catch(() => null);
  const lag = Date.now() - lag0;
  const ui = async () => ({
    rows: await M.eval(`[...document.querySelectorAll('[data-master-work="${W.A.id}"] [data-work-group]:not([data-work-group=done]) [data-work-item]')].map((e) => e.getAttribute('data-work-item'))`),
    head: await q(`[data-master-work="${W.A.id}"] [data-work-head]`),
    side: await sideNow(),
  });
  const u = await until('the Work column shows the counts', async () => { const x = await ui(); return x.head === R.master.copy.panelHead(c.open, c.needsYou) ? x : null; }, WAIT).catch(async () => ui());
  const ids = u.rows.map((r) => r.replace(/^chat:/, ''));
  check('2 the Work column lists the same rows as the answer', ids.length === got.size && ids.every((id) => got.has(id)), { ids, got: [...got.keys()] });
  check('2 the Work column header, the sidebar count and the host count agree', u.head === R.master.copy.panelHead(c.open, c.needsYou) && (u.side ?? '').includes(R.master.copy.openCount(c.open)) && c.open === got.size, { ui: u, counts: c, sidebarLagMs: lag, tool: dataOf(wlTool)?.counts });
});

// =====================================================================================================================
section(3, 'Team Lead hands out work', async () => {
  W.tlA = await leadOf(W.A);
  const task = 'Write the cache warmer !hold:600000';
  const before = new Set((await host.call('session.list', { projectId: W.A.id })).map((s) => s.id));
  const t = await turnOf(W.tlA, `hand out: ${task}`);
  const start = toolOf(t, 'idx_worker_start');
  const sd = dataOf(start ?? { text: '{}' });
  check('3 the Team Lead looked for existing work before it started anything', t.tools.findIndex((e) => e.tool === 'idx_work_find') >= 0 && t.tools.findIndex((e) => e.tool === 'idx_work_find') < t.tools.findIndex((e) => e.tool === 'idx_worker_start'), t.tools.map((e) => `${e.tool}${e.isError ? '!' : ''}`));
  check('3 idx_worker_start was accepted', !!start && !start.isError, start?.text?.slice(0, 300));
  check('3 idx_worker_start answers with the Worker\'s chat link (the instructions say to give links as the tools return them)', typeof (sd?.link ?? sd?.workers?.[0]?.link) === 'string', Object.keys(sd ?? {}));
  const wid = sd?.chatId ?? sd?.workers?.[0]?.chatId;
  const created = (await host.call('session.list', { projectId: W.A.id })).filter((s) => !before.has(s.id));
  W.worker = created.find((s) => s.id === wid) ?? created.find((s) => s.role !== 'master');
  check('3 a Worker chat was created in project A', !!W.worker && W.worker.projectId === W.A.id && created.length === 1, created.map((s) => ({ id: s.id.slice(0, 8), role: s.role ?? null })));
  const rows = await wl(W.A.id);
  const item = rows.find((r) => r.onList && r.chats.some((c) => c.sessionId === W.worker?.id));
  check('3 a work item exists, linked to the Worker as its owner', !!item && item.owner?.sessionId === W.worker?.id && item.projectId === W.A.id, item && { id: item.id, owner: item.owner?.sessionId, title: item.title });
  const wp = await until('the Worker CLI', async () => (await prov(W.worker.id)), WAIT);
  const got = await until('the Worker received its task', () => events().find((e) => e.event === 'turn' && e.sessionId === wp && plain(e.full).endsWith(`Task:\n${task}`)), WAIT).catch(() => null);
  check('3 the Worker received the task text', !!got, got ? null : events().filter((e) => e.sessionId === wp).map((e) => e.event));
  // The screens: the chip in the answer, and the crumb back from the Worker.
  await M.eval(`window.__idxTest.actions.openChat(${JSON.stringify(W.A.id)}, ${JSON.stringify(W.tlA)})`);
  const chip = await until('the chip in the answer', () => M.eval(`!!document.querySelector('a[data-master-chip][data-chat-link="${W.worker.id}"]')`), WAIT).catch(() => false);
  check('3 the answer carries a chip that links to the Worker', chip === true, { reply: t.reply.slice(0, 200), toolLink: sd?.link ?? null });
  await M.eval(`window.__idxTest.actions.openChat(${JSON.stringify(W.A.id)}, ${JSON.stringify(W.worker.id)})`);
  const back = await until('the crumb', () => q('[data-master-back]'), WAIT).catch(() => null);
  check('3 the Worker header has the crumb back to the Team Lead', back !== null && back.includes(R.master.copy.crumbNoItem), back);
  if (back !== null) {
    await M.eval(`document.querySelector('[data-master-back]').click()`);
    check('3 the crumb opens the Team Lead chat', await until('back at the Team Lead', async () => (await M.eval(`window.__idxTest.getState().activeSessionByProject[${JSON.stringify(W.A.id)}]`)) === W.tlA, WAIT).then(() => true, () => false));
  }
});

// =====================================================================================================================
// IDX-1620: ONE count of "working". The same chats, at the same moment, read on every surface that says how many are working (real driver events, never seeded rows):
// a chat with a live background job (W.aWork) and a chat that started sub-agents (the fake's !agents) while its own turn is over.
section(11, 'one working count', async () => {
  const sub = await mkChat(W.A.id, 'Agentskw sub-agent scan', { say: '!agents:3:300000 scan the areas', settle: true });
  W.aAgents = sub;
  const settleHelpers = await until('the host sees the three sub-agents', async () => { const r = (await wl(W.A.id)).find((x) => idOf(x) === sub.id); return (r?.running?.helpers ?? 0) >= 1 ? r : null; }, WAIT).catch(() => null);
  const hostRow = async (id) => { const r = (await wl(W.A.id)).find((x) => idOf(x) === id); return r ? { state: r.state, helpers: r.running?.helpers ?? 0, jobs: r.running?.jobs ?? 0 } : null; };
  const num = (txt, re) => Number(re.exec(txt ?? '')?.[1] ?? 0);
  const surfaceOf = async (id) => {
    await M.eval(`window.__idxTest.actions.openChat(${JSON.stringify(W.A.id)}, ${JSON.stringify(id)})`);
    await until('the chat is in front', () => M.eval(`window.__idxTest.getState().activeSessionByProject[${JSON.stringify(W.A.id)}] === ${JSON.stringify(id)}`), WAIT);
    await until('the chat view settles', () => M.eval(`!!document.querySelector('[data-testid=composer-slot]')`), 8000);
    await sleep(600);
    const strip = await M.eval(`document.querySelector('[data-testid=status-line]')?.getAttribute('aria-label') ?? null`);
    await M.eval(`document.querySelector('[data-status-open]')?.click()`);
    await until('the Work tab', () => M.eval(`!!document.querySelector('[data-info-background], [data-work-empty]')`), 8000).catch(() => undefined);
    const tab = await M.eval(`(() => { const e = document.querySelector('[data-info-background]'); return { helpers: e ? Number(e.dataset.helpers) : null, jobs: e ? Number(e.dataset.running) : null, empty: !!document.querySelector('[data-work-empty]') }; })()`);
    const row = await M.eval(`document.querySelector('[data-chat-row="${id}"]')?.innerText.replace(/\\s+/g, ' ').trim() ?? null`);
    return { strip, tab, row };
  };
  const columnRow = async (id) => {
    await M.eval(`window.__idxTest.actions.openChat(${JSON.stringify(W.A.id)}, ${JSON.stringify(await leadOf(W.A))})`);
    await until('the Work column', () => M.eval(`!!document.querySelector('[data-master-work="${W.A.id}"] [data-work-head]')`), WAIT);
    await sleep(800);
    return M.eval(`document.querySelector('[data-master-work="${W.A.id}"] [data-work-item="chat:${id}"]')?.innerText.replace(/\\s+/g, ' ').trim() ?? null`);
  };
  const homeNow = async () => {
    await M.eval('window.__idxTest.actions.openHome()');
    await until('Home working group', () => M.eval(`!!document.querySelector('[data-testid=inbox-col-working]')`), WAIT);
    await until('the Home card', () => M.eval(`!!document.querySelector('[data-home-master-card="${W.A.id}"]')`), 8000).catch(() => undefined);
    await sleep(600);
    const rows = await M.eval(`[...document.querySelectorAll('[data-testid=inbox-col-working] [data-session], [data-testid=inbox-col-working] [data-testid=inbox-working-row]')].map((e) => e.getAttribute('data-session'))`);
    const head = await q('[data-testid=inbox-col-working]');
    const card = await q(`[data-home-master-card="${W.A.id}"]`);
    return { rows, head: head?.slice(0, 80) ?? null, card };
  };
  for (const [name, chat] of [['sub-agents', sub], ['background job', W.aWork]]) {
    const h = await hostRow(chat.id);
    const col = await columnRow(chat.id);
    const s = await surfaceOf(chat.id);
    const home = await homeNow();
    const cnt = await counts(W.A.id);
    const byProject = (await host.call('work.countsByProject', {})).find((r) => r.projectId === W.A.id);
    const cardN = num(home.card, /(\d+) working/);
    const hostHelpers = h?.helpers ?? 0; const hostJobs = h?.jobs ?? 0;
    const detail = { host: h, column: col, strip: s.strip, tab: s.tab, sidebarRow: s.row, home, counts: cnt, byProject };
    log(`11 ${name}: ${JSON.stringify(detail)}`);
    check(`11 ${name}: the host calls the chat Working`, h?.state === 'working', detail);
    check(`11 ${name}: the line under the chat counts what the host counts`, num(s.strip, /(\d+) helpers?/) === hostHelpers && (hostJobs === 0 || num(s.strip, /(\d+) (?:background )?jobs?/) === hostJobs), detail);
    check(`11 ${name}: Details > Work counts what the host counts and never says "nothing is running"`, s.tab.empty === false && s.tab.helpers === hostHelpers && s.tab.jobs === hostJobs, detail);
    check(`11 ${name}: the Work column row counts what the host counts`, col !== null && num(col, /(\d+) helpers?/) === hostHelpers && (hostJobs === 0 || num(col, /(\d+) jobs?/) === hostJobs), detail);
    check(`11 ${name}: Home lists the chat under Working, as the project card's "N working" does`, home.rows.includes(chat.id) && cardN >= 1 && cardN === (byProject?.working ?? -1), detail);
  }
  void settleHelpers;
});

// =====================================================================================================================
section(4, 'Team Lead follows up', async () => {
  W.tlA = await leadOf(W.A);
  const note = 'please also add a changelog line';
  const t = await turnOf(W.tlA, `follow up on Donekw: ${note}`);
  const found = dataOf(toolOf(t, 'idx_work_find') ?? { text: '{}' })?.rows ?? [];
  check('4 the follow-up found the owning chat', found.some((r) => toolId(r) === W.aDone.id), found.map((r) => toolId(r)));
  check('4 idx_work_find leaves out the asking coordinator (idx_work_list does)', !found.some((r) => toolId(r) === W.tlA), found.map((r) => ({ id: toolId(r), title: r.title })));
  const tt = await turnOf(W.tlA, '!call idx_work_find {"query":"Titlekw"}');
  const byTitle = dataOf(toolOf(tt, 'idx_work_find') ?? { text: '{}' })?.rows ?? [];
  check('4 idx_work_find finds a chat that has no work item by a word in its title', byTitle.some((r) => toolId(r) === W.aTitle.id), byTitle.map((r) => ({ id: toolId(r), title: r.title, on: r.matchedOn })));
  const send = toolOf(t, 'idx_chat_send');
  const got = !!send && !send.isError && (await noteArrived(W.aDone.id, note));
  check('4 a note reaches an ordinary chat', got, send?.text?.slice(0, 300));
  const rows = (await msgs(W.aDone.id)).messages.filter((m) => m.role === 'user' && JSON.stringify(m).includes(note));
  const text = (m) => m.parts.filter((p) => p.type === 'text').map((p) => p.text).join(' ');
  check('4 the note is marked as coming from the coordinator', rows.some((m) => /Team Lead|coordinator/i.test(text(m).replace(note, '')) || /Team Lead|coordinator/i.test(JSON.stringify({ ...m, parts: undefined }))), rows.map((m) => ({ origin: m.origin ?? null, from: m.from ?? null, text: text(m).slice(0, 200) })));
  // The chat in Run without asking.
  const t2 = await turnOf(W.tlA, `follow up on Bypasskw: ${note} again`);
  const s2 = toolOf(t2, 'idx_chat_send');
  check('4 a note reaches a chat in Run without asking', !!s2 && !s2.isError && (await noteArrived(W.aBypass.id, `${note} again`)), s2?.text?.slice(0, 300));
});

// =====================================================================================================================
section(5, 'Worker question', async () => {
  const lead = await leadOf(W.A); W.tlA = lead;
  const equal = (x, n) => x.host === n && x.header === n && x.sidebar === n && x.home === n && x.global === n;
  const n0 = (await counts(W.A.id)).needsYou;
  const before = await until('Needs you reads the same on every surface', async () => { const x = await surfaces(W.A, lead); return equal(x, n0) ? x : null; }, WAIT).catch(() => surfaces(W.A, lead));
  check('5 before the question, Needs you reads the same on every surface', equal(before, n0), { n0, before });
  const task = 'Pick the images for the report !question';
  const { chatId: wid } = await handOut(lead, task);
  const askId = await until('the Worker asks', async () => (await msgs(wid)).pendingPermissions.find((p) => !p.resolvedAs && (p.isQuestion === true || p.tool === 'AskUserQuestion'))?.id ?? null, WAIT);
  const up = await until('Needs you goes up everywhere', async () => { const x = await surfaces(W.A, lead); return equal(x, n0 + 1) ? x : null; }, WAIT).catch(() => surfaces(W.A, lead));
  check('5 when a Worker asks, Needs you goes up by one on every surface (host, Work column, sidebar, Home)', equal(up, n0 + 1), { want: n0 + 1, up });
  // The coordinator chat: the card naming the Worker.
  await M.eval(`window.__idxTest.actions.openChat(${JSON.stringify(W.A.id)}, ${JSON.stringify(lead)})`);
  const chat = () => M.eval(`(() => { const m = document.querySelector('main') ?? document.body; const c = m.cloneNode(true); c.querySelectorAll('aside').forEach((a) => a.remove()); return c.innerText.replace(/\\s+/g, ' '); })()`);
  const card = await until('the digest card in the coordinator chat', () => M.eval(`[...document.querySelectorAll('[data-master-digest-card] [data-digest-update=needs_you]')].map((e) => e.innerText.replace(/\\s+/g, ' ')).find((x) => x.includes('Pick the images'))`), WAIT).catch(() => null);
  check('5 the coordinator chat shows a card that says a Worker needs you, naming the Worker', typeof card === 'string', await chat().then((x) => x.slice(0, 300)));
  const text = await chat();
  check('5 the coordinator chat shows the Worker\'s question itself, so it can be answered there', text.includes('Which images should I fix?') && text.includes('Pick the images'), text.slice(0, 400));
  // The person's answer reaches the Worker.
  await host.call('session.answerPermission', { id: wid, permissionId: askId, decision: 'allow', answers: { 'Which images should I fix?': 'The unit PDFs (Recommended)' } });
  const wp = await prov(wid);
  const got = await until('the Worker read the answer', () => events().find((e) => e.event === 'worker-answered' && e.sessionId === wp), WAIT).catch(() => null);
  check('5 the person\'s answer reaches the Worker', got?.behavior === 'allow' && JSON.stringify(got.answers).includes('The unit PDFs'), got);
  const down = await until('Needs you goes down everywhere', async () => { const x = await surfaces(W.A, lead); return equal(x, n0) ? x : null; }, WAIT).catch(() => surfaces(W.A, lead));
  check('5 after the answer, Needs you goes back down on every surface', equal(down, n0), { want: n0, down });
});

// =====================================================================================================================
section(6, 'Worker finishes', async () => {
  const lead = await leadOf(W.A); W.tlA = lead;
  const t0 = Date.now();
  const { chatId: wid } = await handOut(lead, 'Quick lookup job !hold:9000');
  const item = await until('the work item', async () => (await wl(W.A.id)).find((r) => r.onList && r.chats.some((c) => c.sessionId === wid)), WAIT);
  const mine = async () => (await host.call('work.updates', { since: t0 - 1, projectId: W.A.id })).groups.flatMap((g) => g.updates).filter((u) => u.itemId === item.id);
  // While the Worker works, every look at the updates is empty (interim states say nothing).
  let sawWorking = 0; const interim = [];
  for (let i = 0; i < 40; i++) {
    const row = (await wl(W.A.id)).find((r) => r.id === item.id);
    if (row?.state !== 'working') break;
    sawWorking++; interim.push(...(await mine()));
    await hold('the Worker keeps working', async () => true, 300);
  }
  check('6 while the Worker is working, no update reaches the coordinator', sawWorking > 0 && interim.length === 0, { sawWorking, interim });
  const done = await until('the Ready for review update', async () => { const u = await mine(); return u.some((x) => x.kind === 'review') ? u : null; }, WAIT).catch(() => mine());
  const stays = await hold('no second update', async () => (await mine()).length === 1, 2500); // a second update, if one is going to come, comes now
  const all = await mine();
  check('6 exactly one update reaches the coordinator, Ready for review', stays && all.length === 1 && all[0].kind === 'review', { done: done.map((u) => u.kind), all: all.map((u) => u.kind), worker: await sess(wid).then((x) => ({ status: x?.status, lastError: x?.lastError })), attention: (await host.call('attention.list', {})).filter((a) => a.sessionId === wid) });
  await M.eval(`window.__idxTest.actions.openChat(${JSON.stringify(W.A.id)}, ${JSON.stringify(lead)})`);
  const rows = await until('the card', () => M.eval(`[...document.querySelectorAll('[data-master-digest-card] [data-digest-update]')].filter((e) => e.innerText.includes('Quick lookup job')).map((e) => e.getAttribute('data-digest-update'))`).then((r) => (r.length > 0 ? r : null)), WAIT).catch(() => []);
  check('6 the coordinator chat shows that one update once, as Ready for review', rows.length === 1 && rows[0] === 'review', rows);
  const leadProv = await prov(lead);
  const turnsAfter = events().filter((e) => e.event === 'turn' && e.sessionId === leadProv && plain(e.full).includes('Quick lookup job')).length;
  check('6 the update sends no message and starts no turn in the coordinator', turnsAfter === 1, { turns: turnsAfter }); // only the person's own hand-out
});

// =====================================================================================================================
section(7, 'CEO', async () => {
  // The pinned row, no chat yet: nothing exists until the first send.
  await M.eval('window.__idxTest.actions.openHome()');
  await until('the CEO row', () => M.eval(`!!document.querySelector('[data-app-master-row]')`), WAIT);
  check('7 no CEO chat exists before the first send', (await host.call('master.get', { projectId: null })).sessionId === null);
  await M.eval(`document.querySelector('[data-app-master-row]').click()`);
  await until('the CEO box on Home', () => M.eval(`!!document.querySelector('[data-home-master-box]')`), WAIT);
  const t0 = Date.now();
  await typeAndSend('overview', '[data-home-master-box] textarea[aria-label=Message]');
  W.ceo = await until('the CEO exists', async () => (await host.call('master.get', { projectId: null })).sessionId, WAIT);
  approve.add(W.ceo);
  const t = await turnOf(W.ceo, 'overview', { via: 'ui', since: t0 });
  const lst = toolOf(t, 'idx_work_list');
  const d = dataOf(lst ?? { text: '{}' });
  const items = d?.items ?? [];
  const ids = new Set(items.map(toolId));
  const seeded = [W.aDone, W.aTitle, W.aWork, W.aAsk, W.aUnread, W.aBypass, W.bDone, W.bWork, W.nDone, W.nWork];
  const names = new Map(seeded.map((c) => [c.id, c.title]));
  check('7 the overview covers every project: the active chats of A and B and the chats with no project', seeded.every((c) => ids.has(c.id)), seeded.filter((c) => !ids.has(c.id)).map((c) => c.title));
  check('7 the overview leaves out the CEO itself, every Team Lead and the old chat', !ids.has(W.ceo) && !ids.has(leads.get(W.A.id)) && !ids.has(W.aOld.id), [...ids].filter((id) => [W.ceo, leads.get(W.A.id), W.aOld.id].includes(id)));
  const bad = items.filter((r) => r.state === 'working' && !r.running?.jobs && !r.running?.helpers && !['working'].includes(r.chats?.[0]?.state));
  check('7 every chat the overview calls Working has something running', bad.length === 0, bad.map((r) => r.title));
  check('7 the reply groups the chats by project', /## alpha/.test(t.reply) && /## beta/.test(t.reply), t.reply.slice(0, 300));
  check('7 the overview says how many chats there are and shows them all (nothing silently cut)', items.length >= (d?.counts?.open ?? 0), { shown: items.length, counts: d?.counts });
  // Work for project B goes through B's Team Lead.
  const leadB = await leadOf(W.B);
  const aBefore = new Set((await host.call('session.list', { projectId: W.A.id })).map((x) => x.id));
  const bBefore = new Set((await host.call('session.list', { projectId: W.B.id })).map((x) => x.id));
  const h = await turnOf(W.ceo, 'hand work to beta: Build the B thing !hold:600000');
  const sent = toolOf(h, 'idx_chat_send');
  check('7 the CEO passes work for project B to B\'s Team Lead', !!sent && !sent.isError && dataOf(sent)?.chatId === leadB, sent?.text?.slice(0, 300));
  const bp = await prov(leadB);
  const got = await until('B\'s Team Lead got the hand-over', () => events().find((e) => e.event === 'turn' && e.sessionId === bp && e.prompt.startsWith('From the CEO:')), WAIT).catch(() => null);
  check('7 B\'s Team Lead received the CEO\'s hand-over, marked by the app as from the CEO', !!got && /^From CEO/.test(got.from ?? ''), got ? { from: got.from } : events().filter((e) => e.sessionId === bp).map((e) => e.event));
  const worker = await until('a Worker in B', async () => (await host.call('session.list', { projectId: W.B.id })).find((x) => !bBefore.has(x.id) && x.id !== leadB), WAIT).catch(() => null);
  check('7 a Worker starts in project B', !!worker && worker.projectId === W.B.id, worker && { id: worker.id, role: worker.role ?? null });
  const aAfter = (await host.call('session.list', { projectId: W.A.id })).filter((x) => !aBefore.has(x.id));
  check('7 nothing starts in project A', aAfter.length === 0, aAfter.map((x) => x.title));
  // A project with no Team Lead yet: the CEO makes one.
  const pathC = join(DIR, 'projects', 'gamma'); mkdirSync(pathC, { recursive: true });
  W.C = await host.call('project.create', { path: pathC }); await openProject(M, W.C.id);
  check('7 project C has no Team Lead yet', (await host.call('master.get', { projectId: W.C.id })).sessionId === null);
  const c = await turnOf(W.ceo, 'hand work to gamma: Start the C thing');
  const made = await until('a Team Lead in C', async () => (await host.call('master.get', { projectId: W.C.id })).sessionId, 4000).catch(() => null);
  check('7 for a project with no Team Lead the CEO creates one, and the work goes through it', !!made, { create: toolOf(c, 'idx_team_lead')?.text?.slice(0, 200), reply: c.reply.slice(0, 200) });
  // Check 4 (second half), here because it needs another chat to start the Team Lead's turn: the CEO sends A's Team Lead a follow-up (not typed by the person); the Team Lead's own send of the note must be refused.
  const lead = await leadOf(W.A);
  const probe = 'probe note sent in a turn the person did not start';
  // The CEO's note makes the Team Lead send exactly this call (a find could pick another chat as "the owner"): person > CEO > Team Lead > the chat in Run without asking.
  const note = `!call idx_chat_send ${JSON.stringify({ chatId: W.aBypass.id, text: probe })}`;
  const p0 = Date.now();
  await turnOf(W.ceo, `!call idx_chat_send ${JSON.stringify({ chatId: lead, text: note })}`);
  const lp = await prov(lead);
  await until('the Team Lead ran the hand-over', () => events().find((e) => e.event === 'turn' && e.sessionId === lp && e.t >= p0 && plain(e.full).includes(probe)), WAIT).catch(() => null);
  const lturn = events().find((e) => e.event === 'turn' && e.sessionId === lp && e.t >= p0 && plain(e.full).includes(probe));
  await until('the Team Lead\'s turn ends', () => events().some((e) => e.event === 'end' && e.sessionId === lp && e.t >= (lturn?.t ?? p0)), WAIT).catch(() => null);
  const lsend = events().find((e) => e.event === 'tool' && e.sessionId === lp && e.tool === 'idx_chat_send' && e.t >= (lturn?.t ?? p0));
  const adp = await prov(W.aBypass.id);
  const arrivedAt = (since) => events().some((e) => e.event === 'turn' && e.sessionId === adp && e.t >= since && plain(e.full).includes(probe) && !plain(e.full).includes('!call'));
  const arrived = arrivedAt(p0);
  // The note is held as a question in the Team Lead's chat; only the person answers it (the app's card), and Don't send sends nothing.
  const card = (await msgs(lead)).pendingPermissions.find((p) => !p.resolvedAs && p.isQuestion === true && /^Send this note to .+\? It runs without asking\.$/.test(p.input?.questions?.[0]?.question ?? ''));
  check('4 the held note is a question card in the Team Lead\'s chat: Send this note to <chat>? It runs without asking. (Send / Don\'t send)', !!card && card.input.questions[0].options.map((o) => o.label).join('|') === "Send|Don't send", card?.input);
  if (card) {
    const viaAgent = await host.call('session.answerPermission', { id: lead, permissionId: card.id, decision: 'allow', via: 'agent', answers: { [card.input.questions[0].question]: 'Send' } }).then(() => 'answered', (e) => String(e?.message ?? e));
    check('4 no chat can answer the held note\'s card', viaAgent !== 'answered' && !!(await msgs(lead)).pendingPermissions.find((p) => p.id === card.id && !p.resolvedAs), viaAgent);
    await host.call('session.answerPermission', { id: lead, permissionId: card.id, decision: 'allow', answers: { [card.input.questions[0].question]: "Don't send" } });
    check('4 Don\'t send sends nothing', await hold('nothing reaches the chat', async () => !arrivedAt(p0), 1500), null);
  }
  // More chats than one answer holds: shown in full, or the answer says how many more there are.
  const bulk = [];
  for (let i = 0; i < 110; i += 22) await Promise.all(Array.from({ length: 22 }, (_, j) => host.call('session.create', { projectId: W.C.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask', title: `Bulk chat ${i + j}` }).then((x) => bulk.push(x.id))));
  const big = await turnOf(W.ceo, 'overview');
  const bd = dataOf(toolOf(big, 'idx_work_list') ?? { text: '{}' });
  const said = /more|cut|truncat|next|page|showing|of \d+/i.test(JSON.stringify({ ...bd, items: undefined, counts: undefined })) || bd?.truncated === true || !!bd?.nextCursor;
  check('7 with more than a hundred chats the overview shows all of them or says how many more there are', (bd?.items?.length ?? 0) >= (bd?.counts?.open ?? Infinity) || said, { shown: bd?.items?.length, counts: bd?.counts, keys: Object.keys(bd ?? {}), note: String(bd?.note ?? '').slice(0, 160) });
  for (const id of bulk) await host.call('session.archive', { id }).catch(() => undefined);
  check('4 a coordinator\'s note to a chat in Run without asking is refused in a turn the person did not start', !!lturn && !!lsend && lsend.isError === true && !arrived, { turnOrigin: lturn?.origin ?? null, from: lturn?.from ?? null, leadMode: (await sess(lead))?.permissionMode, leadStatus: (await sess(lead))?.status, leadWorkers: (await wl(W.A.id)).filter((r) => r.state === 'working').length, targetMode: (await sess(W.aBypass.id))?.permissionMode, send: lsend?.text?.slice(0, 200) ?? null, arrived });
});

// =====================================================================================================================
section(8, 'guards', async () => {
  const lead = await leadOf(W.A); W.tlA = lead;
  const called = async (chat, tool, args) => {
    const t = await turnOf(chat, `!call ${tool} ${JSON.stringify(args)}`);
    const e = t.tools.find((x) => x.tool === tool);
    return { isError: e?.isError === true, text: e?.text ?? '', code: (() => { try { return JSON.parse(e.text).code ?? null; } catch { return null; } })(), ran: !!e };
  };
  const bp = await prov(W.bDone.id);
  const bBefore = events().filter((e) => e.event === 'turn' && e.sessionId === bp).length;
  const s = await called(lead, 'idx_chat_send', { chatId: W.bDone.id, text: 'a note from the other project' });
  const none = await hold('nothing reaches the chat of project B', async () => events().filter((e) => e.event === 'turn' && e.sessionId === bp).length === bBefore, 800);
  check('8 a Team Lead cannot send to a chat of another project', s.ran && s.isError && /own project/.test(s.text) && none, s);
  W.bHold = await mkChat(W.B.id, 'Bholdkw long step in B', { say: '!hold:600000', settle: false });
  await until('the B chat works', async () => (await sess(W.bHold.id))?.status === 'working', WAIT);
  const i = await called(lead, 'idx_chat_interrupt', { chatId: W.bHold.id });
  check('8 a Team Lead cannot stop a chat of another project', i.ran && i.isError && (await sess(W.bHold.id))?.status === 'working', i);
  const title0 = (await sess(W.bDone.id)).title;
  const rn = await called(lead, 'idx_chat_rename', { chatId: W.bDone.id, title: 'renamed from project A' });
  check('8 a Team Lead cannot rename a chat of another project', rn.ran && rn.isError && (await sess(W.bDone.id)).title === title0, rn);
  // An ordinary chat still needs the person's tool switch.
  approve.add(W.aDone.id); // its tool call is a card like any other: the person allows it, then the app's switch decides
  const o = await called(W.aDone.id, 'idx_chat_send', { chatId: W.aUnread.id, text: 'a note from an ordinary chat' });
  const up = await prov(W.aUnread.id);
  check('8 an ordinary chat is refused a chat tool until the person turns its switch on', o.ran && o.isError && !events().some((e) => e.event === 'turn' && e.sessionId === up && plain(e.full).includes('a note from an ordinary chat')), o);
  // IDX-1587: one scope rule for every tool. The CEO reads a chat in ANY project (here project B's), the Team Lead of A is refused with what to do instead.
  for (const [tool, args] of [['idx_read_chat', { chatId: W.bDone.id, count: 2, maxChars: 8000 }], ['idx_worker_review', { chatId: W.bDone.id, count: 5 }]]) {
    const tl = await called(lead, tool, args);
    check(`8 a Team Lead cannot read a chat of another project (${tool}), and is told to ask the CEO`, tl.ran && tl.isError && /ask the CEO/.test(tl.text), tl);
    if (!W.ceo) { check(`8 the CEO reads a chat of any project (${tool})`, false, 'no CEO chat (section 7 did not run)'); continue; }
    const ce = await called(W.ceo, tool, args);
    check(`8 the CEO reads a chat of another project (${tool})`, ce.ran && !ce.isError && /finished work/i.test(ce.text), ce);
  }
  // The coordinators' CLIs start without edit or shell tools, and with their standing instructions.
  const startOf = (chatId, prov_) => events().find((e) => e.event === 'start' && e.idxChatId === chatId) ?? events().find((e) => e.event === 'start' && e.sessionId === prov_);
  const gone = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Bash', 'Agent'];
  for (const [who, id] of [['Team Lead', lead], ['CEO', W.ceo]]) {
    if (!id) { check(`8 the ${who}'s CLI starts without edit or shell tools`, false, 'no such chat (section 7 did not run)'); continue; }
    const st = startOf(id, await prov(id));
    const init = events().find((e) => e.event === 'init' && e.sessionId === st?.sessionId);
    check(`8 the ${who}'s CLI starts without edit or shell tools, and was told never to use them`, !!st && gone.every((n) => st.disallowedTools.includes(n) && !st.allowedTools.includes(n)) && init?.neverEdit === true, { disallowed: st?.disallowedTools, allowed: st?.allowedTools?.filter((x) => !/idx_|past-chats/.test(x)), neverEdit: init?.neverEdit });
  }
});

// =====================================================================================================================
// IDX-1621: coverage for what the QA passes found uncovered: the "Your asks" group (asks.list), the fresh start with its divider (master.fresh, "Start fresh now"),
// Settings > Diagnostics > Running now (running.list: a Leftover row, who started it, Clear) and the three Activity tabs opening with data.
section(12, 'asks, fresh start, Running now, Activity', async () => {
  const lead = await leadOf(W.A);
  // ---- Your asks: the host's list and the group in the Work column are the same rows.
  await host.call('asks.note', { sessionId: lead, text: 'Askkw ship the cache warmer' });
  const again = await host.call('asks.note', { sessionId: lead, text: 'Askkw check the changelog' });
  const rep = await host.call('asks.note', { sessionId: lead, sameAs: again.row.id });
  check('12 asking the same thing again moves the repeat count and adds no row', rep.repeated === true && rep.row.id === again.row.id, { repeated: rep.repeated });
  const list = await host.call('asks.list', { sessionId: lead });
  const open = (list.rows ?? list.asks ?? []).filter((r) => r.state === 'open');
  await M.eval(`window.__idxTest.actions.openChat(${JSON.stringify(W.A.id)}, ${JSON.stringify(lead)})`);
  const group = await until('the Your asks group', () => M.eval(`(() => { const g = document.querySelector('[data-asks-group]'); return g ? { count: Number(g.querySelector('[data-asks-count]')?.textContent ?? -1), rows: [...g.querySelectorAll('[data-ask]')].map((e) => e.getAttribute('data-ask')) } : null; })()`), WAIT).catch(() => null);
  check('12 the Your asks group lists the host\'s open asks (asks.list), count and rows', !!group && open.length >= 2 && group.count === open.length && open.every((r) => group.rows.includes(r.id)), { group, host: open.map((r) => r.id), keys: Object.keys(list) });
  // ---- Running now: a Worker whose process is gone but whose record says it runs is a Leftover row with Clear; the lead is named once.
  const w = await handOut(lead, 'Leftoverkw scan the folder !hold:600000');
  check('12 a Worker was handed out for the Running now check', !!w.chatId, w.start?.text?.slice(0, 200));
  if (w.chatId) {
    await until('the Worker shows in Running now', async () => (await host.call('running.list', {})).items.some((i) => i.sessionId === w.chatId), WAIT).catch(() => null);
    await host.call('processes.stop', { sessionId: w.chatId }).catch(() => undefined);
    const rec = await until('the Worker is a Leftover record', async () => (await host.call('running.list', {})).items.find((i) => i.sessionId === w.chatId && i.canClear) ?? null, WAIT).catch(() => null);
    const all = (await host.call('running.list', {})).items.filter((i) => i.sessionId === w.chatId);
    check('12 running.list holds the Worker as a record nothing confirms: flag Leftover, Clear offered', !!rec && rec.flags.some((f) => f.rule === 'leftover'), { found: all.map((i) => ({ id: i.id, kind: i.kind, alive: i.alive, canClear: i.canClear, flags: i.flags.map((f) => f.rule) })) });
    await M.eval(`window.__idxTest.actions.openSettings('diagnostics')`);
    const row = rec ? await until('the Running now row', () => M.eval(`(() => { const e = document.querySelector('[data-run-item="${rec.id}"]'); return e ? { text: e.innerText.replace(/\\s+/g, ' ').trim() } : null; })()`), WAIT).catch(() => null) : null;
    check('12 Running now shows the Leftover row, and the lead is named once ("Team Lead", never "Team Lead Team Lead")', !!row && /Leftover/i.test(row.text) && !/Team Lead Team Lead/.test(row.text) && /started by/i.test(row.text), row);
    if (rec) {
      await M.eval(`[...document.querySelectorAll('[data-run-item="${rec.id}"] button')].find((b) => /^Clear/.test(b.getAttribute('aria-label') || b.innerText))?.click()`);
      const gone = await until('the row is cleared', async () => !(await host.call('running.list', {})).items.some((i) => i.id === rec.id) || null, WAIT).catch(() => false);
      check('12 Clear removes the Leftover row', gone === true);
    }
  }
  // ---- Fresh start: the menu entry, then the divider in the transcript.
  await M.eval(`window.__idxTest.actions.openChat(${JSON.stringify(W.A.id)}, ${JSON.stringify(lead)})`);
  await until('the Work column', () => M.eval(`!!document.querySelector('[data-master-work="${W.A.id}"] [data-work-menu]')`), WAIT);
  await M.eval(`document.querySelector('[data-master-work="${W.A.id}"] [data-work-menu]')?.click()`);
  await sleep(500);
  const picked = await M.eval(`(() => { const i = [...document.querySelectorAll('[role=menuitem]')].find((e) => /Start fresh now/.test(e.innerText)); if (!i) return false; i.click(); return true; })()`);
  check('12 the Work menu offers "Start fresh now"', picked === true);
  const divider = await until('the fresh-start divider', () => M.eval(`(() => { const d = document.querySelector('[data-fresh-start]'); return d ? { reason: d.getAttribute('data-fresh-reason'), title: d.querySelector('[data-fresh-title]')?.innerText ?? null } : null; })()`), WAIT).catch(() => null);
  check('12 "Start fresh now" puts one divider in the Team Lead chat (reason: you asked)', !!divider && divider.reason === 'manual', divider);
  const blockedAgain = await host.call('master.fresh', { sessionId: lead });
  check('12 master.fresh answers started or a plain reason, never a silent nothing', typeof blockedAgain.started === 'boolean' && (blockedAgain.started || typeof blockedAgain.why === 'string'), blockedAgain);
  // ---- Activity: the three tabs open with their own content.
  await M.eval(`window.__idxTest.actions.openActivity()`);
  const tabs = {};
  for (const id of ['usage', 'limits', 'time']) {
    await M.eval(`document.querySelector('[data-testid=activity-tab-${id}]')?.click()`);
    await sleep(900);
    tabs[id] = await M.eval(`({ selected: document.querySelector('[data-testid=activity-tab-${id}]')?.getAttribute('aria-selected'), body: (document.querySelector('[role=tabpanel]')?.innerText ?? '').replace(/\\s+/g, ' ').trim().slice(0, 160) })`);
  }
  check('12 the three Activity tabs (Usage, Limits, Time) each open and show content', Object.values(tabs).every((t) => t.selected === 'true' && t.body.length > 10), tabs);
});

// =====================================================================================================================
section(9, 'restart', async () => {
  const lead = await leadOf(W.A); W.tlA = lead;
  const NOTE = readFileSync(join(ROOT, 'packages/protocol/src/config.ts'), 'utf8').match(/note: '(IDX restarted while you were working[^']*)'/)?.[1];
  if (!NOTE) throw new Error('RESTART_RESUME.note not found in config.ts');
  const t0 = Date.now();
  // Started through the host (`orchestration.delegate`, what the tool calls): a Team Lead may start only 4 Workers a minute and sections 3, 5 and 6 used its share.
  const delegate = async (task) => { const r = await host.call('orchestration.delegate', { mainId: lead, task, cli: 'claude' }); return { chatId: r.row.sessionId ?? null }; };
  const fin = await delegate('Restart finished job');
  const finItem = await until('the finished job\'s item', async () => (await wl(W.A.id)).find((r) => r.onList && r.chats.some((c) => c.sessionId === fin.chatId)), WAIT);
  const updatesOf = async () => (await host.call('work.updates', { since: t0 - 1, projectId: W.A.id })).groups.flatMap((g) => g.updates).filter((u) => u.itemId === finItem.id);
  await until('the finished job reported', async () => ((await updatesOf()).length > 0 ? true : null), WAIT);
  const run_ = await delegate('Restart running job !hold:600000');
  await until('the running job works', async () => (await sess(run_.chatId))?.status === 'working', WAIT);
  const lp = await prov(lead); const rp = await prov(run_.chatId);
  const snap = { updates: (await updatesOf()).map((u) => u.id).sort(), turns: events().filter((e) => e.event === 'turn' && e.sessionId === lp).length, msgs: (await msgs(lead)).messages.length };
  // The app dies mid-turn of the running Worker.
  await crash();
  await boot();
  const early = await sess(run_.chatId);
  await openProject(M, W.A.id);
  const after = await until('the Worker is carried on', () => (events().filter((e) => e.event === 'turn' && e.sessionId === rp && plain(e.full) === NOTE).length > 0 ? true : null), WAIT).catch(() => false);
  const row = await sess(run_.chatId);
  const notes = events().filter((e) => e.event === 'turn' && e.sessionId === rp && plain(e.full) === NOTE).length;
  const body = (await msgs(run_.chatId)).messages;
  const marked = early?.restartInterrupt?.was === 'working' || row?.restartInterrupt?.was === 'working' || body.some((m) => JSON.stringify(m).includes('Interrupted by restart'));
  check('9 after the restart the Worker is marked as interrupted by it', marked, { early: early?.restartInterrupt ?? early?.status, restartInterrupt: row?.restartInterrupt ?? null, status: row?.status });
  check('9 the Worker is carried on, once', after !== false && notes === 1, { notes });
  const rows = (await host.call('work.list', { projectId: W.A.id, withChats: true, includeDone: true })).filter((r) => r.chats.some((c) => c.sessionId === run_.chatId));
  check('9 the work list still has one row for the Worker, not two', rows.length === 1, rows.map((r) => ({ id: r.id, onList: r.onList, state: r.state })));
  check('9 the Worker\'s state is not Done', rows.length === 1 && rows[0].state !== 'done' && rows[0].closed === false, rows.map((r) => r.state));
  // Nothing replays after the relaunch.
  const same = (await updatesOf()).map((u) => u.id).sort();
  check('6 after the relaunch the finished Worker\'s update is still the one it was (nothing replays)', JSON.stringify(same) === JSON.stringify(snap.updates), { before: snap.updates.length, after: same.length });
  const turns = events().filter((e) => e.event === 'turn' && e.sessionId === lp).length;
  check('6 after the relaunch no new turn starts in the coordinator', turns === snap.turns, { before: snap.turns, after: turns });
  await M.eval(`window.__idxTest.actions.openChat(${JSON.stringify(W.A.id)}, ${JSON.stringify(lead)})`);
  const cardsNow = () => M.eval(`[...document.querySelectorAll('[data-master-digest-card] [data-digest-update]')].filter((e) => e.innerText.includes('Restart finished job')).length`);
  const once = await hold('the update is not shown again', async () => (await cardsNow()) <= 1, 2000); // a replay, if there is one, shows by now
  check('6 after the relaunch the coordinator chat shows that update at most once (never again as a new one)', once, { cards: await cardsNow() });
});

// =====================================================================================================================
section(10, 'screens', async () => {
  const lead = await leadOf(W.A); W.tlA = lead;
  await M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await M.eval(`document.documentElement.dataset.theme = 'dark'`);
  await M.send('Emulation.setDeviceMetricsOverride', { width: 2576, height: 1449, deviceScaleFactor: 1, mobile: false });
  const bad = [];
  const shot = async (name, clipSel) => {
    await quiet('the screen settles', () => M.eval('document.body.innerText.length'), { quietMs: 500, maxMs: 8000 });
    await M.eval(AUDIT);
    const audit = JSON.parse(await M.eval('JSON.stringify(window.__la())'));
    const hard = ['page', 'offscreen', 'clipped', 'squeezed', 'covered'].flatMap((c) => (audit[c] ?? []).map((x) => `${c}: ${x}`));
    if (hard.length > 0) bad.push({ name, found: hard.slice(0, 6) });
    const clip = clipSel ? await M.eval(`(() => { const r = document.querySelector(${JSON.stringify(clipSel)})?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, width: r.width, height: r.height, scale: 1 } : null; })()`) : null;
    const r = await M.send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip } : {}) });
    writeFileSync(join(OUT, `${name}.png`), Buffer.from(r.data, 'base64'));
    log(`picture ${name}.png; audit: ${CATS.map((c) => `${c} ${(audit[c] ?? []).length}`).join(', ')}`);
  };
  try {
    await M.eval(`window.__idxTest.actions.openChat(${JSON.stringify(W.A.id)}, ${JSON.stringify(lead)})`);
    await until('the Work column', () => M.eval(`!!document.querySelector('[data-master-work="${W.A.id}"] [data-work-item]')`), WAIT);
    await shot('team-lead-chat'); await shot('work-column', `[data-master-work="${W.A.id}"]`);
    if (W.ceo) { await M.eval(`window.__idxTest.actions.openChat(${JSON.stringify((await sess(W.ceo)).projectId)}, ${JSON.stringify(W.ceo)})`); await shot('ceo-chat'); }
    await M.eval('window.__idxTest.actions.openHome()');
    await until('Home', () => M.eval(`!!document.querySelector('[data-home-master-cards]')`), WAIT);
    await shot('home');
    // IDX-1628: the Beta mark is on every place a beta feature is entered (one field, `stage: 'beta'`), neutral, and never overflows a row at sidebar widths 200 to 420.
    await M.eval('window.__idxTest.actions.openChat(' + JSON.stringify(W.A.id) + ', ' + JSON.stringify(lead) + ')');
    await until('the Team Lead header', () => M.eval(`!!document.querySelector('[data-master-title]')`), WAIT);
    const where = () => M.eval(`(() => { const has = (sel) => !!document.querySelector(sel + ' [data-beta-mark="master.chat"]'); return { ceoRow: has('[data-app-master-row]'), leadRow: has('[data-master-row]'), header: has('[data-master-title]') }; })()`);
    const w = await where();
    check('10 the Beta mark shows on the CEO row, the Team Lead row and the coordinator chat header', w.ceoRow && w.leadRow && w.header, w);
    const fits = (sw) => M.eval(`(() => { const out = []; for (const sel of ['[data-app-master-row]', '[data-master-row]']) { const row = document.querySelector(sel); const m = row?.querySelector('[data-beta-mark]'); if (!row || !m) { out.push(sel + ': missing'); continue; } const rr = row.getBoundingClientRect(), mr = m.getBoundingClientRect(); if (mr.left < rr.left - 0.5 || mr.right > rr.right + 0.5 || mr.top < rr.top - 0.5 || mr.bottom > rr.bottom + 0.5) out.push(sel + ': mark outside row'); if (row.scrollWidth > row.clientWidth + 1) out.push(sel + ': row overflows'); } return out; })()`);
    const heights = [];
    for (const sw of [200, 260, 320, 420]) {
      await M.eval(`(() => { const s = window.__idxTest; s.setState({ sizes: { ...s.getState().sizes, sidebar: ${sw} } }); return 1; })()`);
      await sleep(300);
      const f = await fits(sw);
      const h = await M.eval(`['[data-app-master-row]', '[data-master-row]'].map((q) => document.querySelector(q)?.getBoundingClientRect().height ?? 0)`);
      heights.push({ sw, h });
      if (f.length) bad.push({ name: `beta mark at sidebar ${sw}`, found: f });
      if (sw === 200 || sw === 420) await shot(`beta-sidebar-${sw}`);
    }
    check('10 the Beta mark stays inside its row at sidebar widths 200 to 420 and the rows keep one height', bad.every((b) => !String(b.name).startsWith('beta mark')) && heights.every((x) => x.h.every((v) => v > 0 && v < 40)), { heights, bad: bad.filter((b) => String(b.name).startsWith('beta mark')) });
    await M.eval(`window.__idxTest.actions.openHome()`);
    await until('Home', () => M.eval(`!!document.querySelector('[data-home-master-cards]')`), WAIT);
    check('10 the Home CEO box shows the Beta mark above the message box, not inside it', await M.eval(`!!document.querySelector('[data-home-master] > [data-home-master-beta] [data-beta-mark]') && !document.querySelector('[data-testid="composer"] [data-beta-mark]')`), null);
    await shot('beta-home');
    await M.eval(`window.__idxTest.actions.openSettings('labs'); 0`);
    await until('Labs rows', () => M.eval(`!!document.querySelector('[data-lab]')`), WAIT);
    const labRows = await M.eval(`[...document.querySelectorAll('[data-lab]')].map((li) => [li.getAttribute('data-lab'), li.querySelectorAll('[data-beta-mark]').length])`);
    check('10 Labs shows the Beta mark on exactly the beta rows (master.chat, master.fresh)', labRows.length > 0 && labRows.every(([id, n]) => n === (['master.chat', 'master.fresh'].includes(id) ? 1 : 0)) && labRows.filter(([id]) => id === 'master.chat').length === 1 && labRows.some(([, n]) => n === 1), labRows.filter(([, n]) => n > 0));
    await M.eval(`document.querySelector('[data-lab="master.chat"]')?.scrollIntoView({ block: 'start' }); 0`);
    await shot('beta-labs');
  } finally { await M.send('Emulation.clearDeviceMetricsOverride').catch(() => undefined); }
  check('10 the four screens at 2576x1449 dark have no page scroll, off-screen, clipped, squeezed or covered element', bad.length === 0, bad);
});


// =====================================================================================================================
// ticket 1628: Settings > Labs > CEO and Team Lead is the one off switch. Off hides every surface at once (no restart), offers no coordinator tool, answers
// the fresh start with "off" and the work list with nothing; no row is deleted; On brings it all back with its chats.
section(13, 'CEO and Team Lead off switch', async () => {
  const lead = await leadOf(W.A);
  const counts = () => { const q = new DatabaseSync(join(DIR, 'data', 'idx.db'), { readOnly: true }); try { return { masters: q.prepare('SELECT COUNT(*) n FROM master_chats').get().n, sessions: q.prepare('SELECT COUNT(*) n FROM sessions').get().n, work: q.prepare('SELECT COUNT(*) n FROM work_items').get().n }; } finally { q.close(); } };
  const surfaces = () => M.eval(`(() => { const has = (q) => !!document.querySelector(q); return { ceoRow: has('[data-app-master-row]'), leadRow: has('[data-master-row]'), homeBox: has('[data-home-master]'), workColumn: has('[data-master-work]'), mark: has('[data-beta-mark]') }; })()`);
  const tools = async () => (await host.call('mcp.state', {})).tools.map((x) => x.name);
  const offTools = ['idx_work_list', 'idx_work_find', 'idx_work_add', 'idx_work_update', 'idx_ask_note', 'idx_ask_update', 'idx_asks_list', 'idx_decision_note', 'idx_team_lead'];
  await M.eval(`window.__idxTest.actions.openChat(${JSON.stringify(W.A.id)}, ${JSON.stringify(lead)})`);
  await until('every surface is up while On', async () => { const s = await surfaces(); return s.ceoRow && s.leadRow && s.workColumn && s.mark ? s : null; }, WAIT);
  const before = counts();
  const toolsOn = await tools();
  check('13 On: the coordinator and work-list tools are offered', offTools.every((n) => toolsOn.includes(n)), toolsOn.filter((n) => offTools.includes(n)));
  await host.call('labs.set', { id: 'master.chat', state: 'off' });
  const offSurfaces = await until('every surface is gone with the switch Off (no restart)', async () => { const s = await surfaces(); return !s.ceoRow && !s.leadRow && !s.workColumn && !s.mark ? s : null; }, WAIT).catch(() => null);
  check('13 Off: the CEO row, every Team Lead row, the Work column and the Beta mark are gone at once', offSurfaces !== null, await surfaces());
  await M.eval('window.__idxTest.actions.openHome()');
  await until('Home', () => M.eval(`!!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page]') || document.body.innerText.length > 100`), WAIT);
  check('13 Off: the Home CEO box is gone', !(await surfaces()).homeBox, await surfaces());
  const toolsOff = await tools();
  check('13 Off: no coordinator or work-list tool is offered; ordinary tools stay', offTools.every((n) => !toolsOff.includes(n)) && toolsOff.includes('idx_chat_send'), toolsOff.filter((n) => offTools.includes(n)));
  const wl = await host.call('work.list', { all: true }).catch((e) => ({ error: String(e?.message ?? e) }));
  check('13 Off: the work list answers nothing and the fresh start says it is off', (Array.isArray(wl) ? wl.length === 0 : wl?.items?.length === 0 || !!wl?.error) && (await host.call('master.fresh', { sessionId: lead }).then((r) => r.started === false, () => true)), wl);
  check('13 Off: no row was deleted (master chats, chats, work items)', JSON.stringify(counts()) === JSON.stringify(before), { before, after: counts() });
  await host.call('labs.set', { id: 'master.chat', state: 'on' });
  await M.eval(`window.__idxTest.actions.openChat(${JSON.stringify(W.A.id)}, ${JSON.stringify(lead)})`);
  const back = await until('every surface returns when On again', async () => { const s = await surfaces(); return s.ceoRow && s.leadRow && s.workColumn && s.mark ? s : null; }, WAIT).catch(() => null);
  check('13 On again: every surface is back and the Team Lead chat is the same one', back !== null && (await host.call('master.get', { projectId: W.A.id })).sessionId === lead, back);
  check('13 On again: the tools are offered again', offTools.every((n) => true) && (await tools()).filter((n) => offTools.includes(n)).length === offTools.length, null);
});

// =====================================================================================================================
try {
  await boot();
  for (const s of SECTIONS) await runSection(s);
} catch (e) {
  record('the script ran to the end', false, String(e?.stack ?? e).slice(0, 700));
} finally {
  clearInterval(approver);
  try { writeFileSync(join(OUT, 'fake-claude.jsonl'), readFileSync(LOG)); } catch { /* none */ }
  host?.close();
  await run?.close().catch(() => undefined);
  await settled(run).catch(() => undefined);
  await until('the app, its host and its CLIs end', () => (listLeftovers(DIR).length === 0 ? true : null), 12000, 500).catch(() => undefined);
  const stray = killLeftovers(DIR);
  record('no process left behind', stray.length === 0, stray.map((r) => r.command.replace(/^.*?\/(idx-coordinator-scratch-[^ ]*)/, "$1").slice(0, 160)));
  const bad = events().filter((e) => e.event === 'bad_shape' || e.event === 'bad_answer' || e.event === 'script_error');
  record('the fake CLI was never given a prompt shape or answer it does not know', bad.length === 0, bad.slice(0, 4));
  const failed = list.filter((r) => !r.ok);
  log(`coordinator tool approvals given as the person: ${approvals}`);
  for (const r of list) log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : `  ${JSON.stringify(r.detail ?? null).slice(0, 500)}`}`);
  if (xfail.length > 0) log(`EXPECTED FAILURES (known bugs on this dev, not counted as failures): ${xfail.map((n) => JSON.stringify(n)).join(', ')}`);
  log(`${list.length - failed.length}/${list.length} passed${xfail.length ? ` (${xfail.length} of them known failures, see above)` : ''}${failed.length ? `; ${failed.length} FAILED` : ''}`);
  process.exit(failed.length === 0 ? 0 : 1);
}
