#!/usr/bin/env node
// Try it N ways live check (IDX-597): run before a release that touches Labs "Try it N ways", worktrees (`laneWorkspace`) or the compare dialog, after `pnpm build`.
//
//   node scripts/live/compare-check.mjs [outDir]      (pnpm live:compare; run it as scripts/live/live-lock.sh compare pnpm live:compare)
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; never the user's data or screen). Host RPC for the flow, one window for the dialog.
//   - Off (the shipped state): compare.list says disabled and compare.start is refused, no worktree is made;
//   - On, code mode, 3 runs: three worktrees under <data>/try-n-ways on one base commit, three branches idx/try-…, three chats, the project folder and its
//     branch untouched; each chat works in its own worktree (cwdFor);
//   - research mode: no worktree, plan-mode chats;
//   - keep one: the others are archived; discard a copy: unsaved work is committed to its branch first, the worktree goes, the branch stays;
//   - the dialog opens from ⌘K "Try it N ways…" (only while the switch is on) and shows one column per run with "Not reported" for what the fake driver does not report.
// Not run in CI (needs a Mac with Electron). Pictures go to outDir.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostRpc, launch, log, rendererFor, results, sleep, until, livePorts } from './lib.mjs';

const OUT = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? join(tmpdir(), 'idx-compare-shots');
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-compare-scratch-')));
const HOME = join(DIR, 'home');
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { check, list } = results();
const LAB = 'chats.try-n-ways';
const GENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
const git = (cwd, args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-C', cwd, ...args], { env: GENV, encoding: 'utf8' });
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
  const row = (await host.call('labs.get')).features.find((f) => f.id === LAB);
  check('the Try it N ways switch is registered and ships On', row?.ships === 'on', row);
  await host.call('labs.set', { id: LAB, state: 'off' });
  const project = await host.call('project.create', { path: proj });
  const lanes = (n) => Array.from({ length: n }, () => ({}));
  check('Off: compare.list is disabled', (await host.call('compare.list', { projectId: project.id })).enabled === false, null);
  const refused = await host.call('compare.start', { projectId: project.id, task: 'x', mode: 'code', lanes: lanes(2) }).then(() => false, () => true);
  check('Off: compare.start is refused and makes no worktree', refused && !existsSync(join(DIR, 'try-n-ways')), null);

  await host.call('labs.set', { id: LAB, state: 'on' });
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
  const kept = await host.call('compare.keep', { id: r.id, n: 1 });
  check('keep one: the others are put away (archived chats), the kept run stays', kept.keptLane === 1 && kept.lanes.map((l) => l.state).join() === 'kept,archived,archived', kept.lanes.map((l) => l.state));
  const gone = await host.call('compare.discard', { id: r.id, n: 2 });
  check('discard a copy: worktree removed, unsaved work saved on its branch, branch kept', !existsSync(r.lanes[1].worktree) && git(proj, ['show', `${r.lanes[1].branch}:new.txt`]) === 'precious\n' && gone.lanes[1].state === 'discarded', null);

  const res = await host.call('compare.start', { projectId: project.id, task: 'Which database?', mode: 'research', lanes: lanes(2) });
  check('research mode: no worktree, no branch', res.lanes.every((l) => l.worktree === null && l.branch === null), res.lanes);

  host.close();
  await run.close(); run = undefined;

  // ---------- the window: ⌘K command and the dialog ----------
  run = await launch(DIR, PORTS);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
  const C = await rendererFor(PORTS, first.id);
  await until('shell', () => C.eval(`!!document.querySelector('nav[aria-label=Sidebar]')`), 30000);
  await sleep(1000);
  await C.eval(`window.__idxTest.actions.openProject?.(${JSON.stringify(project.id)})`).catch(() => undefined);
  await C.eval(`window.__idxTest.actions.setPaletteOpen(true)`);
  await sleep(400);
  const inPalette = await C.eval(`document.body.innerText.includes('Try it N ways')`);
  check('⌘K lists "Try it N ways…" while the switch is on and a project is in front', inPalette, null);
  await C.eval(`document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape'}))`);
  if (inPalette) {
    await C.eval(`window.__idxTest.actions.setPaletteOpen(true)`);
    await C.send('Input.insertText', { text: 'Try it N ways' });
    await sleep(300);
    await C.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await until('dialog', () => C.eval(`!!document.querySelector('[data-compare-start]')`), 10000)
      .then(async () => {
        check('the dialog opens with the start form and the earlier runs', await C.eval(`!!document.querySelector('[data-compare-list]') && document.querySelector('[data-compare-estimate]').innerText.includes('3 runs')`), null);
        await C.eval(`document.querySelector('[data-compare-run]').click()`);
        await until('columns', () => C.eval(`document.querySelectorAll('[data-compare-lane]').length >= 2`), 10000);
        check('the compare view has one column per run and says Not reported for a missing cost', await C.eval(`[...document.querySelectorAll('[data-lane-cost]')].every((e) => e.innerText === 'Not reported')`), null);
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
