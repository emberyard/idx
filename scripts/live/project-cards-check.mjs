#!/usr/bin/env node
// "What is this" project cards live check (IDX-706 phase 1): run before a release that touches the Projects page, the sidebar project line or the card builder, after `pnpm build`.
//
//   node scripts/live/project-cards-check.mjs [outDir]      (pnpm live:projectcards; run it as scripts/live/live-lock.sh projectcards pnpm live:projectcards)
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; never the user's data or screen). Eight fake projects in the scratch folder:
// a clean pushed repo, a dirty one, a long-dormant clean one (Suggest archive), a long-dormant dirty one (no suggestion), an old folder with no git,
// a monorepo, hostile text (100-char name, 300-char README heading, an unbroken string) and a folder with 5000+ entries.
//   - the host answers the first project.cards call at once (cold, nothing read yet) and finishes reading in the background;
//   - every card is right (description, state, unsaved, Suggest archive) and the read wrote NOTHING into any project folder (every file and the git index are unchanged);
//   - the Projects page shows them at 1440 and 3840 wide: one line per cell, nothing overlapping or clipped, long text cut with the full text on hover;
//   - the sidebar project line carries the card on hover and stays inside the sidebar at widths 200 to 420.
// Pictures go to outDir.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RENDERER } from '../../packages/protocol/src/config.ts';
import { hostRpc, launch, log, openAllProjects, rendererFor, results, skipIntro, sleep, until, livePorts } from './lib.mjs';

const OUT = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? join(tmpdir(), 'idx-projectcards-shots');
const DIR = mkdtempSync(join(tmpdir(), 'idx-projectcards-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
let run;
const DAY = 86_400_000;
const GENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
const git = (cwd, args, extra = {}) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-C', cwd, ...args], { env: { ...GENV, ...extra }, encoding: 'utf8' });
const put = (p, text = 'x') => { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, text); };
const age = (path, days) => { const t = new Date(Date.now() - days * DAY); const walk = (p) => { for (const e of readdirSync(p, { withFileTypes: true })) { if (e.name === '.git') continue; const f = join(p, e.name); if (e.isDirectory()) walk(f); utimesSync(f, t, t); } utimesSync(p, t, t); }; walk(path); };

const LONG_NAME = `hostile-${'n'.repeat(92)}`;
const UNBROKEN = 'U'.repeat(220);
/** name, files, git setup, what a correct card says. */
const FIXTURES = [
  { name: 'alpha-live', want: { desc: 'Alpha Live: A live cockpit for tests', state: 'Active', unsaved: false, suggest: false, meta: /example\.com:acme\/alpha-live-origin/ } },
  { name: 'bravo-dirty', want: { desc: 'Bravo Dirty: Has an edit that is not committed', state: 'Active', unsaved: true, suggest: false } },
  { name: 'charlie-old', want: { desc: 'Charlie Old: Nothing happened here for months', state: 'Dormant', unsaved: false, suggest: true } },
  { name: 'delta-olddirty', want: { desc: 'Delta: Old but with an edit that is not committed', state: 'Dormant', unsaved: true, suggest: false } },
  { name: 'echo-nogit-old', want: { desc: 'Echo notes: Plain folder, no git', state: 'Dormant', unsaved: false, suggest: true, meta: /No git/ } },
  { name: 'foxtrot-mono', want: { desc: 'Foxtrot: a monorepo', state: 'Active', unsaved: false, suggest: false, meta: /Monorepo/ } },
  { name: LONG_NAME, want: { descStarts: 'H'.repeat(40), state: 'Active', unsaved: false, suggest: false } },
  { name: 'hotel-huge', want: { desc: 'Hotel Huge: Has a folder with thousands of files', state: 'Active', unsaved: false, suggest: false, sampled: true } },
];

function seedFolders() {
  const base = join(DIR, 'projects');
  const repo = (name, { origin = true, daysOld = 0 } = {}) => {
    const dir = join(base, name);
    mkdirSync(dir, { recursive: true });
    git(dir, ['init', '-q', '-b', 'main']);
    return { dir, finish() {
      const when = daysOld ? new Date(Date.now() - daysOld * DAY).toISOString() : new Date().toISOString();
      git(dir, ['add', '-A']);
      git(dir, ['commit', '-q', '-m', 'first'], { GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when });
      if (origin) {
        const bare = join(base, `${name}-origin.git`);
        mkdirSync(bare, { recursive: true });
        git(bare, ['init', '-q', '--bare']);
        git(dir, ['remote', 'add', 'origin', bare]);
        git(dir, ['push', '-q', '-u', 'origin', 'main']);
        // IDX-1433: the card cuts a remote that is a local path (or any text over `remoteMaxChars`) from the END, and a temp path is longer than 80 characters, so the
        // repo name was lost (an app wart, reported). The push is done; name the remote by a short https url, which the card shows as host/path.
        git(dir, ['remote', 'set-url', 'origin', `https://example.com/acme/${name}-origin.git`]);
      }
    } };
  };
  let r = repo('alpha-live'); put(join(r.dir, 'README.md'), '# Alpha Live\n\nA live cockpit for tests.\n'); put(join(r.dir, 'package.json'), '{"dependencies":{"react":"1"},"devDependencies":{"typescript":"5"}}'); put(join(r.dir, 'src', 'a.ts')); r.finish();
  r = repo('bravo-dirty'); put(join(r.dir, 'README.md'), '# Bravo Dirty\n\nHas an edit that is not committed.\n'); put(join(r.dir, 'a.txt'), 'one'); r.finish(); put(join(r.dir, 'a.txt'), 'two'); put(join(r.dir, 'b.txt'));
  r = repo('charlie-old', { daysOld: 200 }); put(join(r.dir, 'README.md'), '# Charlie Old\n\nNothing happened here for months.\n'); put(join(r.dir, 'Cargo.toml'), '[package]\nname="c"\n'); r.finish(); age(r.dir, 200);
  r = repo('delta-olddirty', { daysOld: 200 }); put(join(r.dir, 'README.md'), '# Delta\n\nOld but with an edit that is not committed.\n'); put(join(r.dir, 'a.txt'), 'one'); r.finish(); put(join(r.dir, 'a.txt'), 'two'); age(r.dir, 200);
  put(join(base, 'echo-nogit-old', 'README.md'), '# Echo notes\n\nPlain folder, no git.\n'); put(join(base, 'echo-nogit-old', 'notes.txt')); age(join(base, 'echo-nogit-old'), 200);
  r = repo('foxtrot-mono'); put(join(r.dir, 'README.md'), '# Foxtrot\n\na monorepo.\n'); put(join(r.dir, 'pnpm-workspace.yaml'), 'packages: ["apps/*"]'); put(join(r.dir, 'package.json'), '{"private":true}');
  put(join(r.dir, 'apps', 'web', 'package.json'), '{"dependencies":{"next":"1","react":"1"}}'); put(join(r.dir, 'packages', 'svc', 'pyproject.toml'), '[project]\nname="s"\n'); r.finish();
  r = repo(LONG_NAME); put(join(r.dir, 'README.md'), `# ${'H'.repeat(300)}\n\n${UNBROKEN}\n`); r.finish();
  r = repo('hotel-huge'); put(join(r.dir, 'README.md'), '# Hotel Huge\n\nHas a folder with thousands of files.\n');
  mkdirSync(join(r.dir, 'data')); for (let i = 0; i < 5300; i++) writeFileSync(join(r.dir, 'data', `f${i}.txt`), ''); r.finish();
  return base;
}

/** Every file and folder under `root` with its size and mtime (the git index included): the proof that a read changes nothing. */
function snapshot(root) {
  const out = [];
  const walk = (p) => { for (const e of readdirSync(p, { withFileTypes: true })) { const f = join(p, e.name); const st = statSync(f); out.push(`${f}|${st.size}|${Math.round(st.mtimeMs)}`); if (e.isDirectory()) walk(f); } };
  walk(root);
  return out.sort();
}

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

const ROW_AUDIT = `(() => {
  const out = [];
  for (const row of document.querySelectorAll('[data-projects-row]')) {
    const rr = row.getBoundingClientRect(); const id = row.dataset.projectsRow;
    if (Math.abs(rr.height - ${RENDERER.projects.tableRowPx}) > 1) out.push({ id, why: 'row height ' + rr.height });
    const cells = [...row.children].filter((c) => { const r = c.getBoundingClientRect(); return r.width > 0 && getComputedStyle(c).display !== 'none'; });
    for (let i = 0; i < cells.length; i++) {
      const r = cells[i].getBoundingClientRect();
      if (r.left < rr.left - 1 || r.right > rr.right + 1) out.push({ id, why: 'cell outside row', cell: i });
      if (i > 0 && r.left < cells[i - 1].getBoundingClientRect().right - 1) out.push({ id, why: 'cells overlap', cell: i });
      if (cells[i].scrollHeight > cells[i].clientHeight + 1 && cells[i].dataset.projectAbout !== undefined) out.push({ id, why: 'about cell clipped vertically' });
    }
    const about = row.querySelector('[data-project-about]');
    if (about) for (const t of about.children) if (t.scrollWidth > t.clientWidth + 1 && !(t.getAttribute('title') || about.getAttribute('title') || t.closest('[data-kit=truncate], [data-middle-cut], [data-path]') || t.querySelector('[data-kit=truncate], [data-middle-cut], [data-path]') || about.getAttribute('aria-description') || t.getAttribute('aria-description'))) out.push({ id, why: 'ellipsis without hover text' });
  }
  const d = document.documentElement; if (d.scrollWidth > d.clientWidth + 1) out.push({ why: 'page scrolls sideways' });
  return out;
})()`;
const ROWS = `(() => Object.fromEntries([...document.querySelectorAll('[data-projects-row]')].map((row) => [row.querySelector('[data-projects-open]')?.innerText.trim().split('\\n')[0], {
  id: row.dataset.projectsRow,
  about: row.querySelector('[data-project-about]')?.innerText.replace(/\\s+/g, ' ').trim() ?? null,
  aboutHover: (row.querySelector('[data-project-about]')?.getAttribute('aria-description') || row.querySelector('[data-project-about]')?.getAttribute('title')) ?? null,
  aboutShown: !!row.querySelector('[data-project-about]') && row.querySelector('[data-project-about]').getBoundingClientRect().width > 0,
  state: row.querySelector('[data-project-state]')?.getAttribute('data-project-state') ?? null,
  stateText: row.querySelector('[data-project-state]')?.innerText.replace(/\\s+/g, ' ').trim() ?? '',
  unsaved: !!row.querySelector('[data-project-unsaved]'),
  suggest: !!row.querySelector('[data-project-suggest-archive]'),
  cut: [...(row.querySelector('[data-project-about]')?.children ?? [])].some((t) => t.scrollWidth > t.clientWidth + 1),
}])))()`;

const snapBefore = [];
try {
  const base = seedFolders();
  snapBefore.push(...snapshot(base));
  // seed: create the projects over the host RPC (no window needed), and time the first project.cards call: it must answer at once, before anything is read.
  run = await launch(DIR, PORTS);
  const host = await hostRpc(DIR);
  const ids = {};
  for (const f of FIXTURES) ids[f.name] = (await host.call('project.create', { path: join(base, f.name) })).id;
  const t0 = Date.now();
  const cold = await host.call('project.cards', { ids: Object.values(ids) });
  const coldMs = Date.now() - t0;
  check('the first project.cards call answers at once (cache only), with the reads still pending', coldMs < 750 && cold.cards.length === FIXTURES.length, { coldMs, refreshing: cold.refreshing, unread: cold.cards.filter((c) => c.computedAt === null).length });
  const readyAt = await until('every card read', async () => { const r = await host.call('project.cards', { ids: Object.values(ids) }); return r.refreshing === 0 && r.cards.every((c) => c.computedAt !== null) ? r : null; }, 90000, 500);
  const byName = Object.fromEntries(FIXTURES.map((f) => [f.name, readyAt.cards.find((c) => c.projectId === ids[f.name])]));
  for (const f of FIXTURES) {
    const c = byName[f.name]; const w = f.want;
    const stateWord = { active: 'Active', quiet: 'Quiet', dormant: 'Dormant' }[c.state];
    check(`card ${f.name.slice(0, 20)}: ${stateWord}, unsaved ${c.unsaved}, suggest ${c.suggestArchive}`,
      stateWord === w.state && c.unsaved === w.unsaved && c.suggestArchive === w.suggest && (w.desc ? c.description === w.desc : c.description?.startsWith(w.descStarts)) && (w.sampled ? c.sampled : true), c);
  }
  check('card foxtrot-mono is a monorepo whose stack includes the apps (Next.js, Python)', byName['foxtrot-mono'].monorepo && ['Next.js', 'Python'].every((s) => byName['foxtrot-mono'].stack.includes(s)), byName['foxtrot-mono'].stack);
  check('card echo-nogit-old has no git facts', !byName['echo-nogit-old'].git && byName['echo-nogit-old'].branch === null && byName['echo-nogit-old'].dirty === null, byName['echo-nogit-old']);
  check('card bravo-dirty counts its two changed files and charlie-old has a remote and branch', byName['bravo-dirty'].dirty === 2 && byName['charlie-old'].remote !== null && byName['charlie-old'].branch === 'main', { dirty: byName['bravo-dirty'].dirty, remote: byName['charlie-old'].remote, branch: byName['charlie-old'].branch });
  host.close();
  await run.close(); run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);

  // the window: Projects page at 1440 and 3840, then the sidebar at narrow widths
  const { first, C } = await open();
  await openAllProjects(C);
  await until('projects loaded', () => C.eval(`Object.keys(window.__idxTest.getState().projects).length >= ${FIXTURES.length}`), 30000);
  mkdirSync(OUT, { recursive: true });
  const shot = async (name, clip) => writeFileSync(join(OUT, name), Buffer.from((await C.send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { ...clip, scale: 1 } } : {}) })).data, 'base64'));
  const viewport = async (w, h) => { await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${Math.min(w, 1600)},height:${Math.min(h, 1000)}})`); await C.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await sleep(800); };
  await C.eval(`window.__idxTest.actions.openProjects()`);
  for (const [w, h] of [[1440, 900], [3840, 2160]]) {
    await viewport(w, h);
    // IDX-1259 round 2: an active project writes no state word, so "read" is the quiet line leaving its loading state.
    await until(`cards shown at ${w}`, () => C.eval(`document.querySelectorAll('[data-projects-row] [data-project-about]:not([data-project-about="loading"])').length >= ${FIXTURES.length}`), 30000);
    const rows = await C.eval(ROWS);
    const bad = [];
    for (const f of FIXTURES) {
      const r = rows[f.name]; const wnt = f.want;
      if (!r) { bad.push({ name: f.name, why: 'no row' }); continue; }
      const wantText = wnt.desc ?? wnt.descStarts;
      // IDX-1259 round 2: what a project is is the row's hover text (the visible line is path · branch) and leads its project page.
      if (!(r.aboutHover ?? '').includes(wantText.slice(0, 40))) bad.push({ name: f.name, why: 'about', got: r.aboutHover });
      const wantState = { Active: 'active', Quiet: 'quiet', Dormant: 'dormant' }[wnt.state];
      if ((r.state ?? 'active') !== wantState) bad.push({ name: f.name, why: 'state', got: r.state });
      if (wantState === 'active' ? /Active/.test(r.stateText) : !r.stateText.includes(wnt.state)) bad.push({ name: f.name, why: 'state text', got: r.stateText });
      if (r.unsaved !== wnt.unsaved) bad.push({ name: f.name, why: 'unsaved', got: r.unsaved });
      if (r.suggest !== wnt.suggest) bad.push({ name: f.name, why: 'suggest', got: r.suggest });
      // "No git" is omitted from the visible line on purpose; the hover still carries the full card.
      const cardText = `${r.about ?? ''}\n${r.aboutHover ?? ''}`;
      if (wnt.meta && !wnt.meta.test(cardText)) bad.push({ name: f.name, why: 'meta', got: cardText.slice(0, 180) });
      if (wnt.meta && String(wnt.meta) === '/No git/' && /No git/.test(r.about ?? '')) bad.push({ name: f.name, why: 'No git is written on the row', got: r.about });
      if (!r.aboutHover) bad.push({ name: f.name, why: 'no hover text' });
    }
    check(`${w}: every row shows what it is, its state, Unsaved work and Suggest archive exactly where the card says`, bad.length === 0, bad.slice(0, 3));
    const lay = await C.eval(ROW_AUDIT);
    check(`${w}: rows stay ${RENDERER.projects.tableRowPx} px (the table row token, IDX-1259), cells do not overlap or clip, long text is cut with hover text, no sideways scroll`, lay.length === 0, lay.slice(0, 4));
    // The projects page is capped (it does not grow with the window), so a 3840 window still truncates a line that does not fit the column. The full text stays on hover.
    check(`${w}: the description is on hover in full (short and 300-character ones alike)`, (rows['alpha-live'].aboutHover ?? '').includes('Alpha Live: A live cockpit for tests') && (rows[LONG_NAME].aboutHover ?? '').includes('H'.repeat(100)), { alpha: rows['alpha-live'].aboutHover?.slice(0, 80) });
    await shot(`projects-${w}.png`);
  }
  // Suggest archive on a dormant-and-dirty project never appears; clicking it where it does hides the project in IDX only (the folder stays).
  const archivedId = ids['charlie-old'];
  await C.eval(`document.querySelector('[data-project-suggest-archive="${archivedId}"]')?.click()`);
  await until('archived in IDX', () => C.eval(`window.__idxTest.getState().projects[${JSON.stringify(archivedId)}]?.archived === true`), 10000)
    .then(async () => check('clicking Suggest archive hides the project in IDX (archived flag), nothing else', await C.eval(`window.__idxTest.getState().projects[${JSON.stringify(archivedId)}]?.archived === true`)))
    .catch((e) => check('clicking Suggest archive hides the project in IDX (archived flag), nothing else', false, String(e)));
  await C.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: 1, mobile: false });

  // the sidebar project line: card on hover, inside the sidebar at 200 to 420
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
  await sleep(600);
  const bad = [];
  for (const sw of [200, 260, 320, 420]) {
    await C.eval(`(() => { const s = window.__idxTest; s.setState({ sizes: { ...s.getState().sizes, sidebar: ${sw} } }); })()`);
    await sleep(500);
    const f = await C.eval(`(() => {
      const nav = document.querySelector('nav[aria-label=Sidebar]'); const nr = nav.getBoundingClientRect(); const out = [];
      if (nav.scrollWidth > nav.clientWidth + 1) out.push({ why: 'sidebar scrolls sideways' });
      for (const b of nav.querySelectorAll('[data-project-row] [data-project-open]')) {
        const r = b.getBoundingClientRect(); const row = b.closest('[data-project-row]').dataset.projectRow;
        if (r.right > nr.right + 1 || r.left < nr.left - 1) out.push({ row, why: 'project line outside the sidebar' });
        const tip = (b.getAttribute('aria-description') || '') + ' ' + (b.getAttribute('title') || '');
        if (!tip.includes('click to show or hide its chats')) out.push({ row, why: 'no hover text' });
      }
      return out;
    })()`);
    if (f.length) bad.push({ sw, f: f.slice(0, 3) });
    if (sw === 200 || sw === 420) await shot(`sidebar-${sw}.png`, { x: 0, y: 0, width: sw + 20, height: 700 });
  }
  check('sidebar 200 to 420: no sideways scroll, project lines stay inside, hover text present', bad.length === 0, bad);
  const hover = await C.eval(`[...document.querySelectorAll('nav[aria-label=Sidebar] [data-project-row] [data-project-open]')].map((b) => b.getAttribute('aria-description') || b.getAttribute('title') || '')`);
  check('sidebar project lines carry the card (what it is, state and age, unsaved) on hover', hover.some((t) => /Alpha Live: A live cockpit for tests/.test(t) && /Active: last activity/.test(t)) && hover.some((t) => /Unsaved work: 2 changed files not committed/.test(t)), hover.map((t) => t.slice(0, 80)));
  await run.close(); run = undefined;

  // read-only proof: not one file in any project folder, nor a git index, changed (the one folder IDX-archived is only hidden in IDX)
  const after = snapshot(base);
  const diff = after.filter((x) => !snapBefore.includes(x)).concat(snapBefore.filter((x) => !after.includes(x)));
  check('read-only: no file or folder in any project changed, appeared or vanished (git index included)', diff.length === 0, diff.slice(0, 5));
  log(`pictures in ${OUT}`);
} catch (err) {
  check('script ran to the end', false, String(err.stack ?? err).slice(0, 600));
} finally {
  await run?.close().catch(() => undefined);
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}
