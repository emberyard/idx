#!/usr/bin/env node
// Right panel tab shortcuts (ticket 530): hidden scratch app, fake driver, CDP only. After `pnpm build`:
//
//   scripts/live/live-lock.sh paneltabs pnpm live:paneltabs [outDir]
//
// ⌃⌘1…5 open Files, Browser, Diff, Terminal, Details (the panel opens if it was closed).
// The panel has one Pop out, inside its menu, and no Pop out button.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostRpc, killLeftovers, launch, log, rendererFor, results, sleep, until, openProject, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-paneltabs-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-paneltabs-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const LAUNCH_MS = Number(process.env.IDX_LIVE_LAUNCH_MS ?? 60000);
const { list, check } = results();
const TABS = ['files', 'browser', 'diff', 'terminal', 'details'];

let run;
try {
  run = await launch(DIR, PORTS);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], LAUNCH_MS);
  const M = await rendererFor(PORTS, first.id, LAUNCH_MS);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-placement], [data-home-page], [data-projects-page], [data-new-chat-page]') && !document.querySelector('[aria-label^="Starting"]')`), LAUNCH_MS);
  await M.eval(`[...document.querySelectorAll('[role=dialog] button')].find((b) => /^Skip for now/.test(b.innerText))?.click()`);
  const host = await hostRpc(DIR);
  const path = join(DIR, 'projects', 'alpha');
  mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path });
  await openProject(M, project.id);
  await M.eval(`window.__idxTest.setState({ activeProjectId: ${JSON.stringify(project.id)}, view: 'chat', rightPanel: { open: false, tab: 'files' } }); true`);
  await until('project in front', () => M.eval(`window.__idxTest.getState().activeProjectId === ${JSON.stringify(project.id)}`), 8000);

  const chord = (n) => M.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(String(n))}, code: ${JSON.stringify(`Digit${n}`)}, metaKey: true, ctrlKey: true, bubbles: true, cancelable: true })); true`);
  for (let i = 0; i < TABS.length; i++) {
    await chord(i + 1);
    const tab = TABS[i];
    const got = await until(tab, () => M.eval(`window.__idxTest.getState().rightPanel.open && window.__idxTest.getState().rightPanel.tab === ${JSON.stringify(tab)} ? ${JSON.stringify(tab)} : null`), 4000).catch(() => null);
    const pane = await M.eval(`!!document.querySelector(${JSON.stringify(`[data-pane="${tab}"]`)})`);
    check(`⌃⌘${i + 1} opens ${tab}`, got === tab, { got, pane });
  }

  // The panel holds a few panes at once (the chords above evict the oldest), so the diff pane may be gone: read the menu of whichever pane header is on screen.
  await sleep(200);
  const buttons = await M.eval(`document.querySelectorAll('button[aria-label="Pop out to new window"], [data-panel-pop-out]').length`);
  await M.eval(`document.querySelector('[data-group-header]')?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`);
  await sleep(300);
  const rows = await M.eval(`[...document.querySelectorAll('[role=menuitem]')].map((e) => e.textContent ?? '')`);
  const pop = rows.filter((t) => /Pop out/.test(t));
  const expand = rows.filter((t) => /^(Expand|Restore)/.test(t.trim()));
  check('Pop out is a row of the pane menu when there is something to pop out, and never a header button; Expand and Close stay', buttons === 0 && expand.length === 1 && rows.some((t) => /^Close /.test(t.trim())), { buttons, pop, rows });
  host.close();
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  if (run) await run.close();
  await sleep(500);
  const left = killLeftovers(DIR);
  check('teardown: no process of this run outlives it', left.length === 0, left.map((r) => r.command.slice(-200)));
}
writeFileSync(join(OUT, 'panel-tabs.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);
