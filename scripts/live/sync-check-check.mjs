#!/usr/bin/env node
// Sync check live check (IDX-520, Labs `diagnostics.sync-check`): run before a release that touches Diagnostics, the Sync check rules or the Jira status read, after `pnpm build`.
//
//   node scripts/live/sync-check-check.mjs [outDir]      (pnpm live:synccheck; run it as scripts/live/live-lock.sh synccheck pnpm live:synccheck)
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; never the user's data, Jira or screen; no Jira is configured here, so the
// "merged, not marked done" rule must say it did not run). One real scratch git repo with a GitHub-looking origin URL that is never contacted:
//   main: "IDX-1: documented change" (apps + docs), "tidy the sidebar (#7)" (apps only, no key), "IDX-2: undocumented change" (apps only).
//   - Off: syncCheck.run answers enabled:false and runs no git;
//   - On: exactly the expected findings (one commit without a key opening https://github.com/scratch/demo/pull/7, two with code and no docs), the Jira note;
//   - Settings > Diagnostics: the section is absent while Off, present while On; nothing is read until Check now is clicked; the list shows the rules, the lines
//     do not overlap or clip (long text cut with hover text), no sideways scroll at 900 and 1440 wide; Open pull request exists and clicks
//     (only the click is checked: shell.openExternal is stubbed by the live harness, never a real browser);
//   - read-only: not one file in the repo, nor its git index, changed.
// Pictures go to outDir.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostRpc, launch, log, openAllProjects, rendererFor, results, sleep, until, livePorts } from './lib.mjs';

const OUT = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? join(tmpdir(), 'idx-synccheck-shots');
const DIR = mkdtempSync(join(tmpdir(), 'idx-synccheck-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
const LAB = 'diagnostics.sync-check';
const GENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
const git = (cwd, args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-C', cwd, ...args], { env: GENV, encoding: 'utf8' });
const put = (p, text = 'x') => { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, text); };
const snapshot = (root) => { const out = []; const walk = (p) => { for (const e of readdirSync(p, { withFileTypes: true })) { const f = join(p, e.name); const st = statSync(f); out.push(`${f}|${st.size}|${Math.round(st.mtimeMs)}`); if (e.isDirectory()) walk(f); } }; walk(root); return out.sort(); };
let run;

function seedRepo() {
  const dir = join(DIR, 'projects', 'demo');
  mkdirSync(dir, { recursive: true });
  git(dir, ['init', '-q', '-b', 'main']);
  put(join(dir, 'README.md'), '# Demo\n');
  git(dir, ['add', '-A']); git(dir, ['commit', '-q', '-m', 'Initial commit']);
  put(join(dir, 'apps', 'host', 'a.ts'), 'one'); put(join(dir, 'docs', 'a.md'), 'doc');
  git(dir, ['add', '-A']); git(dir, ['commit', '-q', '-m', 'IDX-1: documented change']);
  put(join(dir, 'apps', 'renderer', 'b.tsx'), 'two');
  git(dir, ['add', '-A']); git(dir, ['commit', '-q', '-m', 'tidy the sidebar (#7)']);
  put(join(dir, 'apps', 'host', 'c.ts'), 'three');
  git(dir, ['add', '-A']); git(dir, ['commit', '-q', '-m', 'IDX-2: undocumented change']);
  git(dir, ['remote', 'add', 'origin', 'git@github.com:scratch/demo.git']); // never contacted: the check only prints this address
  return dir;
}

const AUDIT = `(() => {
  const root = document.querySelector('[data-sync-check]'); const out = [];
  if (!root) return [{ why: 'no card' }];
  const rr = root.getBoundingClientRect();
  for (const li of root.querySelectorAll('[data-sync-finding]')) {
    const r = li.getBoundingClientRect();
    if (r.right > rr.right + 1 || r.left < rr.left - 1) out.push({ id: li.dataset.syncFinding, why: 'line outside the card' });
    for (const t of li.querySelectorAll('span')) if (t.scrollWidth > t.clientWidth + 1 && !t.getAttribute('title')) out.push({ id: li.dataset.syncFinding, why: 'ellipsis without hover text' });
    const b = li.querySelector('button'); const text = li.querySelector('div');
    if (b && text && text.getBoundingClientRect().right > b.getBoundingClientRect().left + 1) out.push({ id: li.dataset.syncFinding, why: 'text runs under the button' });
  }
  const d = document.documentElement; if (d.scrollWidth > d.clientWidth + 1) out.push({ why: 'page scrolls sideways' });
  return out;
})()`;

try {
  const repo = seedRepo();
  const before = snapshot(repo);
  run = await launch(DIR, PORTS);
  const host = await hostRpc(DIR);
  await host.call('project.create', { path: repo });

  // Off: nothing is read. The switch ships On; this section sets it Off.
  await host.call('labs.set', { id: LAB, state: 'off' });
  const off = await host.call('syncCheck.run', {});
  check('Off: syncCheck.run answers enabled:false with nothing listed', off.enabled === false && off.findings.length === 0, off);

  await host.call('labs.set', { id: LAB, state: 'on' });
  const on = await host.call('syncCheck.run', { refresh: true });
  const by = (r) => on.findings.filter((f) => f.rule === r);
  const noKey = by('commit-no-key');
  check('On: one merged commit without a ticket key, and it opens its pull request on GitHub', noKey.length === 1 && noKey[0].title === 'tidy the sidebar (#7)' && noKey[0].open?.url === 'https://github.com/scratch/demo/pull/7', noKey);
  const docs = by('docs-missing').map((f) => f.title).sort();
  check('On: the two commits with code and no docs are listed, the documented one is not', JSON.stringify(docs) === JSON.stringify(['IDX-2: undocumented change', 'tidy the sidebar (#7)']), docs);
  check('On: Jira is not connected here, so the merged-not-done rule says it did not run and lists nothing', by('merged-not-done').length === 0 && on.notes.some((n) => n.code === 'jira-off'), on.notes);
  check('On: no chat has a ticket key and changes here, so no chat finding', by('chat-no-pr').length === 0, by('chat-no-pr'));
  check('On: counts say what was read', on.counts.projects === 1 && on.counts.commits === 4, on.counts);
  host.close();
  await run.close(); run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);

  // The window: Settings > Diagnostics.
  run = await launch(DIR, PORTS);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
  const C = await rendererFor(PORTS, first.id);
  await until('shell', () => C.eval(`!!document.querySelector('[role=tablist]') || !!document.querySelector('nav[aria-label=Sidebar]')`), 30000);
  await sleep(1000);
  await C.eval(`[...document.querySelectorAll('[role=dialog] button')].find((b) => /^Skip for now/.test(b.innerText))?.click()`);
  await C.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined);
  await openAllProjects(C);
  mkdirSync(OUT, { recursive: true });
  const shot = async (name) => writeFileSync(join(OUT, name), Buffer.from((await C.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));

  const hostB = await hostRpc(DIR);
  await hostB.call('labs.set', { id: LAB, state: 'off' });
  await C.eval(`window.__idxTest.actions.openSettings('diagnostics')`);
  await until('diagnostics shown', () => C.eval(`!!document.querySelector('h2, h3') && document.body.innerText.includes('Recent errors')`), 30000);
  check('Off: the Sync check section is not in Diagnostics', await C.eval(`!document.querySelector('[data-sync-check]')`), null);

  await hostB.call('labs.set', { id: LAB, state: 'on' });
  await until('section appears', () => C.eval(`!!document.querySelector('[data-sync-check]')`), 15000);
  check('On: the section appears at once, and nothing is read until asked', await C.eval(`!!document.querySelector('[data-sync-idle]') && !document.querySelector('[data-sync-result]')`), null);
  await C.eval(`document.querySelector('[data-sync-run]').scrollIntoView({ block: 'center' }); document.querySelector('[data-sync-run]').click()`);
  await until('result shown', () => C.eval(`!!document.querySelector('[data-sync-result]')`), 30000);
  const shown = await C.eval(`[...document.querySelectorAll('[data-sync-rule]')].map((s) => s.dataset.syncRule + ':' + s.querySelectorAll('[data-sync-finding]').length)`);
  check('the list shows the two rules that have lines, with the right counts', JSON.stringify(shown) === JSON.stringify(['commit-no-key:1', 'docs-missing:2']), shown);
  for (const w of [900, 1440]) {
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:900})`);
    await C.send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(700);
    const bad = await C.eval(AUDIT);
    check(`${w}: lines stay inside the card, long text is cut with hover text, no sideways scroll`, bad.length === 0, bad.slice(0, 4));
    await C.eval(`document.querySelector('[data-sync-check]').scrollIntoView({ block: 'center' })`);
    await shot(`sync-check-${w}.png`);
  }
  // Open pull request: the browser path (stubbed by the live harness) gets the GitHub address.
  const clicked = await C.eval(`(() => { const b = document.querySelector('[data-sync-finding^="commit-no-key"] button'); if (!b) return false; b.click(); return b.innerText; })()`);
  check('the commit line has an Open pull request button and it can be clicked', clicked === 'Open pull request', clicked);
  hostB.close();
  await run.close(); run = undefined;

  const after = snapshot(repo);
  const diff = after.filter((x) => !before.includes(x)).concat(before.filter((x) => !after.includes(x)));
  check('read-only: no file in the repo, nor its git index, changed', diff.length === 0, diff.slice(0, 5));
  log(`pictures in ${OUT}`);
} catch (err) {
  check('script ran to the end', false, String(err.stack ?? err).slice(0, 600));
} finally {
  await run?.close().catch(() => undefined);
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}
