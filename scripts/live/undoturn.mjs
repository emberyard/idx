#!/usr/bin/env node
// Undo this turn + Why did this line change (IDX-684). NOT RUN when written (no Mac there): run it on the Mac before merge, after `pnpm build`.
//
//   scripts/live/live-lock.sh undoturn pnpm live:undoturn [outDir]
//
// Hidden scratch IDX Dev (scratch data dir and HOME, CDP + host RPC only; never the user's data or screen). A fake `gemini` (ACP)
// that changes files with NO tool event (`!write`), so only the shadow store sees it. The project is a real git repo (f.txt committed).
//   turn 2 writes a.md, b.md, c.md and changes f.txt -> turn 3 changes a.md again -> b.md is edited by hand ->
//   Rewind panel on prompt 2: Undo this turn lists all four files; a.md names turn 3, b.md says "by hand", c.md and f.txt are
//   offered; Show changes loads a diff; f.txt is left out with its box; Undo asks once more and puts back c.md only;
//   a.md / b.md / f.txt are untouched; the chat records it; "Undo the undo" gives c.md back. Then the host answers
//   `session.lineWhy` for f.txt: a line the turn changed -> turn 2 (with its message), an untouched line -> the real git commit
//   (author and summary), and nothing is written to the project's git or folder. Labs Off hides the panel and answers `off`.
// The Diff panel's click-a-line path needs a turn summary the fake Gemini does not produce; it is covered by DiffView.test.tsx.
// Exit 0 only when every check passes.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hostRpc, launch, log, rendererFor, results, sleep, until, untilGone, openProject, revealChatRow, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-undoturn-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-undoturn-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();

const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
const install = (name, src) => {
  const body = readFileSync(join(ROOT, 'scripts/live', src), 'utf8').replace(/^#!.*\n/, '');
  writeFileSync(join(BIN, name), `#!${process.execPath}\n${body}`);
  chmodSync(join(BIN, name), 0o755);
};
install('claude', 'fake-claude-sdk.mjs'); // answers the start-up probes only; no real CLI is ever run
install('gemini', 'fake-gemini-acp.mjs');
const GEMINI_LOG = join(DIR, 'fake-gemini.jsonl');
writeFileSync(GEMINI_LOG, '');
const ENV = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: join(DIR, 'fake-claude.jsonl'), IDX_GEMINI_PATH: join(BIN, 'gemini'), GEMINI_API_KEY: 'fake-key-never-sent', FAKE_GEMINI_LOG: GEMINI_LOG, FAKE_CLI_MB: '20' };
const LAB = 'files.turn-snapshots';
const listing = (dir) => readdirSync(dir).sort();
const jsonl = (f) => (existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-c', 'user.name=Real Person', '-c', 'user.email=real@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
};

let run;
try {
  run = await launch(DIR, PORTS, ENV);
  const host = await hostRpc(DIR);
  // Ticket 625 ships a copy per chat. This check is about the project folder the turns are given.
  await host.call('labs.set', { id: 'chats.worktree-per-task', state: 'off' });
  const path = join(DIR, 'projects', 'alpha');
  mkdirSync(path, { recursive: true });
  git(path, 'init', '-q');
  writeFileSync(join(path, 'f.txt'), 'one\ntwo\nthree\nfour\n');
  git(path, 'add', '.');
  git(path, 'commit', '-q', '-m', 'Add the first file');
  const head = git(path, 'rev-parse', 'HEAD');
  const alpha = await host.call('project.create', { path });
  await host.call('labs.set', { id: LAB, state: 'on' });

  const s = await host.call('session.create', { projectId: alpha.id, kind: 'gemini', profileId: 'gemini', permissionMode: 'ask' });
  const store = join(DIR, 'data', 'snapshots', `${alpha.id}.git`);
  const ends = () => jsonl(join(store, 'idx', 'snapshots.jsonl')).filter((x) => x.reason === 'turn-end').length;
  const turn = async (text, n) => {
    await host.call('session.send', { id: s.id, input: { text } });
    await until(`turn ${n} answered`, async () => {
      const m = await host.call('session.messages', { id: s.id, limit: 200 });
      const st = (await host.call('session.list', { projectId: alpha.id })).find((x) => x.id === s.id)?.status;
      return m.messages.filter((x) => x.role === 'assistant').length >= n && st !== 'working' ? m : null;
    }, 30_000);
    await until(`turn ${n} end snapshot`, () => (ends() >= n ? true : null), 30_000);
  };
  await turn('look around', 1);
  await turn('!write a.md A1; b.md B1; c.md C1; f.txt one\nTWO\nthree\nfour\n', 2);
  await turn('!write a.md A2', 3);
  writeFileSync(join(path, 'b.md'), 'by hand');
  check('setup: three turns ran and the hookless writes landed', readFileSync(join(path, 'a.md'), 'utf8') === 'A2' && readFileSync(join(path, 'c.md'), 'utf8') === 'C1' && readFileSync(join(path, 'f.txt'), 'utf8').includes('TWO'), listing(path));

  const users = (await host.call('session.messages', { id: s.id, limit: 200 })).messages.filter((m) => m.role === 'user');
  const target = users[1].id;

  // ---- Why did this line change (host answers; read-only) ----
  const why = (side, line) => host.call('session.lineWhy', { id: s.id, messageId: target, path: 'f.txt', side, line });
  const l2 = await why('new', 2);
  check('why: a line the turn changed names that turn, its message and the time', l2.kind === 'turn' && l2.turn?.number === 2 && l2.turn.messageId === target && /a\.md A1/.test(l2.turn.prompt), l2);
  const l1 = await why('new', 1);
  check('why: a line older than the snapshots is answered by the project\'s own git (author, summary)', l1.kind === 'committed' && l1.commit?.author === 'Real Person' && l1.commit.summary === 'Add the first file', l1);
  const l2old = await why('old', 2);
  check('why: the old side of a changed line is the committed line', l2old.kind === 'committed', l2old);
  check('why: nothing was written to the project\'s git or folder', git(path, 'rev-parse', 'HEAD') === head && !/^\?\? \.|index/.test(git(path, 'status', '--porcelain')) && JSON.stringify(listing(path)) === JSON.stringify(['.git', 'a.md', 'b.md', 'c.md', 'f.txt']), listing(path));

  // ---- Undo this turn in the Rewind panel ----
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const C = await rendererFor(PORTS, first.id);
  await openProject(C, alpha.id);
  // The project in front is This project: its chats are not under a data-project-row.
  await revealChatRow(C, s.id);
  await until('prompt rows', () => C.eval(`document.querySelectorAll('[data-prompt-id]').length === 3`), 10000);
  const q = (sel) => C.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return e ? e.innerText.replace(/\\s+/g, ' ').trim() : null; })()`);
  await C.eval(`document.querySelector('[data-prompt-id="${target}"] [data-testid=prompt-menu]')?.click()`);
  await until('Restore to here', () => C.eval(`!![...document.querySelectorAll('[role=menuitem]')].find((m) => /Restore to here/.test(m.textContent || ''))`), 8000);
  await C.eval(`[...document.querySelectorAll('[role=menuitem]')].find((m) => /Restore to here/.test(m.textContent || ''))?.click()`);
  await until('panel', () => C.eval(`!!document.querySelector('[data-testid=rewind-panel]')`), 10000);
  await until('snapshot files', () => q('[data-testid=snapshot-files]'), 15000);
  const rows = await C.eval(`[...document.querySelectorAll('[data-testid=snapshot-file]')].map((r) => ({ status: r.dataset.status, text: r.innerText.replace(/\\s+/g, ' ').trim() }))`);
  const row = (name) => rows.find((r) => r.text.startsWith(name));
  check('undo: every file the turn changed is listed (4)', rows.length === 4, rows);
  check('undo: a.md says a later reply changed it again (reply 3)', row('a.md')?.status === 'changed' && /reply 3/i.test(row('a.md').text), row('a.md'));
  check('undo: b.md says it was changed by hand or another tool', row('b.md')?.status === 'changed' && /by hand/.test(row('b.md').text), row('b.md'));
  check('undo: c.md and f.txt are offered', row('c.md')?.status === 'ready' && row('f.txt')?.status === 'ready', rows);
  await C.eval(`[...document.querySelectorAll('[data-testid=snapshot-file]')].find((r) => r.innerText.startsWith('f.txt')).querySelector('[data-testid=snapshot-show-diff]').click()`);
  const diff = await until('file diff', () => q('[data-testid=snapshot-diff]'), 10000).catch(() => null);
  check('undo: Show changes loads the file\'s diff (the turn\'s change turned around)', /TWO|two/.test(diff ?? ''), diff);
  await C.eval(`[...document.querySelectorAll('[data-testid=snapshot-file]')].find((r) => r.innerText.startsWith('f.txt')).querySelector('[data-testid=snapshot-pick]').click()`); // leave f.txt out
  await C.eval(`document.querySelector('[data-testid=snapshot-restore]').click()`);
  await until('confirm counts one file', async () => (/1 file/.test(await q('[data-testid=snapshot-confirm]') ?? '') ? true : null), 4000);
  check('undo: asks once more before touching files, and counts only the chosen file', existsSync(join(path, 'c.md')) && /1 file/.test(await q('[data-testid=snapshot-confirm]') ?? ''), await q('[data-testid=snapshot-confirm]'));
  await C.eval(`document.querySelector('[data-testid=snapshot-confirm]').click()`);
  const result = await until('undone', () => q('[data-testid=snapshot-result]'), 15000).catch(() => null);
  check('undo: c.md is gone; a.md, b.md and f.txt are exactly as they were', !existsSync(join(path, 'c.md')) && readFileSync(join(path, 'a.md'), 'utf8') === 'A2' && readFileSync(join(path, 'b.md'), 'utf8') === 'by hand' && readFileSync(join(path, 'f.txt'), 'utf8').includes('TWO'), { result, listing: listing(path) });
  const note = await until('record', () => C.eval(`[...document.querySelectorAll('[data-notice=rewind]')].map((e) => e.innerText).join(' | ') || null`), 8000).catch(() => null);
  check('undo: the chat records it', /Undid the reply/.test(note ?? ''), note);
  check('undo: the pre-undo state is kept as a snapshot', jsonl(join(store, 'idx', 'snapshots.jsonl')).some((x) => x.reason === 'before-restore') && jsonl(join(store, 'idx', 'snapshots.jsonl')).some((x) => x.reason === 'after-restore'));

  // ---- the undo is itself undoable ----
  await C.eval(`document.querySelector('[data-testid=snapshot-undo]').click()`);
  await until('undone undo', () => (existsSync(join(path, 'c.md')) ? true : null), 15000).catch(() => false);
  check('undo the undo: c.md is back', existsSync(join(path, 'c.md')) && readFileSync(join(path, 'c.md'), 'utf8') === 'C1', listing(path));
  check('the project folder holds only the user\'s files (and its own .git)', JSON.stringify(listing(path)) === JSON.stringify(['.git', 'a.md', 'b.md', 'c.md', 'f.txt']), listing(path));

  // ---- Labs Off ----
  await C.eval(`document.querySelector('[data-testid=rewind-panel]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
  await host.call('labs.set', { id: LAB, state: 'off' });
  await until('line why off', async () => (await why('new', 2)).kind === 'off' ? true : null, 8000).catch(() => null);
  const off = await why('new', 2);
  check('Labs Off: lineWhy answers off', off.kind === 'off', off);
  await C.eval(`document.querySelector('[data-prompt-id="${target}"] [data-testid=prompt-menu]')?.click()`);
  await until('Restore to here', () => C.eval(`!![...document.querySelectorAll('[role=menuitem]')].find((m) => /Restore to here/.test(m.textContent || ''))`), 8000);
  await C.eval(`[...document.querySelectorAll('[role=menuitem]')].find((m) => /Restore to here/.test(m.textContent || ''))?.click()`);
  await until('panel body', () => C.eval(`!!document.querySelector('[data-testid=rewind-prompt]')`), 10000).catch(() => undefined);
  await untilGone('undo offer', () => C.eval(`document.querySelector('[data-testid=snapshot-section]')`));
  check('Labs Off: the panel no longer offers Undo this turn', !(await C.eval(`!!document.querySelector('[data-testid=snapshot-section]')`)));
  writeFileSync(join(OUT, 'snapshots.json'), JSON.stringify({ entries: jsonl(join(store, 'idx', 'snapshots.jsonl')), turns: jsonl(join(store, 'idx', 'turns.jsonl')) }, null, 2));
  host.close();
} catch (err) {
  check('script ran to the end', false, String(err.stack ?? err).slice(0, 600));
} finally {
  await run?.close().catch(() => undefined);
  const failed = list.filter((r) => !r.ok);
  writeFileSync(join(OUT, 'results.json'), JSON.stringify(list, null, 2));
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}
