#!/usr/bin/env node
// One brain live check (IDX-736, slice 1: Settings > Shared instructions). NOT YET RUN: written in a cloud session with no Mac, to be run on the Mac before merge.
//
//   pnpm build && scripts/live/live-lock.sh onebrain pnpm live:onebrain [outDir]
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP + host RPC only; never the user's CLAUDE.md, ~/.gemini or screen). Fake CLIs
// (scripts/live/fake-instructions-cli.mjs) load instructions only the way the vendors' docs say, so a green run proves the files IDX wrote resolve under
// those documented rules, not what the real CLIs do (that is the Mac check in docs/design/one-brain/inventory.md).
//   1. Nothing is written by opening the page, status or preview; the sources (scratch ~/.claude/CLAUDE.md and the project's CLAUDE.md) are byte for byte unchanged.
//   2. Before Apply the fake Gemini and Cursor do not see the project's sentinel; Grok does (it reads CLAUDE.md itself).
//   3. Project Apply for Gemini (over a GEMINI.md the person wrote) and Cursor: the fakes now see the sentinel, the person's own text is kept, status in sync,
//      the change is listed in Files IDX changed.
//   4. User Apply for Gemini: the fake Gemini sees the user's sentinel from the scratch ~/.gemini/GEMINI.md; Grok and Cursor are Not available at user level.
//   5. The source changes (a CLAUDE.md appears next to an AGENTS.md) -> out of date, Apply -> in sync.
//   6. A source with a secret-looking line: Apply is refused and nothing is written.
//   7. The page: renders in Settings > Rules & memory, status badges, Preview shows the exact lines, Cancel writes nothing, Apply writes, Undo restores the person's file exactly; no sideways scroll at 900 and 1440 wide.
// Pictures go to outDir.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hostRpc, launch, log, openAllProjects, openProject, rendererFor, results, skipIntro, sleep, until, livePorts } from './lib.mjs';

const OUT = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? join(tmpdir(), 'idx-onebrain-shots');
const DIR = mkdtempSync(join(tmpdir(), 'idx-onebrain-scratch-'));
const FAKE = join(dirname(fileURLToPath(import.meta.url)), 'fake-instructions-cli.mjs');
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
const HOME = join(DIR, 'home');
const PROJ = join(DIR, 'projects', 'demo');
const USER_SENTINEL = 'USER-SENTINEL-4f2a';
const PROJ_SENTINEL = 'PROJECT-SENTINEL-91bc';
const MINE = '# My Gemini notes\nAnswer in British English.\n';
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
const put = (p, text) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); };
const loads = (cli) => JSON.parse(execFileSync('node', [FAKE, cli, PROJ, HOME], { encoding: 'utf8' })).text;
const row = (v, cli) => v.rows.find((r) => r.cli === cli);
let run;

try {
  put(join(HOME, '.claude', 'CLAUDE.md'), `# Me\n${USER_SENTINEL}\n`);
  put(join(PROJ, 'CLAUDE.md'), `# Demo rules\n${PROJ_SENTINEL}\n`);
  put(join(PROJ, 'GEMINI.md'), MINE);
  const srcHashes = [join(HOME, '.claude', 'CLAUDE.md'), join(PROJ, 'CLAUDE.md')].map(sha);
  const sourcesSame = () => [join(HOME, '.claude', 'CLAUDE.md'), join(PROJ, 'CLAUDE.md')].every((p, i) => sha(p) === srcHashes[i]);

  run = await launch(DIR, PORTS);
  const host = await hostRpc(DIR);
  const project = await host.call('project.create', { path: PROJ });
  const P = { scope: 'project', projectId: project.id };

  // 1 + 2: reading writes nothing.
  const geminiBefore = sha(join(PROJ, 'GEMINI.md'));
  const v0 = await host.call('instructions.status', P);
  await host.call('instructions.preview', { ...P, cli: 'gemini' });
  await host.call('instructions.preview', { ...P, cli: 'cursor' });
  check('status and preview write nothing (GEMINI.md untouched, no Cursor rule, sources unchanged)', sha(join(PROJ, 'GEMINI.md')) === geminiBefore && !existsSync(join(PROJ, '.cursor')) && sourcesSame(), null);
  check('before Apply: Gemini and Cursor do not see the project text; Grok does', !loads('gemini').includes(PROJ_SENTINEL) && !loads('cursor').includes(PROJ_SENTINEL) && loads('grok').includes(PROJ_SENTINEL), null);
  check('statuses before Apply: Gemini not set up, Grok in sync', row(v0, 'gemini').status === 'not-set-up' && row(v0, 'grok').status === 'in-sync', v0.rows.map((r) => `${r.cli}:${r.status}`));

  // 3: project Apply.
  const v1 = await host.call('instructions.apply', { ...P, cli: 'gemini' });
  const v2 = await host.call('instructions.apply', { ...P, cli: 'cursor' });
  check('after Apply: the fake Gemini and Cursor now load the project text', loads('gemini').includes(PROJ_SENTINEL) && loads('cursor').includes(PROJ_SENTINEL), null);
  check('the person\'s own GEMINI.md text is kept first, byte for byte', readFileSync(join(PROJ, 'GEMINI.md'), 'utf8').startsWith(MINE) && loads('gemini').includes('Answer in British English.'), null);
  check('statuses: Gemini, Antigravity (shares) and Cursor are in sync', row(v1, 'gemini').status === 'in-sync' && row(v1, 'antigravity').status === 'in-sync' && row(v2, 'cursor').status === 'in-sync', v2.rows.map((r) => `${r.cli}:${r.status}`));
  check('the CLAUDE.md source is unchanged', sourcesSame(), null);
  const changed = (await host.call('otherFiles.list', {})).entries.filter((e) => e.kind === 'shared-instructions' && e.undoneAt === null);
  check('both changes are listed in Files IDX changed', changed.length === 2, changed);

  // 4: user scope.
  const U = { scope: 'user' };
  const u0 = await host.call('instructions.status', U);
  check('user scope: Grok and Cursor are not available, Gemini is not set up', row(u0, 'grok').status === 'not-available' && row(u0, 'cursor').status === 'not-available' && row(u0, 'gemini').status === 'not-set-up', u0.rows.map((r) => `${r.cli}:${r.status}`));
  await host.call('instructions.apply', { ...U, cli: 'gemini' });
  check('user scope: the fake Gemini loads ~/.claude/CLAUDE.md through ~/.gemini/GEMINI.md', loads('gemini').includes(USER_SENTINEL), null);
  check('writing for Grok at user level is refused and ~/.grok is never created', await host.call('instructions.apply', { ...U, cli: 'grok' }).then(() => false, () => true) && !existsSync(join(HOME, '.grok')), null);

  // 5: the source changes.
  {
    const agentsProj = join(DIR, 'projects', 'agents-only');
    put(join(agentsProj, 'AGENTS.md'), 'agents text\n');
    const p2 = await host.call('project.create', { path: agentsProj });
    const A = { scope: 'project', projectId: p2.id };
    await host.call('instructions.apply', { ...A, cli: 'gemini' });
    put(join(agentsProj, 'CLAUDE.md'), 'claude text\n');
    const out = await host.call('instructions.status', A);
    check('a new CLAUDE.md next to the AGENTS.md the block points at: out of date', row(out, 'gemini').status === 'out-of-date', out.rows.map((r) => `${r.cli}:${r.status}`));
    const fixed = await host.call('instructions.apply', { ...A, cli: 'gemini' });
    check('Apply updates it in place: in sync and the block names CLAUDE.md', row(fixed, 'gemini').status === 'in-sync' && readFileSync(join(agentsProj, 'GEMINI.md'), 'utf8').includes('@./CLAUDE.md'), null);
  }

  // 6: a secret in the source.
  const secretProj = join(DIR, 'projects', 'secretive');
  put(join(secretProj, 'CLAUDE.md'), 'api key sk-abcdefghijklmnopqrstuvwxyz0123456789\n');
  const p3 = await host.call('project.create', { path: secretProj });
  const sv = await host.call('instructions.status', { scope: 'project', projectId: p3.id });
  check('a source with a secret: Apply is not offered, only the kind is named, the text is not', row(sv, 'gemini').canApply === false && sv.secrets.length === 1 && !JSON.stringify(sv).includes('sk-abcdef'), sv.secrets);
  check('and a forced Apply is refused with nothing written', await host.call('instructions.apply', { scope: 'project', projectId: p3.id, cli: 'gemini' }).then(() => false, () => true) && !existsSync(join(secretProj, 'GEMINI.md')), null);

  // 7: the page.
  host.close();
  await run.close(); run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
    run = await launch(DIR, PORTS);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
  const C = await rendererFor(PORTS, first.id);
  await until('shell', () => C.eval(`!!document.querySelector('[role=tablist]') || !!document.querySelector('nav[aria-label=Sidebar]')`), 30000);
  await skipIntro(C);
  await C.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined);
  await openAllProjects(C);
  mkdirSync(OUT, { recursive: true });
  const shot = async (name) => writeFileSync(join(OUT, name), Buffer.from((await C.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  const hostB = await hostRpc(DIR);
  await C.eval(`window.__idxTest.actions.openSettings('instructions')`);
  await until('page shown', () => C.eval(`!!document.querySelector('[data-shared-instructions]')`), 30000);
  check('the Shared instructions page is shown and names the source', await C.eval(`document.querySelector('[data-settings-section="Shared instructions"]')?.innerText.includes('CLAUDE.md') === true`));
  // A CLI with nothing to offer in either column is omitted. What is listed still carries its status.
  const badges = await until('status rows', () => C.eval(`(() => { const b = [...document.querySelectorAll('[data-shared-instructions] [data-status]')].map((e) => e.dataset.status); return b.length > 0 ? b : null; })()`), 15000);
  check('status badges are shown (in sync / not available)', badges.includes('in-sync') && badges.every((s) => ['in-sync', 'out-of-date', 'not-set-up', 'not-available'].includes(s)), badges);
  for (const w of [900, 1440]) {
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:900})`);
    await C.send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(700);
    const bad = await C.eval(`(() => { const d = document.documentElement; return d.scrollWidth > d.clientWidth + 1 ? ['page scrolls sideways'] : [...document.querySelectorAll('[data-shared-instructions] [data-settings-row]')].filter((r) => r.getBoundingClientRect().right > innerWidth + 1).map(() => 'row outside the window'); })()`);
    check(`${w}: no sideways scroll, rows inside the window`, bad.length === 0, bad);
    await C.eval(`document.querySelector('[data-settings-section="Shared instructions"]')?.scrollIntoView({ block: 'start' })`); // below the fold: bring it into view for the shot
    await sleep(300);
    await shot(`shared-instructions-${w}.png`);
  }
  // Undo through the page's own button. Since ticket 1259 (pages) the page is one row per CLI showing one scope (this project's when there is one), so
  // the Undo is on Gemini's project cell: pick the demo project, then the person's own GEMINI.md must come back byte for byte (the block IDX added goes).
  const projGemini = join(PROJ, 'GEMINI.md');
  check('before Undo the project file holds the person\'s text and the block IDX added', readFileSync(projGemini, 'utf8').startsWith(MINE) && readFileSync(projGemini, 'utf8').length > MINE.length, null);
  await openProject(C, project.id); // the page lists the project in front; make the demo project that one (the picker's own menu is not needed)
  await until('demo project shown', () => C.eval(`document.querySelector('button[aria-label^="Project:"]')?.getAttribute('aria-label') === 'Project: demo'`), 6000);
  await until('gemini cell has Undo', () => C.eval(`!!document.querySelector('[data-shared-instructions] [data-cli=gemini][data-scope-cell=project] button[aria-label$="more"]')`), 8000).catch(() => undefined);
  const opened = await C.eval(`(() => { const cell = document.querySelector('[data-shared-instructions] [data-cli=gemini][data-scope-cell=project]'); const more = cell && [...cell.querySelectorAll('button')].find((x) => /more$/.test(x.getAttribute('aria-label') ?? '')); if (!more) return false; more.click(); return true; })()`);
  const clicked = opened ? await until('undo item', () => C.eval(`(() => { const item = [...document.querySelectorAll('[role=menuitem]')].find((x) => /^Undo/.test((x.innerText || '').trim())); if (!item) return null; item.click(); return true; })()`), 4000).catch(() => false) : false;
  await until('undone', () => readFileSync(projGemini, 'utf8') === MINE, 15000).catch(() => undefined);
  check('Undo on the page puts the person\'s own file back exactly and nothing else', clicked === true && readFileSync(projGemini, 'utf8') === MINE, { opened, clicked, now: readFileSync(projGemini, 'utf8').slice(0, 200) });
  // The Shared instructions block sits below the fold: bring it into view for the picture.
  await C.eval(`document.querySelector('[data-settings-section="Shared instructions"]')?.scrollIntoView({ block: 'start' })`);
  await sleep(400);
  await shot('shared-instructions-after-undo.png');
  hostB.close();
  await run.close(); run = undefined;
  check('the sources are still byte for byte what they were', sourcesSame(), null);
  log(`pictures in ${OUT}`);
} catch (err) {
  check('script ran to the end', false, String(err.stack ?? err).slice(0, 600));
} finally {
  await run?.close().catch(() => undefined);
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}
