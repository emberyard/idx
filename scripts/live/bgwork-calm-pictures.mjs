#!/usr/bin/env node
// IDX-1552 pictures (design options, not shipped; picture-only, never a pass/fail gate). Run after `pnpm build`:
//
//   scripts/live/live-lock.sh bgwork30-pictures node scripts/live/bgwork-calm-pictures.mjs <outDir>
//
// Hidden scratch IDX Dev (fake driver, scratch data dir, CDP only; never the user's data, Keychain or screen). Seeds ONE chat that looks like the
// owner's 30 Nov chat: 2 running workers (sub-agent tasks), 3 running shell jobs and 57 ended ones (the programs the chat started on its own, set
// in the window's store because the host's process scan is not the subject here), and 5 notes from background work (one is a delete outside the
// project in Run without asking). Then for BEFORE (`off`), option A and option B, at 2576x1449 and 1440x900, dark and light: the thread alone and
// Details open (and, for A and B, Details with the folds opened).
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hostRpc, launch, livePorts, openAllProjects, rendererFor, sleep, step, until } from './lib.mjs';

const OUT = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? mkdtempSync(join(tmpdir(), 'idx-bgwork-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-bgwork-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const A = 'window.__idxTest.actions';
const CHAT = 'chat-bgwork-1552';
const SIZES = [[2576, 1449], [1440, 900]];
const MODES = ['off', 'A', 'B'];
const NOW = Date.now();
const MIN = 60_000;

const SUITES = ['menus', 'approvals', 'accounts', 'approvalcard', 'shortcuts', 'guide', 'archive', 'acctui', 'startfault', 'hoststart', 'acctkinds', 'terminals', 'switch', 'rewind', 'status', 'layout', 'windows', 'claudeaccts', 'stopchat', 'rules', 'grok', 'details', 'clip', 'browseroverlay', 'newbyfocus', 'display', 'draft', 'transcript', 'sendnow', 'trust', 'sidebar', 'folds', 'attach', 'links', 'lifecycle', 'restart', 'observer', 'snooze', 'home', 'search', 'time', 'memory', 'recap', 'worktrees', 'snapshots', 'undoturn', 'colour', 'climark', 'startover', 'stopped', 'titles', 'cursor', 'gaps', 'bgjobs', 'bgagents', 'shell'];
let pid = 40_000;
const proc = (name, program, startedAt, alive, endedAt) => ({ sessionId: CHAT, pid: ++pid, startedAt, alive, ...(alive ? {} : { endedAt }), kind: 'job', program, name: program, folder: '/Users/demo/idx-wt/n30-relrun', ...(alive ? { statusLine: 'step 3 of 9', statusAt: NOW - 20_000, statusPath: `/tmp/demo/${name}/STATUS.log` } : {}) });
const cmd = (suite, i) => (i % 9 === 4 ? `pnpm --dir n30-redfix live:${suite} ${suite}-before` : i % 13 === 7 ? `node watchdog.mjs ${78000 + i} ${78000 + i}-mx2t3f${i}` : `gtimeout -k 30 1200 live-lock.sh relrun30-${suite} pnpm --dir n30-relrun live:${suite} ${suite}-out`);
const procs = [
  proc('menus', cmd('menus', 0), NOW - 5 * MIN, true), proc('approvals', cmd('approvals', 1), NOW - 90_000, true), proc('accounts', cmd('accounts', 2), NOW - 22_000, true),
  ...Array.from({ length: 57 }, (_, i) => { const s = SUITES[i % SUITES.length]; return proc(s, cmd(s, i + 3) + (i >= SUITES.length ? ` try${i}` : ''), NOW - 28 * MIN + i * 20_000, false, NOW - 26 * MIN + i * 25_000 + 40_000); }),
];

let run;
let M;
let first;
const setBounds = async (w, h) => { await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}}); __idxWindows.focus(${JSON.stringify(first.id)})`); await sleep(1100); };
const evalM = (js) => M.eval(js);
const setProcs = () => evalM(`(() => { const s = window.__idxTest; s.setState({ chatAgents: { ${JSON.stringify(CHAT)}: ${JSON.stringify(procs)} } }); return 0; })()`);
// Scrolls the thread so the Background work block's top sits ~30% down (a long list then runs below, as in the owner's pictures).
const toBlock = () => evalM(`(() => {
  const sec = document.querySelector('[data-testid=background-work]'); if (!sec) return 'no block';
  let p = sec.parentElement; while (p && !(getComputedStyle(p).overflowY.match(/auto|scroll/) && p.scrollHeight > p.clientHeight)) p = p.parentElement;
  if (p) p.scrollTop += sec.getBoundingClientRect().top - window.innerHeight * 0.3;
  return 'ok';
})()`);

try {
  step('first launch');
  run = await launch(DIR, PORTS);
  const host = await hostRpc(DIR);
  const proj = await host.call('project.createSandbox', { asProject: true, name: 'w2-rc' });
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);

  step('seed');
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const created = NOW - 3 * 3_600_000;
  db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES (?, ?, 'personal', 'claude', ?, 'idle', ?, ?, ?)`).run(CHAT, proj.id, 'Active Work - IDX development backlog', created, NOW, NOW);
  let ts = NOW - 40 * MIN;
  const msg = (id, role, parts) => db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(id, CHAT, role, JSON.stringify(parts), (ts += 4000));
  msg('u1', 'user', [{ type: 'text', text: 'Where do the docs stand after today, and what is still stale?' }]);
  msg('a1', 'assistant', [{ type: 'text', text: [
    'Not up to date, and I have not touched them:',
    '',
    '- **The launch post drafts themselves** still carry 30 Nov dates. They need new dates once stable and the repo flip have dates.',
    '- **The launch plan page in Confluence** still says 30 Nov; I did not open it today.',
    '- **73 tickets In Progress** were sorted in the 28 Nov pass, but I have not re-checked each one since.',
    '- **Repo docs** are current through #1519; today\'s fixes will need their own doc lines when they merge.',
    '',
    'I will update the launch plan page once the live run gives a real date, so it is corrected once rather than twice.',
  ].join('\n') }]);
  const task = (id, description, summary, startedAt) => ({ type: 'task', taskId: id, taskType: 'local_agent', description, summary, status: 'running', background: true, startedAt, lastTool: 'Bash' });
  msg('t1', 'system', [task('w-relrun', 'RELRUN30 full live run', 'Relaunching suites through one.sh', NOW - 30 * MIN - 8000)]);
  msg('t2', 'system', [task('w-redfix', 'REDFIX30 known red suites', 'Viewing clip-check Details screenshot', NOW - 29 * MIN - 53_000)]);
  const note = (id, kind, title, extra = {}) => msg(id, 'system', [{ type: 'notice', kind, title, ...extra }]);
  note('n1', 'task_done', 'Stopped: grep -iE "error|fail" /tmp/redfix30-build.log | head -3', { detail: 'Stopped by the agent.' });
  note('n2', 'task_done', 'Finished: O=/Users/demo/research/day-2026-11-30/REDFIX30', { detail: 'Exit 0.' });
  note('n3', 'task_done', 'Background job ended: sh -c "cat $O/rerun1.txt | xargs -P 3 -n 1 -I{} $O/one.sh {} live results2.tsv"', { detail: 'ALLDONE' });
  note('n4', 'task_done', 'Finished: O=/Users/demo/research/day-2026-11-30/REDFIX30', { detail: 'Exit 0.' });
  note('n5', 'info', 'Ran in Run without asking: Delete outside the project', {
    tone: 'warning', detail: 'Bash: rm -rf /Users/demo/research/day-2026-11-30/REDFIX30/out',
    bypassRan: { kinds: ['delete-outside'], undo: 'Deleted files are not recoverable from IDX.' },
    approval: { command: 'rm -rf /Users/demo/research/day-2026-11-30/REDFIX30/out', level: 'serious', reason: 'Deletes files outside the project folder.' },
  });
  db.close();

  step('relaunch');
  run = await launch(DIR, PORTS);
  first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  M = await rendererFor(PORTS, first.id);
  await openAllProjects(M);
  await setBounds(2576, 1449);
  await evalM(`${A}.openChat(${JSON.stringify(proj.id)}, ${JSON.stringify(CHAT)})`);
  await until('chat open', () => evalM(`document.querySelector('[role=log]')?.innerText.includes('launch plan page')`));
  await setProcs();
  await until('block shown', () => evalM(`!!document.querySelector('[data-testid=background-work]')`), 20000);

  const log = [];
  for (const [w, h] of SIZES) {
    await setBounds(w, h);
    for (const theme of ['dark', 'light']) {
      await evalM(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
      for (const mode of MODES) {
        await evalM(`window.__idxBgCalm(${JSON.stringify(mode)}); 0`);
        const tag = `${mode === 'off' ? 'before' : `option-${mode}`}-${theme}-${w}`;
        // Thread alone (Details closed).
        await evalM(`${A}.closePanel(); 0`);
        await setProcs(); await sleep(600);
        if (mode === 'off') await evalM(`document.querySelector('[data-bg-toggle][aria-expanded=false]')?.click(); 0`);
        await sleep(500); await toBlock(); await sleep(500);
        await M.shot(join(OUT, `${tag}-thread.png`));
        // Details open.
        await evalM(`${A}.openPanel('info'); 0`);
        await until('details open', () => evalM(`!!document.querySelector('[data-testid=chat-info]')`), 10000);
        await setProcs(); await sleep(700); await toBlock(); await sleep(400);
        await evalM(`document.querySelector('[data-info-block=background]')?.scrollIntoView({ block: 'start' }); 0`);
        await sleep(400);
        await M.shot(join(OUT, `${tag}-details.png`));
        if (mode !== 'off') {
          // Only the notes row opened (the plain-words delete note).
          await evalM(`document.querySelector('[data-bg-notes] > div button')?.click(); 0`);
          await sleep(500);
          await evalM(`document.querySelector('[data-bg-notes]')?.scrollIntoView({ block: 'center' }); 0`);
          await sleep(300);
          await M.shot(join(OUT, `${tag}-details-notes.png`));
          await evalM(`document.querySelector('[data-bg-notes] > div button')?.click(); 0`);
          await sleep(300);
          // Details with the first worker's jobs, the finished row and the notes opened.
          await evalM(`for (const b of document.querySelectorAll('[data-bg-list] button[aria-expanded=false]:not([data-bg-stop])')) b.click(); 0`);
          await sleep(600);
          await evalM(`document.querySelector('[data-info-block=background]')?.scrollIntoView({ block: 'start' }); 0`);
          await sleep(300);
          await M.shot(join(OUT, `${tag}-details-open.png`));
          await evalM(`for (const b of document.querySelectorAll('[data-bg-list] button[aria-expanded=true]:not([data-bg-stop])')) b.click(); 0`);
        }
        const f = await evalM(`(() => ({ line: document.querySelector('[data-bg-summary]')?.innerText ?? null, workers: document.querySelector('[data-bg-workers]')?.innerText ?? null, threadHeight: Math.round(document.querySelector('[data-testid=background-work]')?.getBoundingClientRect().height ?? 0), detailsRows: document.querySelectorAll('[data-bg-list] [data-bg-row]').length, firstNames: [...document.querySelectorAll('[data-bg-list] [data-bg-name]')].slice(0, 6).map((e) => e.innerText), count: document.querySelector('[data-info-background]')?.innerText ?? null }))()`);
        log.push({ tag, ...f });
        await evalM(`${A}.closePanel(); 0`);
      }
    }
  }
  writeFileSync(join(OUT, 'facts.json'), JSON.stringify(log, null, 2));
} finally {
  if (run) await run.close().catch(() => undefined);
}
console.log(`pictures in ${OUT}`);
