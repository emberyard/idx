#!/usr/bin/env node
// IDX-702 (C1) rule-based chat labels, live check: run before a release that touches chat labels, after `pnpm build`.
//
//   node scripts/live/chat-labels-check.mjs      (pnpm live:labels)
//
// Hidden scratch IDX Dev (fake driver with file edits, a real scratch git repo on branch feat/IDX-123-sidebar, scratch data dir and
// HOME, CDP only; never the user's data, Keychain or screen). Two chats in that repo:
//   A  an automatic title; the agent "edits" apps/host/a.ts  -> host labels: ticket IDX-123 (from the branch), branch, area apps/host,
//      1 file; the title takes the ticket prefix; the header shows the chips; the sidebar row shows the did line (wide window);
//   B  a title the person set; a message names the ticket -> labels are read, the title is NOT touched.
// Then a narrow window (the chips give way, nothing overflows) and ⌘K `ticket:` / `label:` list the right chats.
// Exit 0 only when every check passes.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hold, hostRpc, launch, log, openProject, rendererFor, results, sleep, until, livePorts } from './lib.mjs';

// IDX-737: this check covers the old layout (Labs > Simpler IDX Off): Simpler IDX ships On, so switch it Off over the host first.
// The Simpler layout has its own check (simpler-check.mjs).
async function oldLayout(dir) {
  const h = await hostRpc(dir);
  try { await h.call('labs.set', { id: 'ui.simpler', state: 'off' }); } finally { h.close(); }
  await sleep(500);
}


const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-labels-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
let run;
const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { stdio: 'ignore' });
try {
  run = await launch(DIR, PORTS, { IDX_FAKE_CHECKPOINTS: '1' });
  const host = await hostRpc(DIR);
  const repo = join(DIR, 'projects', 'repo');
  mkdirSync(join(repo, 'apps', 'host'), { recursive: true });
  writeFileSync(join(repo, 'apps', 'host', 'a.ts'), 'export {};\n');
  git(repo, 'init', '-q');
  git(repo, 'checkout', '-q', '-b', 'feat/IDX-123-sidebar');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'init');
  const project = await host.call('project.create', { path: repo });
  const get = async (id) => (await host.call('session.list', {})).find((x) => x.id === id);

  const a = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'personal' });
  await host.call('session.send', { id: a.id, input: { text: 'Tidy the sidebar rows' } });
  await host.call('session.send', { id: a.id, input: { text: 'edit apps/host/a.ts' } });
  const sa = await until('labels of A', async () => { const s = await get(a.id); return s?.labels?.did ? s : null; }, 20_000).catch(() => null);
  check('A: ticket from the branch, branch, area and files read by the host', !!sa && sa.labels.ticket === 'IDX-123' && sa.labels.branch === 'feat/IDX-123-sidebar' && sa.labels.areas?.[0] === 'apps/host' && sa.labels.did.files === 1, sa?.labels);
  await hold('A: an automatic title never gets the ticket', async () => !(await get(a.id))?.title.includes('IDX-123'), 2500);
  const ta = await get(a.id);
  check('A: the automatic title has no ticket prefix, still auto-local', !!ta && ta.titleSource === 'auto-local' && !ta.title.includes('IDX-123'), ta && { title: ta.title, source: ta.titleSource });

  const b = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'personal' });
  await host.call('session.rename', { id: b.id, title: 'My own name' });
  await host.call('session.send', { id: b.id, input: { text: 'Plan IDX-123 follow-ups' } });
  const sb = await until('labels of B', async () => { const s = await get(b.id); return s?.labels?.ticket ? s : null; }, 20_000).catch(() => null);
  await hold('a chosen title stays', async () => (await get(b.id))?.title === 'My own name', 2500);
  const sb2 = await get(b.id);
  check('B: labels read, but the title the person set is untouched', !!sb && sb2.title === 'My own name' && sb2.titleSource === 'user', sb2 && { title: sb2.title, labels: sb2.labels });

  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const C = await rendererFor(PORTS, first.id);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:2400,height:1300})`);
  await oldLayout(DIR);
  await openProject(C, project.id);
  // One open project has no other-project row. Its chats sit under This project, already expanded.
  await until('sidebar', () => C.eval(`!!document.querySelector('[data-this-project="${project.id}"] [data-chat-row], [data-project-row]')`));
  await C.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`);
  await C.eval(`[...document.querySelectorAll('[data-show-all-chats]')].forEach((b) => b.click())`);
  await until('chat row A', () => C.eval(`!!document.querySelector('[data-chat-row="${a.id}"] button')`), 10_000);
  await C.eval(`window.__idxTest?.prefs?.getState().update({ sidebarItems: { cliMark: true, rowMeta: true } })`);
  const row = (id) => C.eval(`(() => { const r = document.querySelector('[data-chat-row="${id}"]'); if (!r) return null; const b = r.querySelector('button'); return { text: r.innerText.replace(/\\s+/g, ' ').trim(), hover: b?.getAttribute('aria-description') ?? '', preview: r.querySelector('[data-preview]')?.innerText ?? '', overflowX: b ? b.scrollWidth > b.clientWidth + 1 : null, h: Math.round(r.getBoundingClientRect().height) }; })()`);
  const ra = await until('row A did line', async () => { const r = await row(a.id); return r && /1 file/.test(r.hover) ? r : null; }, 15_000).catch(() => null);
  check('sidebar row A (wide): the second line is off; the hover text carries the ticket and the did line', !!ra && ra.preview === '' && /IDX-123/.test(ra.hover) && /1 file · \+\d+ −\d+/.test(ra.hover) && ra.overflowX === false, ra);
  const rb = await row(b.id);
  check('sidebar row B: the chosen name stays on the row, the ticket is in the hover text', !!rb && /My own name/.test(rb.text) && !/IDX-123 · My own name/.test(rb.text) && /IDX-123/.test(rb.hover), rb);

  await C.eval(`document.querySelector('[data-chat-row="${a.id}"] button').click()`);
  // Ticket, branch and area left the header chips. The row hover text still names them, and the header stays one row.
  const chips = await until('header is one row', () => C.eval(`(() => { const h = document.querySelector('header[aria-label=Chat], [data-testid=topbar-chat]'); const row = document.querySelector('[data-chat-row="${a.id}"] button')?.getAttribute('aria-description') ?? ''; const header = h ? h.innerText.replace(/\\s+/g, ' ').trim() : ''; const height = h ? Math.round(h.getBoundingClientRect().height) : 0; return header && height > 0 && height <= 48 ? { header, hover: row, height } : null; })()`), 15_000).catch(() => null);
  // The branch badge is hidden when the checkout's branch is its base (this repo's only branch). The host check above still reads the branch. The row hover keeps the ticket, the area and the did line.
  check('the chat header is one row and the hover text still names the ticket, the area and the did line', !!chips && chips.height <= 48 && /IDX-123/.test(chips.hover) && /apps\/host/.test(chips.hover) && /1 file · \+\d+ −\d+/.test(chips.hover), chips);

  // narrow window: the chips give way, the title keeps its room, nothing overflows
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:700,height:800})`);
  await sleep(900);
  const narrow = await C.eval(`(() => ({ chips: !!document.querySelector('[data-testid=label-chips]'), page: document.documentElement.scrollWidth > innerWidth + 1 }))()`);
  check('narrow window: no page overflow with the chips on screen or gone', narrow.page === false, narrow);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
  await sleep(700);

  // ⌘K filters
  await C.eval(`window.__idxTest.setState({ paletteOpen: true })`);
  const input = await until('palette input', () => C.eval(`!!document.querySelector('input[aria-label="Search projects, chats and commands"]')`), 8000).catch(() => false);
  if (input) {
    const type = async (q) => { await C.eval(`(() => { const i = document.querySelector('input[aria-label="Search projects, chats and commands"]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, ${JSON.stringify(q)}); i.dispatchEvent(new Event('input', { bubbles: true })); })()`); await sleep(500); return C.eval(`[...document.querySelectorAll('[role=option]')].map((o) => o.innerText.replace(/\\s+/g, ' ').trim())`); };
    const t1 = await type('ticket:idx-123');
    check('⌘K ticket:idx-123 lists both chats of that ticket and nothing else', t1.length === 2 && t1.some((x) => /My own name/.test(x)) && t1.some((x) => x.includes(ta.title)), t1);
    const t2 = await type('label:apps/host');
    check('⌘K label:apps/host lists only the chat that changed that area', t2.length === 1 && t2[0].includes(ta.title), t2);
  } else check('⌘K opens for the filter check', false);
  host.close();
} catch (err) {
  check('script ran to the end', false, String(err.stack ?? err).slice(0, 400));
} finally {
  await run?.close().catch(() => undefined);
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}
