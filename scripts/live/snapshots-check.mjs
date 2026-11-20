#!/usr/bin/env node
// Turn snapshots live check (IDX-625 P1): run before a release that touches turn snapshots, cwdFor, Rewind or the Labs row, after `pnpm build`.
//
//   scripts/live/live-lock.sh snapshots pnpm live:snapshots [outDir]
//
// Hidden scratch IDX Dev (scratch data dir and HOME, CDP only; never the user's data or screen). A fake `gemini` (ACP) that
// changes files with NO tool event and NO hook (`!write`, like a shell command), so only the shadow store can see it:
//   Labs ▸ Turn snapshots Limited to the project -> turn 1 (no change) -> turn 2 writes notes.md and new.md ->
//   the store sits in IDX's data folder and the project folder holds only the user's files -> Rewind panel on prompt 2 lists
//   both files -> Restore asks once more -> notes.md is v1 again and new.md is gone -> the chat records it -> Undo puts
//   turn 2's files back -> Labs Off: the panel no longer offers it, nothing deleted.
// Exit 0 only when every check passes.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hold, hostRpc, launch, log, rendererFor, results, sleep, until, openProject, revealChatRow, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-snapshots-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-snapshots-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();

const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
const install = (name, src) => {
  const body = readFileSync(join(ROOT, 'scripts/live', src), 'utf8').replace(/^#!.*\n/, '');
  writeFileSync(join(BIN, name), `#!${process.execPath}\n${body}`);
  chmodSync(join(BIN, name), 0o755);
};
install('claude', 'fake-claude-sdk.mjs'); // never used for a chat here; it answers the start-up probes so no real CLI is ever run
install('gemini', 'fake-gemini-acp.mjs');
const GEMINI_LOG = join(DIR, 'fake-gemini.jsonl');
writeFileSync(GEMINI_LOG, '');
const ENV = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: join(DIR, 'fake-claude.jsonl'), IDX_GEMINI_PATH: join(BIN, 'gemini'), GEMINI_API_KEY: 'fake-key-never-sent', FAKE_GEMINI_LOG: GEMINI_LOG, FAKE_CLI_MB: '20' };
const LAB = 'files.turn-snapshots';

/** Every entry under `dir`, recursive and sorted. */
const listing = (dir, prefix = '') => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const rel = prefix ? `${prefix}/${e.name}` : e.name;
  return e.isDirectory() ? [rel, ...listing(join(dir, e.name), rel)] : [rel];
}).sort();
const jsonl = (f) => (existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

let run;
try {
  run = await launch(DIR, PORTS, ENV);
  const host = await hostRpc(DIR);
  const path = join(DIR, 'projects', 'alpha');
  mkdirSync(path, { recursive: true });
  const notes = join(path, 'notes.md');
  writeFileSync(notes, 'v1\n');
  const alpha = await host.call('project.create', { path });
  const lab = await host.call('labs.set', { id: LAB, state: 'limited', projects: [alpha.id] });
  check('Labs row exists, ships On, now limited to this project', lab.features.some((f) => f.id === LAB && f.ships === 'on' && f.state === 'limited' && f.projects.includes(alpha.id)), lab.features.map((f) => f.id));

  const s = await host.call('session.create', { projectId: alpha.id, kind: 'gemini', profileId: 'gemini', permissionMode: 'ask' });
  const settled = (n) => until(`turn ${n} done`, async () => {
    const m = await host.call('session.messages', { id: s.id, limit: 200 });
    const st = (await host.call('session.list', { projectId: alpha.id })).find((x) => x.id === s.id)?.status;
    return m.messages.filter((x) => x.role === 'assistant').length >= n && st !== 'working' ? m : null;
  }, 30_000);
  await host.call('session.send', { id: s.id, input: { text: 'look around' } });
  await settled(1);
  // A real turn takes seconds; this fake answers in milliseconds, so wait for turn 1's end snapshot like a person would.
  const storeDir = join(DIR, 'data', 'snapshots', `${alpha.id}.git`);
  await until('turn 1 end snapshot', () => (jsonl(join(storeDir, 'idx', 'snapshots.jsonl')).some((x) => x.reason === 'turn-end') ? true : null), 30_000);
  await host.call('session.send', { id: s.id, input: { text: '!write notes.md v2\n; new.md fresh' } });
  await settled(2);
  const wrote = jsonl(GEMINI_LOG).filter((e) => e.event === 'write').map((e) => e.file);
  check('setup: the fake CLI changed notes.md and wrote new.md with no tool event', readFileSync(notes, 'utf8') === 'v2\n' && existsSync(join(path, 'new.md')) && wrote.length === 2, { wrote, notes: readFileSync(notes, 'utf8') });
  const store = join(DIR, 'data', 'snapshots', `${alpha.id}.git`);
  const entries = await until('turn-end snapshots', () => { const e = jsonl(join(store, 'idx', 'snapshots.jsonl')); return e.filter((x) => x.reason === 'turn-end').length >= 2 ? e : null; }, 20_000).catch(() => jsonl(join(store, 'idx', 'snapshots.jsonl')));
  check('the store is in IDX\'s data folder and took start + end snapshots of both turns', existsSync(join(store, 'HEAD')) && entries.filter((x) => x.reason === 'turn-end').length >= 2 && entries.some((x) => x.reason === 'turn-start'), entries.map((x) => x.reason));
  check('the project folder holds only the user\'s files (no .git, nothing of IDX\'s)', JSON.stringify(listing(path)) === JSON.stringify(['new.md', 'notes.md']), listing(path));

  writeFileSync(join(OUT, 'records-before-ui.json'), JSON.stringify({ entries: jsonl(join(store, 'idx', 'snapshots.jsonl')), turns: jsonl(join(store, 'idx', 'turns.jsonl')), users: (await host.call('session.messages', { id: s.id, limit: 200 })).messages.filter((m) => m.role === 'user').map((m) => m.id) }, null, 2));
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const C = await rendererFor(PORTS, first.id);
  await openProject(C, alpha.id);
  await C.eval(`window.__idxTest.setState({ view: 'chat' })`);
  await revealChatRow(C, s.id);
  await until('prompt rows', () => C.eval(`document.querySelectorAll('[data-prompt-id]').length === 2`), 10000);
  const users = (await host.call('session.messages', { id: s.id, limit: 200 })).messages.filter((m) => m.role === 'user');
  const target = users[1].id;
  const q = (sel) => C.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return e ? e.innerText.replace(/\\s+/g, ' ').trim() : null; })()`);
  // R3-37: Rewind left the prompt row. The message's … menu is "Restore to here".
  const openPanel = async () => {
    await C.eval(`document.querySelector('[data-prompt-id="${target}"] [aria-label="Message actions"]').click()`);
    await until('message actions', () => C.eval(`!!document.querySelector('[role=menu]')`), 5000);
    await C.eval(`[...document.querySelectorAll('[role=menuitem]')].find((el) => el.innerText.replace(/\\s+/g, ' ').trim().startsWith('Restore to here')).click()`);
    await until('panel', () => C.eval(`!!document.querySelector('[data-testid=rewind-panel]')`), 10000);
  };

  // 1. The panel lists what a restore would change
  await openPanel();
  const files = await until('snapshot files', () => q('[data-testid=snapshot-files]'), 15000).catch(() => null);
  check('Rewind panel (Gemini chat) lists the files the snapshot restore would change', /notes\.md/.test(files ?? '') && /new\.md/.test(files ?? '') && /removed/.test(files ?? ''), files ?? await q('[data-testid=rewind-panel]'));

  // 2. Restore: a second press is needed; then the bytes are back and new.md is gone
  await C.eval(`document.querySelector('[data-testid=snapshot-restore]').click()`);
  await until('snapshot confirm', () => C.eval(`!!document.querySelector('[data-testid=snapshot-confirm]')`), 4000);
  check('restore asks once more before touching files', readFileSync(notes, 'utf8') === 'v2\n' && await C.eval(`!!document.querySelector('[data-testid=snapshot-confirm]')`));
  await C.eval(`document.querySelector('[data-testid=snapshot-confirm]').click()`);
  const result = await until('restored', () => q('[data-testid=snapshot-result]'), 15000).catch(() => null);
  check('restore: notes.md is byte-for-byte v1 and new.md is gone', readFileSync(notes, 'utf8') === 'v1\n' && !existsSync(join(path, 'new.md')), { result, notes: readFileSync(notes, 'utf8') });
  check('restore: the folder still holds nothing of IDX\'s', JSON.stringify(listing(path)) === JSON.stringify(['notes.md']), listing(path));
  const note = await until('record', () => C.eval(`[...document.querySelectorAll('[data-notice=rewind]')].map((e) => e.innerText).join(' | ') || null`), 8000).catch(() => null);
  check('the chat records it ("Undid the reply …")', /Undid the reply/.test(note ?? ''), note);

  // 3. Undo puts turn 2's files back
  await C.eval(`document.querySelector('[data-testid=snapshot-undo]').click()`);
  const undone = await until('undone', () => (readFileSync(notes, 'utf8') === 'v2\n' && existsSync(join(path, 'new.md')) ? true : null), 15000).catch(() => false);
  check('undo: notes.md is v2 and new.md is back ("fresh")', undone && readFileSync(join(path, 'new.md'), 'utf8') === 'fresh', readFileSync(notes, 'utf8'));
  check('undo: the folder holds only the user\'s files', JSON.stringify(listing(path)) === JSON.stringify(['new.md', 'notes.md']), listing(path));
  await C.eval(`document.querySelector('[data-testid=rewind-panel]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
  await until('closed', () => C.eval(`!document.querySelector('[data-testid=rewind-panel]')`), 5000).catch(() => undefined);

  // 4. Labs Off: not offered any more, nothing deleted
  await host.call('labs.set', { id: LAB, state: 'off' });
  const snapFile = join(store, 'idx', 'snapshots.jsonl');
  const beforeOff = jsonl(snapFile).length;
  await hold('no snapshot lands after Labs Off', () => jsonl(snapFile).length === beforeOff, 1500);
  const keptCount = jsonl(snapFile).length;
  await openPanel();
  await until('panel body', () => C.eval(`!!document.querySelector('[data-testid=rewind-prompt]')`), 10000).catch(() => undefined);
  check('Labs Off: the panel no longer offers the snapshot restore', await hold('no snapshot section', () => C.eval(`!document.querySelector('[data-testid=snapshot-section]')`), 500));
  check('Labs Off keeps the store and takes no new snapshots', existsSync(join(store, 'HEAD')) && jsonl(join(store, 'idx', 'snapshots.jsonl')).length === keptCount);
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
