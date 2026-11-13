#!/usr/bin/env node
// Found folders live check (IDX-725, IDX-706 phase 2): run before a release that touches the Projects page, Settings ▸ Labs or the folder walk, after `pnpm build`.
//
//   node scripts/live/found-folders-check.mjs [outDir]      (pnpm live:foundfolders; run it as scripts/live/live-lock.sh foundfolders pnpm live:foundfolders)
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; never the user's data or screen). The scratch HOME holds a dozen real git repos
// and folders: two clones of one repo, a repo with two linked worktrees, a plain project folder, a repo under node_modules and Library (never entered), a
// symlink loop, a 2000+ entry folder, one folder only a CLI remembers, and the CLIs' own history stores (Claude, Grok, Cursor, Gemini, Antigravity).
//   - Finished: no Labs row. A scan starts only when asked, never at startup.
//   - On: found.scan lists exactly the right folders (worktrees grouped under their repo, the duplicate clones flagged, the CLIs that touched each, the
//     already-added project left out) and every card is read;
//   - the Projects page shows the Found folders tab at 1440 and 3840 wide: 44 px rows, nothing overlapping or clipped, long text cut with hover text;
//   - Add as project makes a project through project.create, Ignore hides the row, Show in Finder is offered (not clicked: it would open Finder);
//   - The Found folders tab shows the roots / excludes / depth. A stored Off does not remove the tab.
//   - read-only: not one file, folder or git index in the scratch HOME's folders or in the CLIs' history stores changed.
// Pictures go to outDir.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hold, hostRpc, launch, log, rendererFor, results, skipIntro, sleep, until, livePorts } from './lib.mjs';

const OUT = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? join(tmpdir(), 'idx-foundfolders-shots');
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-foundfolders-scratch-')));
const HOME = join(DIR, 'home'); // launch() sets HOME to this
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
let run;
const LAB = 'projects.found-folders';
const GENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
const git = (cwd, args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-C', cwd, ...args], { env: GENV, encoding: 'utf8' });
const put = (p, text = 'x') => { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, text); };
const repo = (path, { remote, readme } = {}) => {
  mkdirSync(path, { recursive: true });
  git(path, ['init', '-q', '-b', 'main']);
  put(join(path, 'README.md'), readme ?? `# ${path.split('/').pop()}\n\nA fixture repo.\n`);
  git(path, ['add', '-A']); git(path, ['commit', '-q', '-m', 'first']);
  if (remote) git(path, ['remote', 'add', 'origin', remote]);
  return path;
};
const LONG = `hostile-${'n'.repeat(92)}`;

function seed() {
  mkdirSync(HOME, { recursive: true });
  const alpha = repo(join(HOME, 'code', 'alpha'), { remote: 'https://github.com/acme/alpha.git' });
  git(alpha, ['worktree', 'add', '-q', '-b', 'feat/one', join(HOME, 'code', 'alpha-wt1')]);
  git(alpha, ['worktree', 'add', '-q', '-b', 'feat/two', join(HOME, 'wt', 'alpha-feat')]);
  repo(join(HOME, 'code', 'beta'), { remote: 'https://github.com/acme/beta.git' });
  repo(join(HOME, 'old', 'beta-copy'), { remote: 'git@github.com:acme/beta.git' });
  repo(join(HOME, 'code', 'gamma'));
  repo(join(HOME, 'code', 'added-already'));
  repo(join(HOME, 'code', LONG), { readme: `# ${'H'.repeat(300)}\n\n${'U'.repeat(220)}\n` });
  put(join(HOME, 'notes', 'plain', 'package.json'), '{"name":"plain","description":"A plain project folder with no git"}');
  repo(join(HOME, 'node_modules', 'pkg'));
  repo(join(HOME, 'Library', 'Application Support', 'x'));
  symlinkSync(join(HOME, 'code'), join(HOME, 'code', 'loop'));
  symlinkSync(HOME, join(HOME, 'loop-to-home'));
  mkdirSync(join(HOME, 'huge'));
  for (let i = 0; i < 2100; i++) writeFileSync(join(HOME, 'huge', `f${i}`), '');
  mkdirSync(join(HOME, 'scratchy'));
  // the CLIs' own history stores (shapes: research/IDX-625/p0-capture.md)
  put(join(HOME, '.claude', 'projects', '-code-gamma', 's1.jsonl'), `${JSON.stringify({ type: 'user', cwd: join(HOME, 'code', 'gamma') })}\n`);
  put(join(HOME, '.claude', 'projects', '-code-alpha-src', 's1.jsonl'), `${JSON.stringify({ type: 'user', cwd: join(HOME, 'code', 'alpha', 'src') })}\n`);
  mkdirSync(join(HOME, 'code', 'alpha', 'src'), { recursive: true });
  mkdirSync(join(HOME, '.grok', 'sessions', encodeURIComponent(join(HOME, 'scratchy')), 'sess1'), { recursive: true });
  mkdirSync(join(HOME, '.grok', 'sessions', encodeURIComponent(join(HOME, 'code', 'gamma')), 'sess1'), { recursive: true });
  put(join(HOME, '.cursor', 'chats', createHash('md5').update(join(HOME, 'code', 'gamma')).digest('hex'), 'c1', 'meta.json'), JSON.stringify({ cwd: join(HOME, 'code', 'gamma') }));
  put(join(HOME, '.gemini', 'projects.json'), JSON.stringify({ projects: { [join(HOME, 'code', 'beta')]: 'beta' } }));
  put(join(HOME, '.gemini', 'tmp', 'beta', 'chats', 'session-1.jsonl'));
  put(join(HOME, '.gemini', 'antigravity-cli', 'cache', 'last_conversations.json'), JSON.stringify({ [join(HOME, 'old', 'beta-copy')]: 'conv1' }));
  put(join(HOME, '.gemini', 'antigravity-cli', 'conversations', 'conv1.db'));
}

/** Every file and folder with size and mtime (a git index included): the proof that a pass changes nothing. */
function snapshot(roots) {
  const out = [];
  const walk = (p) => {
    for (const e of readdirSync(p, { withFileTypes: true })) {
      const f = join(p, e.name);
      const st = statSync(f, { throwIfNoEntry: false });
      out.push(`${f}|${e.isSymbolicLink() ? 'link' : st?.size}|${Math.round(st?.mtimeMs ?? 0)}`);
      if (e.isDirectory()) walk(f);
    }
  };
  for (const r of roots) { try { walk(r); } catch { /* absent */ } }
  return out.sort();
}
const WATCHED = ['code', 'old', 'wt', 'notes', 'scratchy', 'node_modules', 'Library', 'huge', '.claude/projects', '.grok', '.cursor', '.gemini'].map((p) => join(HOME, p));

const open = async () => {
  run = await launch(DIR, PORTS);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
  const C = await rendererFor(PORTS, first.id);
  await until('shell', () => C.eval(`!!document.querySelector('[role=tablist]') || !!document.querySelector('nav[aria-label=Sidebar]')`), 30000);
  await skipIntro(C);
  await C.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined);
  return { first, C };
};

const ROWS = `(async () => {
  const tip = async (el) => { if (!el) return ''; el.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, relatedTarget: document.body })); await new Promise((r) => setTimeout(r, 700)); const text = document.querySelector('[role=tooltip]')?.textContent ?? ''; el.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: document.body })); await new Promise((r) => setTimeout(r, 40)); return text; };
  const out = {};
  for (const row of document.querySelectorAll('[data-found-row]')) {
    const about = row.querySelector('[data-found-about]');
    out[row.dataset.foundRow] = {
      text: row.innerText.replace(/\\s+/g, ' ').trim(),
      about: about?.innerText.replace(/\\s+/g, ' ').trim() ?? '',
      aboutHover: await tip(about),
      clis: row.querySelector('[data-found-clis]')?.getAttribute('data-found-clis') ?? '',
      flags: row.querySelector('[data-found-flags]')?.innerText ?? '',
      cut: [...row.querySelectorAll('[data-found-about] > *')].some((t) => t.scrollWidth > t.clientWidth + 1),
    };
  }
  return out;
})()`;
const ROW_AUDIT = `(() => {
  const out = [];
  for (const row of document.querySelectorAll('[data-found-row]')) {
    const rr = row.getBoundingClientRect(); const id = row.dataset.foundRow;
    if (Math.abs(rr.height - 44) > 1) out.push({ id, why: 'row height ' + rr.height });
    const cells = [...row.children].filter((c) => c.getBoundingClientRect().width > 0 && getComputedStyle(c).display !== 'none');
    for (let i = 0; i < cells.length; i++) {
      const r = cells[i].getBoundingClientRect();
      if (r.left < rr.left - 1 || r.right > rr.right + 1) out.push({ id, why: 'cell outside row', cell: i });
      if (i > 0 && r.left < cells[i - 1].getBoundingClientRect().right - 1) out.push({ id, why: 'cells overlap', cell: i });
    }
    const about = row.querySelector('[data-found-about]');
    if (about) for (const t of about.children) if (t.scrollWidth > t.clientWidth + 1 && !(t.getAttribute('title') || about.getAttribute('title') || t.getAttribute('aria-label') || about.getAttribute('aria-label'))) out.push({ id, why: 'ellipsis without hover text' });
    for (const b of row.querySelectorAll('button')) { const r = b.getBoundingClientRect(); if (r.width > 0 && (r.right > rr.right + 1 || r.left < rr.left - 1)) out.push({ id, why: 'button outside row' }); }
  }
  const d = document.documentElement; if (d.scrollWidth > d.clientWidth + 1) out.push({ why: 'page scrolls sideways' });
  return out;
})()`;

const rel = (p) => p.slice(HOME.length + 1);
let before = [];
try {
  seed();
  before = snapshot(WATCHED);

  // ---------- host: Off by default, never at startup, then On ----------
  run = await launch(DIR, PORTS);
  const host = await hostRpc(DIR);
  check('Found folders is finished: no Labs row', !(await host.call('labs.get')).features.some((f) => f.id === LAB));
  await host.call('labs.set', { id: LAB, state: 'off' });
  await host.call('project.create', { path: join(HOME, 'code', 'added-already') });
  const stayedQuiet = await hold('no scan by itself', async () => {
    const q = await host.call('found.list');
    return q.scan.running === false && q.scan.finishedAt === null && q.folders.length === 0;
  }, 2500);
  const quiet = await host.call('found.list');
  check('On, nobody asked: no pass starts by itself (never at start or on a switch)', stayedQuiet && quiet.scan.running === false && quiet.scan.finishedAt === null && quiet.folders.length === 0, quiet.scan);
  const t0 = Date.now();
  const started = await host.call('found.scan');
  check('found.scan answers at once (the pass runs in the background)', Date.now() - t0 < 1500 && started.enabled === true, { ms: Date.now() - t0 });
  const done = await until('pass finished and every card read', async () => { const r = await host.call('found.list'); return r.scan.finishedAt !== null && !r.scan.running && r.scan.reading === 0 && r.folders.every((f) => f.card.computedAt !== null) ? r : null; }, 240000, 1000);
  const tops = done.folders.map((f) => rel(f.path)).sort();
  check('the right folders: repos and project folders to level 4, the scratch/CLI-only one, minus excluded, hidden, huge, symlinked and already-added', JSON.stringify(tops) === JSON.stringify(['code/alpha', 'code/beta', 'code/gamma', `code/${LONG}`, 'notes/plain', 'old/beta-copy', 'scratchy'].sort()), tops);
  check('the pass says what it skipped: one huge folder, finished, not partial', done.scan.skippedHuge === 1 && done.scan.partial === false && done.scan.error === null, done.scan);
  const f = (p) => done.folders.find((x) => rel(x.path) === p);
  check('worktrees are grouped under their repo (both, with branches), never listed on their own', JSON.stringify(f('code/alpha').worktrees.map((w) => [rel(w.path), w.branch]).sort()) === JSON.stringify([['code/alpha-wt1', 'feat/one'], ['wt/alpha-feat', 'feat/two']]) && !tops.some((t) => t.includes('alpha-wt1') || t.includes('alpha-feat')), f('code/alpha').worktrees);
  check('the two clones of one repo each name the other', f('code/beta').duplicates.map((d) => rel(d.path)).join() === 'old/beta-copy' && f('old/beta-copy').duplicates.map((d) => rel(d.path)).join() === 'code/beta', { a: f('code/beta').duplicates, b: f('old/beta-copy').duplicates });
  check('CLIs that touched each folder come from their own stores (a CLI started in a subfolder counts for its repo)',
    f('code/gamma').clis.map((c) => c.cli).sort().join() === 'claude,cursor,grok' && f('code/alpha').clis.map((c) => c.cli).join() === 'claude' && f('code/beta').clis.map((c) => c.cli).join() === 'gemini' && f('old/beta-copy').clis.map((c) => c.cli).join() === 'antigravity' && f('scratchy').clis.map((c) => c.cli).join() === 'grok',
    done.folders.map((x) => [rel(x.path), x.clis.map((c) => c.cli)]));
  check('cards: description, remote, branch; the plain folder has no git; the CLI-only folder is a folder', f('code/alpha').card.description === 'alpha: A fixture repo' && f('code/alpha').card.remote === 'acme/alpha' && f('notes/plain').card.git === false && f('notes/plain').kind === 'folder' && f('scratchy').kind === 'folder', { alpha: f('code/alpha').card.description, plain: f('notes/plain').kind });
  const second = await host.call('found.scan');
  await until('second pass done', async () => { const r = await host.call('found.list'); return !r.scan.running && r.scan.reading === 0 && r.scan.finishedAt >= done.scan.finishedAt && r.scan.startedAt > done.scan.startedAt ? r : null; }, 240000, 1000);
  check('a second pass finds the same folders (symlink loops and repeats add nothing)', (await host.call('found.list')).folders.length === done.folders.length && second.enabled, null);
  const cfg = await host.call('found.config');
  check('settings: roots default to home, depth 4, the excludes are listed', cfg.isDefault && cfg.roots[0] === '~' && cfg.depth === 4 && cfg.excludes.includes('Library') && cfg.excludes.includes('node_modules'), cfg);
  host.close();
  await run.close(); run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);

  // ---------- the window ----------
  const { first, C } = await open();
  await until('shell state', () => C.eval(`!!window.__idxTest && Object.keys(window.__idxTest.getState().projects).length >= 1`), 30000);
  mkdirSync(OUT, { recursive: true });
  const shot = async (name) => writeFileSync(join(OUT, name), Buffer.from((await C.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  const viewport = async (w, h) => { await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${Math.min(w, 1600)},height:${Math.min(h, 1000)}})`); await C.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await sleep(800); };
  await C.eval(`window.__idxTest.actions.openProjects()`);
  await until('Add project', () => C.eval(`!!document.querySelector('[data-testid=projects-add]')`), 30000);
  await C.eval(`document.querySelector('[data-testid=projects-add]').click()`);
  await until('Found on this Mac', () => C.eval(`!!document.querySelector('[data-testid=projects-add-dialog]')`), 15000);
  check('Add project lists Found on this Mac, with the count from the cache', await until('found count', () => C.eval(`document.querySelectorAll('[data-found-row]').length >= 7 ? true : null`), 30000).catch(() => false), await C.eval(`document.querySelectorAll('[data-found-row]').length`));
  await until('found rows', () => C.eval(`document.querySelectorAll('[data-found-row]').length >= 7`), 60000);
  for (const [w, h] of [[1440, 900], [3840, 2160]]) {
    await viewport(w, h);
    await until(`rows at ${w}`, () => C.eval(`document.querySelectorAll('[data-found-row]').length >= 7`), 30000);
    const rows = await C.eval(ROWS);
    const bad = [];
    const alpha = rows[join(HOME, 'code', 'alpha')]; const copy = rows[join(HOME, 'old', 'beta-copy')]; const gamma = rows[join(HOME, 'code', 'gamma')];
    if (!alpha?.about.includes('alpha: A fixture repo')) bad.push({ why: 'alpha about', got: alpha?.about });
    if (!alpha?.flags.includes('2 worktrees')) bad.push({ why: 'alpha worktrees', got: alpha?.flags });
    if (!copy?.flags.includes('Same repo as')) bad.push({ why: 'copy flag', got: copy?.flags });
    if (gamma?.clis !== 'grok,cursor,claude' && gamma?.clis.split(',').sort().join() !== 'claude,cursor,grok') bad.push({ why: 'gamma clis', got: gamma?.clis });
    if (!Object.values(rows).every((r) => r.aboutHover)) bad.push({ why: 'a row without hover text' });
    check(`${w}: every row says what it is, flags worktrees and copies, and lists the CLIs`, bad.length === 0, bad.slice(0, 3));
    const lay = await C.eval(ROW_AUDIT);
    check(`${w}: rows stay 44 px, cells do not overlap or clip, long text is cut with hover text, no sideways scroll`, lay.length === 0, lay.slice(0, 4));
    const longRow = rows[join(HOME, 'code', LONG)];
    if (w < 3000) {
      const full = 'H'.repeat(300);
      const about = longRow?.about ?? '';
      const hover = longRow?.aboutHover ?? '';
      // The card stores a clipped heading. The row must not paint all 300 characters; hover keeps the stored heading, and a column that is narrower than that line cuts it.
      check(`${w}: the 300-character heading is cut (full text on hover)`, !about.includes(full) && hover.includes('H'.repeat(40)) && (longRow?.cut === true || about.length < full.length), { cut: longRow?.cut, about: about.length });
    }
    await shot(`found-${w}.png`);
  }
  // worktrees open under their repo
  await C.eval(`document.querySelector('[data-found-toggle="${join(HOME, 'code', 'alpha')}"]').click()`);
  await until('worktrees open', () => C.eval(`!!document.querySelector('[data-found-worktrees]')`), 5000);
  check('clicking the worktree count shows both worktrees under the repo, with their branches', await C.eval(`(() => { const t = document.querySelector('[data-found-worktrees]').innerText; return t.includes('feat/one') && t.includes('feat/two'); })()`), null);
  await shot('found-worktrees.png');
  check('Show in Finder is offered on every row (not clicked: it would open Finder)', await C.eval(`document.querySelectorAll('[data-found-reveal]').length === document.querySelectorAll('[data-found-row]').length`), null);
  // Ignore
  const scratchy = join(HOME, 'scratchy');
  await C.eval(`document.querySelector('[data-found-ignore="${scratchy}"]').click()`);
  await until('ignored row gone', () => C.eval(`!document.querySelector('[data-found-row="${scratchy}"]')`), 10000)
    .then(async () => check('Ignore hides the row and the page says how many are ignored', await C.eval(`!document.querySelector('[data-found-row="${scratchy}"]') && !!document.querySelector('[data-found-ignored]')`)))
    .catch((e) => check('Ignore hides the row and the page says how many are ignored', false, String(e)));
  check('the ignored count and Restore are shown', await C.eval(`!!document.querySelector('[data-found-ignored="1"] [data-found-restore]')`), null);
  await C.eval(`document.querySelector('[data-found-restore]').click()`);
  await until('restored', () => C.eval(`!!document.querySelector('[data-found-row="${scratchy}"]')`), 10000)
    .then(async () => check('Restore brings it back', await C.eval(`!!document.querySelector('[data-found-row="${scratchy}"]')`)))
    .catch((e) => check('Restore brings it back', false, String(e)));
  // Add as project
  const gammaPath = join(HOME, 'code', 'gamma');
  await C.eval(`document.querySelector('[data-found-add="${gammaPath}"]').click()`);
  await until('project made', () => C.eval(`Object.values(window.__idxTest.getState().projects).some((p) => p.path === ${JSON.stringify(gammaPath)})`), 15000)
    .then(async () => check('Add as project makes the project (the same project.create as Add folder)', await C.eval(`Object.values(window.__idxTest.getState().projects).some((p) => p.path === ${JSON.stringify(gammaPath)})`)))
    .catch((e) => check('Add as project makes the project (the same project.create as Add folder)', false, String(e)));
  await until('row gone after add', () => C.eval(`!document.querySelector('[data-found-row="${gammaPath}"]')`), 15000)
    .then(async () => check('the added folder leaves the Found list', await C.eval(`!document.querySelector('[data-found-row="${gammaPath}"]')`)))
    .catch((e) => check('the added folder leaves the Found list', false, String(e)));
  await until('found settings', () => C.eval(`!!document.querySelector('[data-found-roots]')`), 15000)
    .then(async () => {
      await C.eval(`[...document.querySelectorAll('button')].find((b) => /^Edit list/.test(b.innerText.trim()))?.click()`);
      check('the Found folders tab shows the roots, excludes and depth', await C.eval(`document.querySelector('[data-found-roots]').value === '~' && document.querySelector('[data-found-excludes]').value.includes('node_modules') && document.querySelector('[data-found-depth]').value === '4'`), null);
      await shot('found-settings.png');
    })
    .catch((e) => check('the Found folders tab shows the roots, excludes and depth', false, String(e)));
  const host2 = await hostRpc(DIR);
  await host2.call('labs.set', { id: LAB, state: 'off' });
  check('a stored Off keeps the Found list', await C.eval(`document.querySelectorAll('[data-found-row]').length >= 1`));
  const still = await host2.call('found.list');
  check('a stored Off still answers the list', still.enabled === true, still);
  host2.close();
  await run.close(); run = undefined;

  // ---------- read-only proof ----------
  const after = snapshot(WATCHED);
  const diff = after.filter((x) => !before.includes(x)).concat(before.filter((x) => !after.includes(x)));
  check('read-only: no file or folder in any scratch folder or CLI history store changed, appeared or vanished (git indexes included)', diff.length === 0, diff.slice(0, 5));
  log(`pictures in ${OUT}`);
} catch (err) {
  check('script ran to the end', false, String(err.stack ?? err).slice(0, 600));
} finally {
  await run?.close().catch(() => undefined);
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}
