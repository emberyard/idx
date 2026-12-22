#!/usr/bin/env node
// Background jobs live check (IDX-398 / IDX-399 / IDX-403): live, hidden, scratch. Run after `pnpm build`:
//
//   node scripts/live/bgjobs-check.mjs      (pnpm live:bgjobs)
//
// A hidden scratch IDX Dev (scratch data dir and HOME, CDP only) with the REAL Claude driver on scripts/live/fake-claude-bgjobs.mjs (a
// fake `claude` that never signs in or calls a model). Real child processes print progress, then exit.
//   A  an SDK background shell (run_in_background) that exits 0: the Background work row has the plain name ("pull2 · all"),
//      the raw command only on hover, the last line of its output, a bar, "n of m" and ETA. When it ends while another chat is
//      in front: the quiet New reply mark (host `done`), NOT Needs you, and no notification ("Notify when a chat finishes" is off).
//   B  the same job exiting 1 on an IDLE chat nobody wakes (IDX-1627): Needs you (error) with "pull2 · all failed and the agent is not working on
//      it." in the rail, one notification saying that line, and in the chat the amber row with Tell the agent / View log / Dismiss.
//      IDX-686: a later send that finishes a normal turn clears that item (the row stays as a quiet Failed mark).
//   B2 (IDX-1627) the same job exiting 1 while the chat is WORKING (the agent reads the result): a quiet "Failed" mark on the job row, no Needs you,
//      no failed count, no notification.
//   C  "Notify when a chat finishes" on: a job that finishes notifies once ("Finished"), still not Needs you.
//   D  a detached job (`nohup node upload.mjs > upload.log 2>&1 & echo $!`, no SDK task at all): listed in Background work, its log tailed,
//      the "Started with &" note on hover; when its process is gone it reads "Background job ended … its exit code is not known", quiet mark.
//   E  Stop on a detached job ends its process (SIGTERM to that pid) after the inline confirm.
//   F  IDX-732 P5: the job history (time.insights + the Settings > Diagnostics "Background jobs" card) holds all five jobs with their outcomes.
// Exit 0 only when every check passes.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hold, hostRpc, killLeftovers, launch, log, rendererFor, results, sleep, until, openProject, livePorts } from './lib.mjs';

const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-bgjobs-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-bgjobs.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'claude'), 0o755);
const ENV = { IDX_JOB_FAILURE_WAIT_MS: '1500', IDX_FINISH_SETTLE_MS: '500', IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: join(DIR, 'fake-claude.jsonl'), PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` };

let run;
let host;
try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
  const path = join(DIR, 'projects', 'p');
  mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path });
  await openProject(M, project.id);
  await host.call('settings.set', { notifyFinished: false });
  const chat = () => host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
  const send = (s, text) => host.call('session.send', { id: s.id, input: { text } });
  const status = async (s) => (await host.call('session.list', { projectId: project.id })).find((x) => x.id === s.id)?.status;
  const calm = (s) => until('chat calm', async () => ['idle', 'done'].includes(await status(s)), 30000);
  const openChat = async (id) => {
    await M.eval(`__idxTest.actions.closePanel(); true`); // the side panel (opened to read the Work tab) must not hide the sidebar's chat rows
    if (!(await M.eval(`!!document.querySelector('[data-chat-row="${id}"] button')`))) { await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`); await sleep(500); }
    if (!(await M.eval(`!!document.querySelector('[data-chat-row="${id}"] button')`))) { // an empty chat has no sidebar row yet: select it the way the row would
      await M.eval(`__idxTest.actions.selectSession(${JSON.stringify(project.id)}, ${JSON.stringify(id)}); true`); await sleep(900); return;
    }
    await until('chat row', () => M.eval(`!!document.querySelector('[data-chat-row="${id}"] button')`), 10000).catch(async (e) => { log('openChat debug', await M.eval(`JSON.stringify({ rows: document.querySelectorAll('[data-chat-row]').length, projects: document.querySelectorAll('[data-project-row]').length, view: document.body.innerText.slice(0, 300) })`)); throw e; });
    await M.eval(`document.querySelector('[data-chat-row="${id}"] button').click()`);
    await sleep(900);
  };
  const notes = () => run.main.eval('JSON.stringify(globalThis.__idxNotifications ?? [])').then(JSON.parse);
  const attn = async (s) => (await host.call('attention.list', {})).find((a) => a.sessionId === s.id) ?? null;
  const row = async (taskId) => {
    const read = () => M.eval(`(() => { const r = document.querySelector('[data-bg-region] [data-bg-job="${taskId}"]'); if (!r) return null; return {
    name: r.querySelector('[data-bg-name]')?.textContent ?? null, hover: r.querySelector('[data-bg-name]')?.getAttribute('title') || r.querySelector('[data-bg-name]')?.getAttribute('aria-description') || null,
    tail: [...r.querySelectorAll('[data-bg-tail]')].map((e) => e.textContent), meta: r.querySelector('[data-bg-meta]')?.textContent ?? '',
    bar: r.querySelector('[role=meter]')?.getAttribute('aria-valuenow') ?? null, detached: r.hasAttribute('data-bg-detached'),
    stop: !![...r.querySelectorAll('button')].find((b) => /^Stop /.test(b.getAttribute('aria-label') ?? '')),
    stuck: r.querySelector('[data-bg-stuck-label]')?.textContent ?? null,
    cpu: r.getAttribute('data-bg-cpu') }; })()`);
    const first = await read();
    if (first) return first;
    // IDX-1600 / IDX-1627: the list is the Work tab of the chat's side panel (the thread line may be gone: a quiet failed job puts no line there).
    await M.eval(`__idxTest.actions.openPanel('info'); document.querySelector('[data-testid=info-tab-work]')?.click(); true`);
    await sleep(400);
    return read();
  };
  // IDX-1433: the sidebar's Needs you group (`[data-needs-row]`) is retired (IDX-1221, IDX-1259): a chat that needs you is its ordinary row with ONE mark (RowMark: needs | failed),
  // and the Inbox lists it. `needsRow` reads that mark back as { reason } ('error' for failed, 'approve' for needs), null when the row has neither.
  const needsRow = (s) => M.eval(`(() => { const r = document.querySelector('[data-chat-row="${s.id}"]'); const m = r?.querySelector('[data-row-mark-kind=needs], [data-row-mark-kind=failed]'); return m ? { reason: m.getAttribute('data-row-mark-kind') === 'failed' ? 'error' : 'approve', text: r.innerText.replace(/\\s+/g, ' ') } : null; })()`);
  // An unread finished chat has no dot in the v5 row: it reads in full ink and its row description says "Done" (or "New reply") until it is read.
  const newReplyMark = (s) => M.eval(`/(^| · )(Done|New reply)( · |$)/.test(document.querySelector('[data-chat-row="${s.id}"] > button')?.getAttribute('aria-description') ?? '')`);
  /** The chat's SDK background task (its id is the fake CLI's). */
  const sdkTask = (s) => until('task stored', async () => (await host.call('session.messages', { id: s.id, limit: 200 })).messages.flatMap((m) => m.parts).find((p) => p.type === 'task' && !p.detached)?.taskId ?? null, 10000);
  const section = async (name, fn) => { try { await fn(); } catch (e) { check(`${name}: section ran to the end`, false, String(e.stack ?? e).slice(0, 500)); } };
  const other = await chat();
  await send(other, 'hello');
  await calm(other);

  let chatA = null;
  await section('A', async () => {
    const a = await chat();
    chatA = a;
    await openChat(a.id);
    await send(a, '!bgjob 0 14');
    await calm(a);
    const id = await sdkTask(a);
    const r1 = await until('job row', () => row(id), 10000);
    check('A: the row has the plain name, not the shell line', r1.name === 'pull2 · all', r1);
    check('A: the raw command only on hover', /^Command: cd \/.+ && python3 \/.+\/pull2\.py --all$/.test(r1.hover ?? ''), r1.hover);
    const r2 = await until('tail lines', async () => { const r = await row(id); return r && r.tail.length >= 1 ? r : null; }, 12000);
    check('A: the last line of its own output, as the job wrote it', r2.tail.length === 1 && /^step \d+\/14, \d+%, ETA \d+s$/.test(r2.tail[0]), r2.tail);
    check('A: a bar from the newest percent, "n of 14" and the ETA beside the clock', Number(r2.bar) > 0 && /\d+ of 14/.test(r2.meta) && /ETA \d+s/.test(r2.meta), r2);
    // The turn's own finished reply is seen (dismissed); from here only the job's end can mark the chat.
    await host.call('attention.dismiss', { sessionId: a.id });
    const before = (await notes()).length;
    await openChat(other.id);
    const mark = await until('job end marks the chat', async () => { const x = await attn(a); return x?.kind === 'done' ? x : null; }, 20000).catch(() => null);
    check('A: the finished job gives the quiet New reply mark (host done), not an error', mark?.kind === 'done', mark);
    check('A: not in Needs you', await hold('finished job stays out of Needs you', async () => (await needsRow(a)) === null, 1500));
    check('A: the sidebar row shows the New reply mark', await newReplyMark(a));
    check('A: no notification for a finished job (the toggle is off)', (await notes()).length === before, (await notes()).slice(before));
    check('A: the row is gone once the job ended', (await row(id)) === null);
  });

  await section('B', async () => {
    const b = await chat();
    await openChat(b.id);
    await send(b, '!bgjob 1 4');
    await calm(b);
    const id = await sdkTask(b);
    await until('job row', () => row(id), 10000);
    const before = (await notes()).length;
    await openChat(other.id);
    const err = await until('job failure', async () => { const x = await attn(b); return x?.kind === 'error' ? x : null; }, 20000).catch(() => null);
    check('B: a failed job on an idle chat nobody wakes is Needs you (error) with its calm line', err?.summary === 'pull2 · all failed and the agent is not working on it.' && err?.jobId === id, err);
    const nr = await until('needs row', () => needsRow(b), 8000).catch(() => null);
    // The failure is one mark on its own chat row and the attention record; the sidebar has no second Needs you inbox (IDX-1221).
    check('B: the failure is the attention record, not a second sidebar inbox', nr?.reason === 'error' && err?.kind === 'error' && /pull2 · all failed and the agent is not working on it\./.test(err?.summary ?? ''), { nr, err });
    const n = await until('notification', async () => { const all = await notes(); return all.length > before ? all.slice(before) : null; }, 8000).catch(() => []);
    check('B: one notification, with the failure line (not "Stopped with an error")', n.length === 1 && /pull2 · all failed and the agent is not working on it\./.test(n[0]?.body ?? ''), n);
    // IDX-1627: in its own chat the row is the amber Needs you row with the three choices.
    await openChat(b.id);
    const need = await until('needs-you job row', async () => {
      await row(id); // opens the Work tab
      const x = await M.eval(`(() => { const r = document.querySelector('[data-bg-region] [data-bg-job="${id}"]'); return r ? { attn: r.getAttribute('data-attention'), buttons: [...r.querySelectorAll('button')].map((b) => b.textContent.trim()), count: document.querySelector('[data-testid=background-work] [data-bg-failed-count]')?.textContent ?? null, calm: r.querySelector('[data-bg-calm]')?.textContent ?? null } : null; })()`);
      return x && x.attn === 'needs_you' ? x : null;
    }, 12000).catch(() => null);
    check('B: IDX-1627 its own chat shows the amber row: one calm line, Tell the agent, View log, Dismiss', !!need && ['Tell the agent', 'View log', 'Dismiss'].every((w) => need.buttons.includes(w)) && /failed and the agent is not working on it/.test(need.calm ?? ''), need);
    await openChat(other.id);
    await host.call('session.send', { id: b.id, input: { text: 'ok, carry on' } });
    await calm(b);
    const afterTurn = await until('error cleared', async () => { const x = await attn(b); return x?.kind === 'error' ? null : (x ?? { kind: null }); }, 8000).catch(() => null);
    // The rail follows the host's broadcast a moment later: wait for the row to go instead of reading it once.
    const railGone = await until('rail row gone', async () => ((await needsRow(b)) === null ? true : null), 8000).catch(() => false);
    check('B: IDX-686 a later turn that ends well clears the failure item (the chat shows no error; the failure stays in its transcript)', afterTurn !== null && afterTurn.kind !== 'error' && railGone === true, { afterTurn, railGone, row: await needsRow(b) });
    // IDX-644: the chat that started it keeps a trace: its Background work card shows the job as failed, with its last line.
    await openChat(b.id);
    const fr = await until('failed row in its own chat', async () => { const r = await row(id); return r && r.tail.length > 0 ? r : null; }, 12000).catch(() => null);
    const failedRow = await M.eval(`(() => { const r = document.querySelector('[data-bg-region] [data-bg-job="${id}"]'); return r ? { failed: r.hasAttribute('data-bg-failed'), state: r.querySelector('[data-bg-state]')?.textContent ?? null, count: document.querySelector('[data-testid=background-work] [data-bg-failed-count]')?.textContent ?? null } : null; })()`);
    check('B: IDX-644 / IDX-1627 once handled, the job row stays as a quiet Failed mark with its last line, and is no longer counted', !!fr && failedRow?.failed === true && failedRow.state === 'Failed' && failedRow.count === null && fr.name === 'pull2 · all' && fr.tail.length === 1, { fr, failedRow });
    await M.eval(`document.querySelector('[data-bg-region] [data-bg-job="${id}"] [data-bg-dismiss]')?.click()`);
    await until('failed row dismissed', async () => (await row(id)) === null ? true : null, 4000);
    check('B: IDX-644 Dismiss removes the failed row', (await row(id)) === null);
    await host.call('attention.dismiss', { sessionId: b.id });
  });

  await section('B2', async () => {
    // Section A's chat again: the sidebar lists only a few chats per project, so a new chat would push the later sections' chats out of it.
    const w = chatA;
    await openChat(w.id);
    const before = (await notes()).length;
    const had = new Set((await host.call('session.messages', { id: w.id, limit: 200 })).messages.flatMap((m) => m.parts).filter((p) => p.type === 'task').map((p) => p.taskId));
    await send(w, '!bgjobwork 1 4');
    const id = await until('new task stored', async () => (await host.call('session.messages', { id: w.id, limit: 200 })).messages.flatMap((m) => m.parts).find((p) => p.type === 'task' && !p.detached && !had.has(p.taskId))?.taskId ?? null, 10000);
    await until('job row', () => row(id), 10000);
    check('B2: the chat is working while the job runs', (await status(w)) === 'working', await status(w));
    await calm(w);
    for (let i = 0; i < 10; i++) await sleep(250); // longer than the host\'s wait for the agent: nothing may come after it
    const failedRow = await M.eval(`(() => { const r = document.querySelector('[data-bg-region] [data-bg-job="${id}"]'); return r ? { failed: r.hasAttribute('data-bg-failed'), quiet: r.hasAttribute('data-bg-quiet'), attn: r.getAttribute('data-attention'), state: r.querySelector('[data-bg-state]')?.textContent ?? null, needs: !!r.querySelector('[data-bg-needs-you]'), count: document.querySelector('[data-testid=background-work] [data-bg-failed-count]')?.textContent ?? null } : null; })()`);
    check('B2: IDX-1627 a failed job whose agent was working is a quiet Failed mark: not amber, not Needs you, not counted', !!failedRow && failedRow.failed && failedRow.quiet && failedRow.attn === null && failedRow.state === 'Failed' && !failedRow.needs && failedRow.count === null, failedRow);
    check('B2: no error attention item, no failed or Needs you mark in the sidebar', (await attn(w))?.kind !== 'error' && (await needsRow(w)) === null, await attn(w));
    check('B2: no notification for it', (await notes()).length === before, (await notes()).slice(before));
    await M.eval(`document.querySelector('[data-bg-region] [data-bg-job="${id}"] [data-bg-dismiss]')?.click()`);
    await until('failed row dismissed', async () => (await row(id)) === null ? true : null, 4000);
  });

  await section('C', async () => {
    const c = await chat();
    await openChat(c.id);
    await send(c, '!bgjob 0 6');
    await calm(c);
    await host.call('attention.dismiss', { sessionId: c.id });
    await host.call('settings.set', { notifyFinished: true });
    const before = (await notes()).length;
    await openChat(other.id);
    await until('job end marks the chat', async () => (await attn(c))?.kind === 'done', 20000);
    const n = await until('finished notification', async () => { const all = await notes(); return all.length > before ? all.slice(before) : null; }, 8000).catch(() => []);
    check('C: with "Notify when a chat finishes" on, the message that started the job notifies once, when the job has ended', n.length === 1 && n[0]?.id === `chat:${c.id}`, n);
    check('C: still not Needs you', (await needsRow(c)) === null);
    await host.call('settings.set', { notifyFinished: false });
  });

  await section('D', async () => {
    const d = await chat();
    await openChat(d.id);
    await send(d, '!detach 12');
    await calm(d);
    const msgs = async () => (await host.call('session.messages', { id: d.id, limit: 200 })).messages;
    const job = await until('detached job row stored', async () => (await msgs()).find((m) => m.id.startsWith('job:')) ?? null, 10000);
    const t = job.parts[0];
    check('D: a detached job (no SDK task) is found in the command, with its pid and log', t.detached === true && t.status === 'running' && t.pid > 0 && t.outputFile === join(path, 'upload.log'), t);
    const r = await until('detached row with tail', async () => { const x = await row(t.taskId); return x && x.tail.length > 0 ? x : null; }, 12000);
    check('D: Background work lists it with the agent\'s description as its name', r.detached && r.name === 'Start the upload in the background', r);
    check('D: the hover says the command and that the agent does not track it', /^Command: nohup node upload\.mjs > upload\.log 2>&1\nStarted with & in a shell command/.test(r.hover ?? ''), r.hover);
    check('D: its log is tailed (last lines, as written)', r.tail.every((l) => /^step \d+\/12/.test(l)), r.tail);
    check('D: Stop is offered (IDX knows its process)', r.stop);
    await host.call('attention.dismiss', { sessionId: d.id });
    await openChat(other.id);
    const ended = await until('detached job ended', async () => { const m = (await msgs()).find((x) => x.id === job.id); return m?.parts[0]?.status === 'completed' ? m.parts[0] : null; }, 25000).catch(() => null);
    check('D: when its process is gone it is ended with the exit code unknown (never "Done")', ended?.exitUnknown === true, ended);
    const notice = (await msgs()).find((m) => m.id === `job-ended:${job.id}`)?.parts[0];
    check('D: the quiet row names the job and says the exit code is not known', notice?.title === 'Background job ended: Start the upload in the background' /* IDX-1495: the row is named by the agent's own description (the same name Background work lists), not the raw command */ && /exit code is not known/.test(notice?.detail ?? '') && notice?.tone === 'info', notice);
    check('D: the quiet New reply mark, not Needs you', (await attn(d))?.kind === 'done' && (await needsRow(d)) === null, await attn(d));
  });

  // IDX-1410 (owner, 25 Nov): View log handed `<id>.output` to macOS ("There is no application set to open the document"). It now opens the
  // job's log in Details, live while it runs. shell.openPath / openExternal / showItemInFolder are stubbed in main and RECORDED (nothing opens
  // on the screen). Pictures at the owner's window size (2576x1449) go to the folder given as the first argument, when there is one.
  await section('V', async () => {
    await run.main.eval(`(() => { const { shell } = process.mainModule.require('electron'); globalThis.__v = [];
      shell.openPath = async (p) => { globalThis.__v.push(['openPath', p]); return ''; }; shell.openExternal = async (u) => { globalThis.__v.push(['openExternal', u]); };
      shell.showItemInFolder = (p) => { globalThis.__v.push(['show', p]); }; return true; })()`);
    const opened = () => run.main.eval('globalThis.__v.slice()');
    const shots = process.argv[2] ?? null;
    if (shots) mkdirSync(shots, { recursive: true });
    const sized = async (w, h) => { await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`); await sleep(900); };
    const shot = async (name) => { if (shots) await M.shot(join(shots, name)); };
    const v = await chat();
    await openChat(v.id);
    await sized(2576, 1449);
    await send(v, '!bgjob 0 80');
    await calm(v);
    const id = await sdkTask(v);
    await until('job row with tail', async () => { const x = await row(id); return x && x.tail.length > 0 ? x : null; }, 12000);
    await shot('1-background-row-2576.png');
    const viewLog = `[...document.querySelectorAll('[data-bg-region] [data-bg-job="${id}"] button')].find((b) => b.textContent.trim() === 'View log')`;
    check('V: the running row offers View log', await M.eval(`!!${viewLog}`));
    await M.eval(`${viewLog}.click()`);
    // Settled: either the log view is up (new build) or an open was recorded (old build).
    await until('View log settled', async () => (await M.eval(`!!document.querySelector('[data-testid=job-log-view]')`)) || (await opened()).length > 0, 5000).catch(() => null);
    const after = await opened();
    check('V: View log hands nothing to another app (no openPath, no open in an editor)', after.filter(([k]) => k === 'openPath' || k === 'openExternal').length === 0, after);
    const read = () => M.eval(`(() => { const v = document.querySelector('[data-testid=job-log-view]'); if (!v) return null; return { status: v.getAttribute('data-status'), reason: v.getAttribute('data-reason'),
      lines: [...v.querySelectorAll('[data-line]')].map((e) => e.textContent.replace(/^\\d+/, '').replace(/\u200b/g, '')), live: !!v.querySelector('[data-job-log-live]'),
      path: v.querySelector('[data-job-log-path]')?.textContent ?? null, tab: document.querySelector('[data-details-tab="job:${id}"]')?.textContent ?? null }; })()`);
    const first1 = await until('log in Details', async () => { const r = await read(); return r && r.lines.length > 0 ? r : null; }, 8000).catch(() => null);
    await shot('2-after-view-log-2576.png');
    check('V: the log opens in Details, inside IDX, with the job\'s own lines', !!first1 && first1.lines.every((l) => /step \d+\/80/.test(l)), first1);
    check('V: it is the job\'s own .output file in the scratch folder, named on the tab', !!first1 && /\.output$/.test(first1.path ?? '') && /^Log · /.test(first1.tab ?? ''), first1 && { path: first1.path, tab: first1.tab });
    check('V: it says Live while the job runs', first1?.live === true, first1);
    const grown = await until('log grows live', async () => { const r = await read(); return r && first1 && r.lines.length > first1.lines.length ? r : null; }, 6000).catch(() => null);
    check('V: new lines arrive while it runs (live tail)', !!grown, { before: first1?.lines.length, after: grown?.lines.length });
    await shot('3-live-log-later-2576.png');
    await M.eval(`[...document.querySelectorAll('[data-testid=job-log-view] button')].find((b) => /Finder|folder/.test(b.textContent))?.click()`);
    await sleep(500);
    const shown = (await opened()).filter(([k]) => k === 'show');
    check('V: Reveal in Finder is the secondary way out (showItemInFolder, never openPath)', shown.length === 1 && /\.output$/.test(shown[0][1]) && (await opened()).every(([k]) => k !== 'openPath'), await opened());
    const done = await until('job finished', async () => { const r = await read(); return r && r.status === 'completed' ? r : null; }, 50000).catch(() => null);
    check('V: when it finishes the log stays, complete, and Live goes', !!done && done.live === false && done.lines.some((l) => /step 80\/80/.test(l)), done && { status: done.status, last: done.lines.at(-1), live: done.live });
    await shot('4-finished-log-2576.png');
    for (const [w, h] of [[1440, 900], [3840, 2160]]) { await sized(w, h); await shot(`5-finished-log-${w}.png`); }
    await sized(1440, 960);
  });

  await section('E', async () => {
    const e = await chat();
    await openChat(e.id);
    await send(e, '!detach 120');
    await calm(e);
    const job = await until('detached job row stored', async () => (await host.call('session.messages', { id: e.id, limit: 200 })).messages.find((m) => m.id.startsWith('job:')) ?? null, 10000);
    const t = job.parts[0];
    await until('row', () => row(t.taskId), 10000);
    await M.eval(`[...document.querySelectorAll('[data-bg-job="${t.taskId}"] button')].find((b) => /^Stop /.test(b.getAttribute('aria-label') ?? '')).click()`);
    await sleep(300);
    await M.eval(`[...document.querySelectorAll('[data-bg-job="${t.taskId}"] button')].find((b) => b.innerText.trim() === 'Stop' && !/^Stop /.test(b.getAttribute('aria-label') ?? ''))?.click()`); // the confirm's Stop, not the row's own Stop
    const gone = await until('process gone', () => { try { process.kill(t.pid, 0); return false; } catch { return true; } }, 8000).catch(() => false);
    check('E: Stop (after the inline confirm) ends that job\'s process', gone, t.pid);
    const after = (await host.call('session.messages', { id: e.id, limit: 200 })).messages.find((m) => m.id === job.id)?.parts[0];
    check('E: the job reads stopped by you', after?.status === 'stopped' && after?.error === 'Stopped by you', after);
    check('E: the row is gone', (await until('row gone', async () => (await row(t.taskId)) === null, 5000).catch(() => false)) === true);
  });

  // IDX-566 (written without a Mac run): the background-job record (always on), and the quiet row of a finished job
  // carries the last lines of its log. The restart cases (same process watched again, reused pid, gone) are unit-tested in
  // apps/host/test/background-jobs-survive.test.ts; a relaunch walk belongs to the integrator's run.
  await section('G', async () => {
    const g = await chat();
    await openChat(g.id);
    await send(g, '!detach 3');
    await calm(g);
    const msgs = async () => (await host.call('session.messages', { id: g.id, limit: 200 })).messages;
    const job = await until('detached job row stored', async () => (await msgs()).find((m) => m.id.startsWith('job:')) ?? null, 10000);
    const notice = await until('ended row', async () => (await msgs()).find((x) => x.id === `job-ended:${job.id}`)?.parts[0] ?? null, 25000).catch(() => null);
    check('G: the quiet row also shows the last lines of the job\'s log', /Last output: .*step \d+\/3/.test(notice?.detail ?? ''), notice);
  });

  await section('F', async () => {
    const dayStart = new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate()).getTime();
    const ins = await host.call('time.insights', { from: dayStart - 86_400_000, to: dayStart + 2 * 86_400_000 });
    const by = (kind, outcome) => ins.jobs.filter((j) => j.kind === kind && j.outcome === outcome);
    check('F: the history holds both SDK jobs that completed (A, C), the failed one (B), the detached one that ended (D) and the stopped one (E)', by('sdk', 'completed').length >= 2 && by('sdk', 'failed').length >= 1 && by('detached', 'ended').length >= 1 && by('detached', 'stopped').length >= 1, ins.jobs.map((j) => [j.kind, j.outcome]));
    check('F: every job ended carries start, end and its chat, and none is a sub-agent', ins.jobs.every((j) => j.end !== null && j.end >= j.start && j.sessionId && j.taskType !== 'local_agent'), ins.jobs);
    await M.eval(`window.__idxTest.setState({ view: 'activity', activityRegion: 'time' }); true`);
    await until('time region', () => M.eval(`!!document.querySelector('[data-testid=activity-time]')`), 15000);
    await M.eval(`document.querySelector('[data-fold=activity-time-details] button[aria-expanded=false]')?.click()`);
    await until('history fold', () => M.eval(`!!document.querySelector('[data-fold=activity-time-history] button')`), 8000);
    await M.eval(`document.querySelector('[data-fold=activity-time-history] button[aria-expanded=false]')?.click()`);
    const card = await until('jobs card', () => M.eval(`document.querySelectorAll('[data-diag=jobs] [data-job]').length`), 15000).catch(() => 0);
    check('F: Settings > Diagnostics > Background jobs lists them (newest first)', card >= 5, card);
    const text = await M.eval(`document.querySelector('[data-diag=jobs]')?.innerText ?? ''`);
    check('F: outcomes read in plain words', /Completed/.test(text) && /Failed/.test(text) && /Stopped/.test(text) && /Ended/.test(text), text.slice(0, 400));
  });

  await section('G', async () => {
    // IDX-758: one minute (the floor) of silence is not enough while the job is using the processor.
    await M.eval(`window.__idxTest.prefs.getState().update({ stuckJobMinutes: 1 })`);
    const g = await chat();
    // Section F left the window on Settings, which has no chat rows.
    await M.eval(`window.__idxTest.setState({ view: 'chat', activeProjectId: ${JSON.stringify(project.id)}, activeSessionByProject: { ${JSON.stringify(project.id)}: ${JSON.stringify(g.id)} } }); true`);
    await sleep(600);
    await send(g, '!cpu');
    await calm(g);
    const msgs = async () => (await host.call('session.messages', { id: g.id, limit: 200 })).messages;
    const jobs = await until('two cpu jobs stored', async () => {
      const rows = (await msgs()).filter((m) => m.id.startsWith('job:') && m.parts[0]?.status === 'running');
      return rows.length >= 2 ? rows : null;
    }, 15000);
    const byName = (desc) => jobs.find((m) => m.parts[0].description.includes(desc))?.parts[0];
    const spin = byName('cpu-spin');
    const quiet = byName('cpu-sleep');
    check('G: both jobs are watched by pid', spin?.pid > 0 && quiet?.pid > 0, { spin: spin?.pid, quiet: quiet?.pid });
    const sampled = await until('processor samples', async () => {
      const s = await row(spin.taskId);
      const q = await row(quiet.taskId);
      if (!s?.cpu || !q?.cpu) return null;
      return { s, q };
    }, 20000).catch(() => null);
    check('G: the spinning job is using the processor and the waiting job is near zero', sampled && Number(sampled.s.cpu) > 1 && Number(sampled.q.cpu) <= 1, sampled);
    check('G: neither is Possibly stuck in the first moments', sampled && !sampled.s.stuck && !sampled.q.stuck, sampled);
    const later = await until('quiet job flagged', async () => {
      const s = await row(spin.taskId);
      const q = await row(quiet.taskId);
      return q?.stuck ? { s, q } : null;
    }, 90000).catch(() => null);
    check('G: the waiting job is Possibly stuck after a minute of silence and ~0 processor use', !!later?.q.stuck, later?.q);
    check('G: the spinning job stays quiet', later && !later.s.stuck && Number(later.s.cpu) > 1, later?.s);
    for (const pid of [spin?.pid, quiet?.pid]) { try { process.kill(pid, 'SIGTERM'); } catch { /* already gone */ } }
  });
} catch (e) {
  check('script ran to the end', false, String(e.stack ?? e).slice(0, 600));
} finally {
  host?.close();
  await run?.close().catch(() => undefined);
  const stray = killLeftovers(DIR);
  check('no process left behind', stray.length === 0, stray.map((r) => r.command.slice(0, 120)));
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}
