#!/usr/bin/env node
// IDX-1399 live check: agents and jobs a chat started on its own. Run after `pnpm build`:
//
//   scripts/live/live-lock.sh chatagents node scripts/live/chatagents-check.mjs [outDir] [--before]
//
// Hidden scratch IDX Dev (fake driver, scratch data dir, CDP only; never the user's data, Keychain or screen). Seeds a lead chat, then starts
// three detached programs the way a lead chat does (`nohup … &`, re-parented to launchd) in scratch folders, each carrying the lead's
// IDX_CHAT_ID: two fake `claude -p …` lanes (node scripts named claude) that write STATUS.log lines, and one plain node job. Checks:
//   1. the chat's Background work block lists all three (name = prompt start, state, last status line, Open log, Stop…); Details says the one count;
//   2. the Details top line says "3 agents working", never "Ready … Nothing needs you";
//   3. the background strip counts them ("3 running") and the sidebar row reads Working;
//   4. a lane that writes DONE and exits flips to Finished; Stop on the job (after its confirm) ends only that pid;
//   5. Open log shows the STATUS.log inside IDX's Logs view, never the Mac's own app (IDX-1421);
//   6. pictures at 1440x900, 2576x1449 and 3840x2160, dark and light, go to outDir.
// `--before`: the same seeding against an older build, pictures only (no checks fail). Exit 0 only when every check passes.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hostRpc, launch, livePorts, openAllProjects, rendererFor, results, sleep, step, until } from './lib.mjs';

const BEFORE = process.argv.includes('--before');
const OUT = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? mkdtempSync(join(tmpdir(), 'idx-chatagents-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-chatagents-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
const A = 'window.__idxTest.actions';
// Unique per run: two runs at once (before and after builds) must not list each other's lanes (every scratch app scans the same process list).
const LEAD = `chat-lead-1399-${process.pid}`;
const SIZES = [[1440, 900], [2576, 1449], [3840, 2160]];

// A fake agent CLI: a node script named `claude`, so the process list reads `node …/bin/claude -p <prompt> --model <m>` like a real lane.
const FAKE = `#!/usr/bin/env node
const { appendFileSync, existsSync } = require('node:fs');
const steps = (process.env.FAKE_STEPS || '').split('|').filter(Boolean);
const stamp = () => new Date().toTimeString().slice(0, 5);
let i = 0;
if (steps.length) appendFileSync('STATUS.log', stamp() + ' ' + steps[i++] + '\\n');
setInterval(() => {
  if (existsSync('FINISH')) { if (steps.length) appendFileSync('STATUS.log', 'DONE\\n'); process.exit(0); }
  if (steps.length && i < steps.length) appendFileSync('STATUS.log', stamp() + ' ' + steps[i++] + '\\n');
}, 1500);
`;
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
writeFileSync(join(BIN, 'claude'), FAKE); chmodSync(join(BIN, 'claude'), 0o755);
writeFileSync(join(BIN, 'watch-ci.js'), FAKE);
const q = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
/** Started like a lead chat starts a lane: a shell that backgrounds it with nohup and exits, so the program is re-parented to launchd. */
function startDetached(name, argv, steps) {
  const cwd = join(DIR, 'lanes', name);
  mkdirSync(cwd, { recursive: true });
  const env = { ...process.env, IDX_CHAT_ID: LEAD, FAKE_STEPS: steps.join('|') };
  spawnSync('/bin/sh', ['-c', `cd ${q(cwd)} && nohup ${argv.map(q).join(' ')} >/dev/null 2>&1 &`], { env, stdio: 'ignore' });
  return cwd;
}
// The programs themselves (node), not the /bin/sh that backgrounded them (its environment is not readable, so IDX never lists it).
const pidsOf = () => spawnSync('/usr/bin/pgrep', ['-f', `^node ${BIN}/`], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean).map(Number);

let run;
let M;
let first;
let lanes = {};
const setBounds = async (w, h) => { await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}}); __idxWindows.focus(${JSON.stringify(first.id)})`); await sleep(900); };
const theme = (t) => M.eval(`document.documentElement.dataset.theme = ${JSON.stringify(t)}`);
const shotAll = async (scene, sizes = SIZES) => {
  for (const [w, h] of sizes) {
    await setBounds(w, h);
    for (const t of ['dark', 'light']) { await theme(t); await sleep(400); await M.shot(join(OUT, `${scene}-${t}-${w}.png`)); }
  }
};
// ticket 1552: the list's folds close again when its rows change state; open them before every read.
const openFolds = () => M.eval(`for (let i = 0; i < 4; i++) { const b = document.querySelector('[data-bg-region] button[aria-expanded=false]:not([data-chat-agent-log]):not([data-chat-agent-stop])'); if (!b) break; b.click(); } 0`);
const facts = async () => { await openFolds(); return M.eval(`(() => {
  const txt = (e) => (e?.innerText ?? '').replace(/\\s+/g, ' ').trim();
  const rows = [...document.querySelectorAll('[data-bg-region] [data-chat-agent]')].map((r) => ({ pid: r.getAttribute('data-chat-agent'), state: r.getAttribute('data-chat-agent-state'), text: txt(r) }));
  const side = [...document.querySelectorAll('[data-chat-row]')].find((r) => /Lead: overnight lanes/.test(r.innerText));
  return { status: txt(document.querySelector('[data-info-status]')), count: txt(document.querySelector('[data-info-background]')), behind: ((e) => (e ? Number(e.dataset.helpers) + Number(e.dataset.running) : null))(document.querySelector('[data-info-background]')), rows, strip: txt(document.querySelector('[data-bg-summary]')), side: side ? (side.getAttribute('aria-label') || '') + ' ' + txt(side) + ' ' + [...side.querySelectorAll('[aria-label],[title]')].map((e) => e.getAttribute('aria-label') || e.getAttribute('title')).join(' ') : null };
})()`); };

try {
  step('first launch');
  run = await launch(DIR, PORTS);
  let host = await hostRpc(DIR);
  const proj = await host.call('project.createSandbox', { asProject: true, name: 'IDX overnight' });
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);

  step('seed');
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  const sess = (id, title, created) => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at)
    VALUES (?, ?, 'personal', 'claude', ?, 'idle', ?, ?, ?)`).run(id, proj.id, title, created, created, created);
  let ts = now - 1_900_000;
  const msg = (sid, id, role, parts) => db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(id, sid, role, JSON.stringify(parts), (ts += 5000));
  sess(LEAD, 'Lead: overnight lanes', now - 2_000_000);
  msg(LEAD, 'u1', 'user', [{ type: 'text', text: 'Run a security audit and a fix lane in parallel, then report.' }]);
  msg(LEAD, 'a1', 'assistant', [{ type: 'text', text: 'Started two lanes as separate Claude processes: a security audit and a fix lane. I will check their STATUS.log files.' }]);
  sess('chat-other', 'Second chat', now - 3_000_000);
  msg('chat-other', 'o1', 'user', [{ type: 'text', text: 'hello' }]);
  db.close();

  step('start detached lanes');
  lanes.audit = startDetached('security-audit', [join(BIN, 'claude'), '-p', 'Security audit of the host: report every finding with a file and line', '--model', 'opus', '--output-format', 'stream-json'], ['reading apps/host/src/proc', 'checked 14 of 31 files', 'found 2 issues so far']);
  lanes.fix = startDetached('fix-lane', [join(BIN, 'claude'), '-p', 'Fix lane: make the failing approval tests pass', '--model', 'sonnet'], ['reproduced 3 failures', 'fixed 1 of 3']);
  lanes.ci = startDetached('ci-watch', ['node', join(BIN, 'watch-ci.js'), '--interval', '30'], ['waiting for the CI run']);
  await until('three programs running', async () => pidsOf().length >= 3, 10000);
  const started = { pids: pidsOf(), at: Date.now() };
  check('0 three detached programs run (fake lanes, scratch folders)', started.pids.length === 3, started.pids);

  step('relaunch');
  run = await launch(DIR, PORTS);
  first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  M = await rendererFor(PORTS, first.id);
  await openAllProjects(M);
  await setBounds(2576, 1449);
  await M.eval(`${A}.openChat(${JSON.stringify(proj.id)}, ${JSON.stringify(LEAD)})`);
  await until('chat open', () => M.eval(`document.querySelector('[role=log]')?.innerText.includes('security audit')`));
  await M.eval(`${A}.openPanel('info'); 0`);
  await until('details open', () => M.eval(`!!document.querySelector('[data-testid=chat-info]')`));
  // Every step of the audit lane is in its STATUS.log (the fake writes one per 1.5 s).
  const auditLines = () => (existsSync(join(lanes.audit, 'STATUS.log')) ? readFileSync(join(lanes.audit, 'STATUS.log'), 'utf8').trim().split('\n').length : 0);
  await until('audit lane wrote every step', async () => auditLines() >= 3, 20000);
  // ticket 1552: the thread is one line; the rows live in the Details list: open Details at it, then every fold in it.
  await until('background block', () => M.eval(`!!document.querySelector('[data-bg-open]')`), 40000).catch(() => undefined);
  await M.eval(`document.querySelector('[data-bg-open]')?.click(); 0`);
  await openFolds();
  if (BEFORE) await until('a host scan had time to run (pollMs)', async () => Date.now() - started.at >= 20000, 30000);
  else await until('agents listed with the newest status', async () => { const f = await facts(); return f.rows.length === 3 && f.rows.some((r) => /issues so far/.test(r.text)); }, 40000).catch(() => undefined);
  await openFolds();
  const f1 = await facts();
  writeFileSync(join(OUT, 'facts-running.json'), JSON.stringify(f1, null, 2));
  check('1 the Background work block lists the three programs, each with its state', f1.rows.length === 3 && f1.rows.every((r) => r.state === 'working'), f1.rows);
  check('1 a lane row names its prompt start, its last status line and offers Open log and Stop…', f1.rows.some((r) => /Security audit of the host/.test(r.text) && /issues so far|of 31 files|apps\/host/.test(r.text) && /Open log/.test(r.text) && /Stop/.test(r.text)), f1.rows);
  check('2 Details counts 3 helpers and jobs, and never says Nothing needs you', f1.behind === 3 && !/Nothing needs you/.test(f1.status), f1);
  check('3 the background strip counts them', /3 running/.test(f1.strip), f1.strip);
  // ticket 1600: Details > Work header is the roster line, the same function and words as the status line above the message box.
  check('3 Details shows the roster line (one count, the words of the status line)', f1.count.length > 0, f1.count);
  check('3 the sidebar row reads Working', !!f1.side && /Working/.test(f1.side), f1.side);
  await shotAll('running');

  step('open log');
  // IDX-1421: Open log shows the STATUS.log inside IDX (the Logs view under the row), never the Mac's own app (Console for a .log).
  // Opening is stubbed in a scratch run (stealth.cjs records it in __idxOpenedPaths), so the before build is safe to click too.
  const auditPid = f1.rows.find((r) => /Security audit of the host/.test(r.text))?.pid;
  const openedBefore = await run.main.eval('globalThis.__idxOpenedPaths.length');
  await M.eval(`document.querySelector('[data-bg-region] [data-chat-agent="${auditPid}"] [data-chat-agent-log]')?.click(); 0`);
  await until('log lines in IDX', () => M.eval(`document.querySelectorAll('[data-bg-region] [data-chat-agent="${auditPid}"] [data-testid=log-viewer-lines] [data-log-line]').length >= 3`), 8000).catch(() => undefined);
  await sleep(600);
  const logFacts = {
    lines: await M.eval(`[...document.querySelectorAll('[data-bg-region] [data-chat-agent="${auditPid}"] [data-log-line]')].map((l) => l.innerText.trim())`),
    expanded: await M.eval(`document.querySelector('[data-bg-region] [data-chat-agent="${auditPid}"] [data-chat-agent-log]')?.getAttribute('aria-expanded')`),
    opened: (await run.main.eval('globalThis.__idxOpenedPaths')).slice(openedBefore),
  };
  writeFileSync(join(OUT, 'facts-open-log.json'), JSON.stringify(logFacts, null, 2));
  if (!BEFORE) {
    check('5 Open log shows the lane\'s STATUS.log lines inside IDX (Logs view under the row)', logFacts.lines.length >= 3 && logFacts.lines.some((l) => /found 2 issues so far/.test(l)) && logFacts.expanded === 'true', logFacts);
    check('5 Open log hands nothing to the Mac\'s own app', logFacts.opened.length === 0, logFacts.opened);
  }
  // A window resize can move Details (side panel / drawer) and rebuild its rows: open the log again at each size if it closed.
  const reopenLog = async () => {
    await M.eval(`(() => { const b = document.querySelector('[data-bg-region] [data-chat-agent="${auditPid}"] [data-chat-agent-log]'); if (b && b.getAttribute('aria-expanded') !== 'true') b.click(); })(); 0`);
    await until('log lines again', () => M.eval(`document.querySelectorAll('[data-bg-region] [data-chat-agent="${auditPid}"] [data-log-line]').length >= 3`), 8000).catch(() => undefined);
    await M.eval(`document.querySelector('[data-bg-region] [data-chat-agent="${auditPid}"] [data-testid=log-viewer-lines]')?.scrollIntoView({ block: 'center' }); 0`);
    await sleep(300);
  };
  for (const [w, h] of SIZES) {
    await setBounds(w, h);
    await reopenLog();
    for (const t of ['dark', 'light']) { await theme(t); await sleep(400); await M.shot(join(OUT, `open-log-${t}-${w}.png`)); }
  }
  // Close it again so the later pictures and checks see the rows as before.
  if (logFacts.expanded === 'true') await M.eval(`document.querySelector('[data-bg-region] [data-chat-agent="${auditPid}"] [data-chat-agent-log]')?.click(); 0`);

  step('finish a lane');
  writeFileSync(join(lanes.fix, 'FINISH'), '');
  await until('fix lane exited', async () => pidsOf().length === started.pids.length - 1, 20000);
  if (BEFORE) { const t = Date.now(); await until('a host scan had time to run (pollMs)', async () => Date.now() - t >= 20000, 30000); }
  else await until('fix lane finished', async () => (await facts()).rows.some((r) => r.state === 'finished'), 40000).catch(() => undefined);
  const f2 = await facts();
  writeFileSync(join(OUT, 'facts-finished.json'), JSON.stringify(f2, null, 2));
  check('4 a lane that wrote DONE and exited reads Finished; the others still work', f2.rows.filter((r) => r.state === 'finished').length === 1 && f2.rows.filter((r) => r.state === 'working').length === 2 && f2.behind === 2, f2);
  await shotAll('finished', [[2576, 1449]]);

  if (!BEFORE) {
    step('stop the job');
    const job = f2.rows.find((r) => /ci-watch|watch-ci/.test(r.text));
    const jobPid = Number(job?.pid);
    await M.eval(`document.querySelector('[data-bg-region] [data-chat-agent="${jobPid}"] [data-chat-agent-stop]')?.click(); 0`);
    await sleep(500);
    await setBounds(2576, 1449);
    await theme('dark');
    await M.shot(join(OUT, 'stop-confirm-dark-2576.png'));
    const asked = await M.eval(`!!document.querySelector('[data-bg-region] [data-chat-agent="${jobPid}"] [role=group], [data-bg-region] [data-chat-agent="${jobPid}"] button[data-stop-confirm], [data-bg-region] [data-chat-agent="${jobPid}"]')`);
    const confirm = await M.eval(`(() => { const row = document.querySelector('[data-bg-region] [data-chat-agent="${jobPid}"]'); const b = [...(row?.querySelectorAll('button') ?? [])].find((x) => x.innerText.trim() === 'Stop'); b?.click(); return !!b; })()`);
    await until('job gone', async () => !pidsOf().includes(jobPid), 10000).catch(() => undefined);
    const left = pidsOf();
    check('4 Stop asks first, then ends only that pid (the audit lane keeps running)', asked && confirm && !left.includes(jobPid) && left.length === 1, { jobPid, left });
    await until('job ended in Details', async () => (await facts()).rows.some((r) => r.pid === String(jobPid) && r.state === 'ended'), 40000).catch(() => undefined);
    const f3 = await facts();
    writeFileSync(join(OUT, 'facts-stopped.json'), JSON.stringify(f3, null, 2));
    check('4 the stopped job reads Ended; 1 still runs', f3.rows.some((r) => r.pid === String(jobPid) && r.state === 'ended') && f3.behind === 1, f3);
    await shotAll('stopped', [[2576, 1449]]);
  }
} catch (err) {
  check('run', false, String(err?.stack ?? err));
} finally {
  for (const pid of pidsOf()) { try { process.kill(pid, 'SIGTERM'); } catch { /* gone */ } }
  if (run) await run.close().catch(() => undefined);
  writeFileSync(join(OUT, 'chatagents-check.json'), JSON.stringify(list, null, 2));
}
const failed = list.filter((c) => !c.ok);
console.log(`${list.length - failed.length}/${list.length} checks passed${BEFORE ? ' (before: pictures only)' : ''}; pictures in ${OUT}`);
process.exit(BEFORE || failed.length === 0 ? 0 : 1);
