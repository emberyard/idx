#!/usr/bin/env node
// Try it N ways live check (IDX-597): run before a release that touches Labs "Try it N ways", worktrees (`laneWorkspace`) or the compare dialog, after `pnpm build`.
//
//   node scripts/live/compare-check.mjs [outDir]      (pnpm live:compare; run it as scripts/live/live-lock.sh compare pnpm live:compare)
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; never the user's data or screen). Host RPC for the flow, one window for the dialog.
//   - Finished: no Labs row. compare.list stays enabled after a stored Off.
//   - On, code mode, 3 runs: three worktrees under <data>/try-n-ways on one base commit, three branches idx/try-…, three chats, the project folder and its
//     branch untouched; each chat works in its own worktree (cwdFor);
//   - research mode: no worktree, plan-mode chats;
//   - keep one: the others are archived; discard a copy: unsaved work is committed to its branch first, the worktree goes, the branch stays;
//   - the dialog opens from ⌘K "Try several ways" and, after Start, the try page has one column per run and never says "Not reported".
// Not run in CI (needs a Mac with Electron). Pictures go to outDir.
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { protocolModule } from './protocol-import.mjs';
import { ROOT, hostRpc, launch, log, rendererFor, results, skipIntro, sleep, until, livePorts } from './lib.mjs';

const OUT = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? join(tmpdir(), 'idx-compare-shots');
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-compare-scratch-')));
const HOME = join(DIR, 'home');
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { check, list } = results();
const LAB = 'chats.try-n-ways';
const GENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
const git = (cwd, args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-C', cwd, ...args], { env: GENV, encoding: 'utf8' });
const { WORKTREE_TASK } = await protocolModule('config-worktree');
let run;

try {
  const proj = join(HOME, 'code', 'trial');
  mkdirSync(proj, { recursive: true });
  git(proj, ['init', '-q', '-b', 'main']);
  writeFileSync(join(proj, 'a.txt'), 'one\n');
  git(proj, ['add', '-A']); git(proj, ['commit', '-q', '-m', 'first']);
  mkdirSync(OUT, { recursive: true });

  run = await launch(DIR, PORTS);
  const host = await hostRpc(DIR);
  check('Try it N ways is finished: no Labs row', !(await host.call('labs.get')).features.some((f) => f.id === LAB));
  await host.call('labs.set', { id: LAB, state: 'off' });
  const project = await host.call('project.create', { path: proj });
  const lanes = (n) => Array.from({ length: n }, () => ({}));
  check('a stored Off leaves compare.list enabled', (await host.call('compare.list', { projectId: project.id })).enabled === true, null);
  const base = git(proj, ['rev-parse', 'HEAD']).trim();
  const r = await host.call('compare.start', { projectId: project.id, task: 'Add a flag', mode: 'code', lanes: lanes(3), testCommand: 'true' });
  check('code mode: three lanes, each with its own worktree on the base commit and a branch idx/try-…', r.lanes.length === 3 && r.baseSha === base && r.lanes.every((l) => l.worktree && l.branch?.startsWith('idx/try-') && git(l.worktree, ['rev-parse', 'HEAD']).trim() === base), r.lanes.map((l) => l.worktree));
  check('the project folder and its branch are untouched', git(proj, ['rev-parse', '--abbrev-ref', 'HEAD']).trim() === 'main' && git(proj, ['status', '--porcelain']).trim() === '', null);
  const listed = await host.call('session.list', { projectId: project.id });
  const chats = r.lanes.map((l) => listed.find((s) => s.id === l.sessionId) ?? null);
  check('each lane is an ordinary chat in the project', chats.every((c) => c && c.projectId === project.id), chats.map((c) => c?.title));
  writeFileSync(join(r.lanes[1].worktree, 'new.txt'), 'precious\n');
  const tests = await host.call('compare.runTests', { id: r.id, n: 1 });
  check('Run tests runs the command in that copy and reports passed', tests.lanes[0].tests.state === 'passed', tests.lanes[0].tests);
  // IDX-1433 (IDX-1286, #1274): Keep brings the chosen copy into the project folder with a merge, and refuses on a protected branch (main) with every copy left as it was.
  // So the check first proves that refusal, then moves the project to a work branch (the folder stays untouched: nothing was merged) and keeps for real.
  const refused = await host.call('compare.keep', { id: r.id, n: 1 }).then(() => null, (e) => String(e?.message ?? e));
  check('keep on a protected branch (main) is refused in words and leaves every copy', refused !== null && refused.includes(WORKTREE_TASK.bring.protectedTarget('main')) && r.lanes.every((l) => existsSync(l.worktree)), refused);
  git(proj, ['switch', '-q', '-c', 'work']);
  const kept = await host.call('compare.keep', { id: r.id, n: 1 });
  // IDX-1433 (IDX-1286, #1274): the other runs are stopped and their copies removed (state `discarded`, branches kept), not archived chats.
  check('keep one: the others are stopped and their copies removed, the kept run stays', kept.keptLane === 1 && kept.lanes.map((l) => l.state).join() === 'kept,discarded,discarded', kept.lanes.map((l) => l.state));
  const gone = await host.call('compare.discard', { id: r.id, n: 2 });
  check('discard a copy: worktree removed, unsaved work saved on its branch, branch kept', !existsSync(r.lanes[1].worktree) && git(proj, ['show', `${r.lanes[1].branch}:new.txt`]) === 'precious\n' && gone.lanes[1].state === 'discarded', null);

  const res = await host.call('compare.start', { projectId: project.id, task: 'Which database?', mode: 'research', lanes: lanes(2) });
  check('research mode: no worktree, no branch', res.lanes.every((l) => l.worktree === null && l.branch === null), res.lanes);

  host.close();
  await run.close(); run = undefined;

  // ---------- the window: ⌘K command and the dialog ----------
  // IDX-1433: the window's Start button waits on the Claude readiness notice (IDX-1436: no Claude on this Mac = held with a Sign in / install path), so give the presence probe a fake `claude`; the lanes still run on the fake driver.
  mkdirSync(join(DIR, 'bin'), { recursive: true });
  writeFileSync(join(DIR, 'bin', 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-sdk.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
  chmodSync(join(DIR, 'bin', 'claude'), 0o755);
  run = await launch(DIR, PORTS, { IDX_CLAUDE_PATH: join(DIR, 'bin', 'claude') });
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
  const C = await rendererFor(PORTS, first.id);
  await until('shell', () => C.eval(`!!document.querySelector('nav[aria-label=Sidebar]')`), 30000);
  await skipIntro(C);
  await C.eval(`window.__idxTest.actions.openProject?.(${JSON.stringify(project.id)})`).catch(() => undefined);
  await C.eval(`window.__idxTest.actions.setPaletteOpen(true)`);
  // IDX-1538: the palette opens on a short start; the command shows once its name is typed.
  await sleep(300);
  await C.send('Input.insertText', { text: 'Try several ways' });
  const inPalette = await until('Try several ways is listed', () => C.eval(`document.body.innerText.includes('Try several ways') ? true : null`), 4000).catch(() => false);
  check('⌘K lists "Try several ways" while a project is in front', inPalette === true, null);
  if (inPalette) {
    // IDX-1538: the typed name is still in the box and the command is the first row, so Enter runs it.
    await until('filter applied', () => C.eval(`document.body.innerText.includes('Try several ways') ? true : null`), 4000);
    await C.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await until('dialog', () => C.eval(`!!document.querySelector('[data-compare-task]')`), 10000)
      .then(async () => {
        check('the dialog opens with the task and the usage line', await C.eval(`!!document.querySelector('[data-compare-task]') && /Uses about \\d+×/.test(document.body.innerText)`), null);
        // IDX-1433: the dialog's Start stays off until the task is written (the old dialog started with the seeded one); type it like a person.
        // The default runs are one per agent the host lists; the scratch host has no Codex or Cursor driver ("No driver registered for codex sessions"). Drop Codex and point the
        // Cursor run at Claude's first model through the row's own model menu, so two Claude runs start.
        await C.eval(`(() => { const rows = [...document.querySelectorAll('[role=dialog] [data-compare-agent]')]; const codex = rows.find((b) => /Codex/.test(b.getAttribute('aria-label') || '')); codex?.parentElement?.querySelector('button[aria-label="Remove"]')?.click(); })()`);
        await sleep(300);
        await C.eval(`[...document.querySelectorAll('[role=dialog] [data-compare-agent]')].find((b) => /Cursor/.test(b.getAttribute('aria-label') || ''))?.click()`);
        await until('model menu', () => C.eval(`!!document.querySelector('[role=menu] [role^=menuitem]')`), 4000);
        await C.eval(`document.querySelector('[role=menu] [role^=menuitem]')?.click()`);
        await sleep(400);
        await C.eval(`document.querySelector('[data-compare-task]')?.focus()`);
        await C.send('Input.insertText', { text: 'Add a flag to the CLI' });
        await until('Start is on', () => C.eval(`[...document.querySelectorAll('button[type=submit]')].some((b) => /^Start \\d+ runs$/.test((b.innerText || '').trim()) && !b.disabled)`), 4000);
        await C.eval(`[...document.querySelectorAll('button[type=submit]')].find((b) => /^Start \\d+ runs$/.test((b.innerText || '').trim()))?.click()`);
        await until('columns', () => C.eval(`document.querySelectorAll('[data-try-lane]').length >= 2`), 10000);
        check('the try page has one column per run and never says Not reported', await C.eval(`document.querySelectorAll('[data-try-lane]').length >= 2 && !document.body.innerText.includes('Not reported')`), null);
        const shot = await C.send('Page.captureScreenshot', { format: 'png' });
        writeFileSync(join(OUT, 'compare-view.png'), Buffer.from(shot.data, 'base64'));
      })
      .catch((e) => check('the dialog opens', false, String(e)));
  }
  log(`pictures in ${OUT}`);
} catch (err) {
  check('script ran to the end', false, String(err.stack ?? err).slice(0, 600));
} finally {
  await run?.close().catch(() => undefined);
  const failed = list.filter((x) => !x.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}
