#!/usr/bin/env node
// IDX-159 Dock menu check (live, hidden, scratch): run after `pnpm build`.
//
//   node scripts/live/dock-menu-test.mjs [outDir]
//
// The Dock's UI cannot be captured, so this reads the menu main builds (test hook `__idxWindows.dockRows()`) on a
// hidden scratch IDX Dev (fresh data dir and HOME, fake driver, mock keychain) and clicks rows through the same handler:
//   1. groups and order: Needs you (N) → Pinned → Recent → actions, separators between, Yantra row present;
//   2. live: a chat asking a permission appears under Waiting; a pinned project moves from Recent to Pinned;
//   3. the ONE open rule: a project row opens it once (again = same window, never a copy); ⌥-click on a project open
//      nowhere opens a new window;
//   4. window titles: "IDX" main window, the project name for a project window, numbered when duplicated.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hold, hostRpc, launch, log, productWindowTitle, results, sleep, until, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-dock-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-dock-scratch-'));
const YANTRA = join(DIR, 'yantra');
mkdirSync(YANTRA, { recursive: true });
writeFileSync(join(YANTRA, 'library.json'), '{"projects":[]}');
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
const labels = (rows) => rows.map((r) => (r.kind === 'separator' ? '—' : r.label));

let run;
try {
  run = await launch(DIR, PORTS, { IDX_YANTRA_DIR: YANTRA });
  const main = run.main;
  await until('first window', async () => (await main.eval('__idxWindows.list()'))[0]);
  const host = await hostRpc(DIR);
  const mk = async (name) => { const path = join(DIR, 'projects', name); mkdirSync(path, { recursive: true }); return host.call('project.create', { path }); };
  const alpha = await mk('alpha');
  const beta = await mk('beta');
  const gamma = await mk('gamma');
  await host.call('project.open', { id: beta.id });
  await host.call('project.setPinned', { id: gamma.id, pinned: true });
  const s1 = await host.call('session.create', { projectId: alpha.id, kind: 'claude', profileId: 'personal' });
  // IDX-219: smart approvals (IDX-179) answer SAFE requests for an unfocused chat at once (`pnpm test` is one), so the chat
  // would never wait. A SERIOUS command is never auto-answered: it stays under "Needs you" until a person decides.
  await host.call('session.send', { id: s1.id, input: { text: '!permission sudo rm -rf node_modules', attachments: [] } });
  await host.call('session.rename', { id: s1.id, title: 'Run the tests' }).catch(() => null);

  const rows = await until('dock menu with waiting + pinned', async () => {
    const r = await main.eval('__idxWindows.dockRows()');
    const l = r ? labels(r) : [];
    return l.includes('Needs you (1)') && l.includes('Pinned') ? r : null;
  }, 15000);
  const l = labels(rows);
  log(`dock menu: ${JSON.stringify(l)}`);
  const at = (x) => l.indexOf(x);
  check('groups in order: Waiting → Pinned → Recent → actions, separated', at('Needs you (1)') === 0 && at('Pinned') > at('Needs you (1)') && at('Recent') > at('Pinned') && at('New Chat') > at('Recent')
    && l[at('Pinned') - 1] === '—' && l[at('Recent') - 1] === '—' && l[at('New Chat') - 1] === '—', l);
  check('waiting row names the project and is a session click', /^alpha — /.test(l[1] ?? '') && rows[1].action?.type === 'session' && rows[1].action.sessionId === s1.id, rows[1]);
  check('pinned holds gamma only; recent never repeats it', l.slice(at('Pinned') + 1, at('Recent') - 1).join() === 'gamma' && !l.slice(at('Recent')).includes('gamma'), l);
  check('actions: New Chat, New Sandbox, Search…, New Window, Add Projects from Yantra…', ['New Chat', 'New Sandbox', 'Search…', 'New Window', 'Add Projects from Yantra…'].every((x) => l.includes(x)), l);
  check('no paths, every label short', rows.every((r) => r.kind === 'separator' || (!r.label.includes(DIR) && r.label.length <= 40)), l);

  // Live update: unpin gamma → it moves to Recent, Pinned goes away.
  await host.call('project.setPinned', { id: gamma.id, pinned: false });
  const after = await until('dock menu updated after unpin', async () => { const r = labels(await main.eval('__idxWindows.dockRows()')); return r.includes('Pinned') ? null : r; }, 8000).catch(() => null);
  check('live: unpinning updates the menu (no Pinned group, gamma under Recent)', !!after && after.slice(after.indexOf('Recent')).includes('gamma'), after);

  // The ONE open rule.
  const idxOf = async (label) => labels(await main.eval('__idxWindows.dockRows()')).indexOf(label);
  const wins0 = await main.eval('__idxWindows.list()');
  await main.eval(`__idxWindows.dockClick(${await idxOf('beta')}, false)`);
  await hold('no copy after the first click', async () => (await main.eval('__idxWindows.list()')).length === wins0.length, 1500);
  const wins1 = await main.eval('__idxWindows.list()');
  await main.eval(`__idxWindows.dockClick(${await idxOf('beta')}, false)`);
  await hold('no copy after the second click', async () => (await main.eval('__idxWindows.list()')).length === wins1.length, 1500);
  const wins2 = await main.eval('__idxWindows.list()');
  check('open rule: a project row opens it (in the main window), clicking again never makes a copy', wins1.length === wins0.length && wins2.length === wins1.length, { before: wins0.length, after1: wins1.length, after2: wins2.length });
  await main.eval(`__idxWindows.dockClick(${await idxOf('gamma')}, true)`);
  const wins3 = await until('⌥-click new window', async () => { const w = await main.eval('__idxWindows.list()'); return w.length > wins2.length ? w : null; }, 8000).catch(() => null);
  check('⌥-click on a project open nowhere opens it in a new window', !!wins3, wins3?.length);

  // Titles.
  const titles = await until('window titles', async () => {
    const list = await Promise.all((await main.eval('__idxWindows.list()')).map((w) => main.eval(`__idxWindows.title(${JSON.stringify(w.id)})`)));
    const ready = list.length > 1 && list.some((t) => /gamma$/.test(productWindowTitle(t)));
    return ready ? list : null;
  }, 8000).catch(async () => Promise.all((await main.eval('__idxWindows.list()')).map((w) => main.eval(`__idxWindows.title(${JSON.stringify(w.id)})`))));
  log(`window titles: ${JSON.stringify(titles)}`);
  // IDX-577 (PR #368): the title carries the GLOBAL waiting count ("(1) beta") on purpose, the same number as the Needs you rail, so the name is checked with the optional count in front.
  const named = (name) => titles.some((t) => new RegExp(`^(\\(\\d+\\) )?${name}$`).test(productWindowTitle(t)));
  check('window titles are meaningful and unique (project names, with the optional global "(n) " count, never Untitled)', named('beta') && named('gamma') && new Set(titles).size === titles.length && !titles.some((t) => /untitled/i.test(t ?? '')), titles);
} catch (err) {
  check('run completed', false, String(err?.stack ?? err));
} finally {
  if (run) await run.close();
  writeFileSync(join(OUT, 'dock-menu.json'), JSON.stringify(list, null, 2));
  const failed = list.filter((c) => !c.ok);
  log(`${list.length - failed.length}/${list.length} passed → ${OUT}`);
  process.exit(failed.length === 0 ? 0 : 1);
}
