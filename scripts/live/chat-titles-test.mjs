#!/usr/bin/env node
// IDX-180 chat naming check (live, hidden, scratch): run after `pnpm build`.
//
//   node scripts/live/chat-titles-test.mjs [outDir]
//
// A hidden scratch IDX Dev with the REAL Claude driver pointed at the fake CLI (scripts/live/fake-claude-sdk.mjs): no login,
// no model call, nothing of the user's. The fake writes a transcript like Claude Code does; this script appends the
// `ai-title` record Claude Code itself would write (that is how the CLI's own title reaches IDX for free).
//   1. a long first message gives a SHORT title (one line) in the sidebar row, with the full text as its tooltip;
//      a quick chat's Dock label and a long-titled row do not wrap or overflow;
//   2. the CLI's ai-title arrives after a turn and replaces the local title (titleSource cli);
//   3. a rename wins, and neither a later ai-title nor a later turn changes it; it survives a relaunch;
//   4. a chat from before IDX-180 (long auto title, no title_source) is shortened once on the next start, a renamed one is not.
import * as nav from './nav.mjs';
import { chmodSync, appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { ROOT, openAllProjects, hold, hostRpc, killLeftovers, launch, log, rendererFor, results, sleep, until, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-titles-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-titles-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
const LONG = 'Please refactor the authentication middleware so that it handles expired tokens gracefully and also update every doc that mentions it. Then run the tests.';
const SHORT = 'Please refactor the authentication…';
const noDots = (t) => t.replace(/…$/, ''); // IDX-1433: the row draws the short title without its trailing ellipsis (the tooltip keeps it)

const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
const body = readFileSync(join(ROOT, 'scripts/live/fake-claude-sdk.mjs'), 'utf8').replace(/^#!.*\n/, '');
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${body}`);
chmodSync(join(BIN, 'claude'), 0o755);
const ENV = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLI_MB: '8' };

/** The transcript Claude Code (here: the fake) keeps for a conversation. */
function transcriptOf(providerSessionId) {
  const root = join(DIR, 'home', '.claude', 'projects');
  for (const d of readdirSync(root)) {
    const f = join(root, d, `${providerSessionId}.jsonl`);
    try { readFileSync(f); return f; } catch { /* next */ }
  }
  throw new Error(`no transcript for ${providerSessionId}`);
}
const writeAiTitle = (providerSessionId, aiTitle) => appendFileSync(transcriptOf(providerSessionId), JSON.stringify({ type: 'ai-title', aiTitle, sessionId: providerSessionId }) + '\n');

let run; let host;
const rpc = async () => {
  const h = await hostRpc(DIR);
  return { close: h.close, call: (m, p, ms = 30_000) => Promise.race([h.call(m, p), new Promise((_, j) => setTimeout(() => j(new Error(`${m}: no answer in ${ms} ms`)), ms))]) };
};
const reply = (id, n) => until(`reply ${n} in ${id}`, async () => {
  const m = await host.call('session.messages', { id });
  return m.messages.filter((x) => x.role === 'assistant').length >= n && (await get(id)).status !== 'working';
}, 30_000);
const get = async (id) => (await host.call('session.list', {})).find((x) => x.id === id);

try {
  run = await launch(DIR, PORTS, ENV);
  host = await rpc();
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20_000);
  const main = run.main;
  const win = (await until('first window', async () => (await main.eval('__idxWindows.list()'))[0])).id;

  // ---------- 1. long first message -> short title ----------
  const proj = join(DIR, 'projects', 'alpha');
  mkdirSync(proj, { recursive: true });
  const project = await host.call('project.create', { path: proj });
  const a = await host.call('session.create', { projectId: project.id, kind: 'claude' });
  await host.call('session.send', { id: a.id, input: { text: LONG } });
  await reply(a.id, 1);
  const s1 = await get(a.id);
  check('long first message -> short local title, source auto-local, full text kept', s1.title === SHORT && s1.titleSource === 'auto-local' && s1.titleFull?.startsWith('Please refactor the authentication middleware'), s1);

    const page = await rendererFor(PORTS, win);
  // IDX-1433: the project row is no longer a button on the Projects page; open the project and its chat through the store so the sidebar lists the row.
  await openAllProjects(page);
  await nav.chat(page, a.id, { projectId: project.id });
  const rowInfo = (id) => `(() => { const r = document.querySelector('[data-chat-row="${id}"]'); if (!r) return null; const t = r.querySelector('[data-row-title], .truncate, .line-clamp-2'); const b = r.querySelector('button');
    return { text: (t?.textContent ?? '').trim(), tip: b?.getAttribute('aria-description') || t?.getAttribute('title') || b?.getAttribute('title') || '', lines: Math.round(r.getBoundingClientRect().height), overflowX: b ? b.scrollWidth > b.clientWidth + 1 : null }; })()`;
  const row = await until('sidebar row', () => page.eval(rowInfo(a.id)), 15_000);
  // IDX-608: a window under the wide threshold (LAYOUT.wide.minWidth, 2200 CSS px) keeps one-line rows, so the about line is not shown: the short title and the full first message in the tooltip.
  check('sidebar row in a window under the wide threshold shows the short title on one line, full text in the tooltip', noDots(row.text.split('\n')[0]) === noDots(SHORT) && row.tip.includes('Please refactor the authentication middleware') && row.tip.length > SHORT.length && row.lines <= 56 && row.overflowX === false, row);
  // IDX-737 (Simpler IDX, On): the about line is gone from the title; a wide window shows the same short title, the first ask only in the tooltip (and in the one line under the title when it adds something).
  await main.eval(`__idxWindows.setBounds(${JSON.stringify(win)}, {x:0,y:0,width:2400,height:1300})`);
  await sleep(600);
  const rowWide = await until('row, wide window', () => page.eval(rowInfo(a.id)), 10_000).catch(() => null);
  // Ticket 1183: a wide one-line row gives line 1 to what was asked. The short name is the hover text.
  check('sidebar row in a wide window shows the short title, with the ask and title in the hover text', !!rowWide && noDots(rowWide.text.split('\n')[0]) === noDots(SHORT) && rowWide.tip.includes('Please refactor the authentication middleware') && rowWide.tip.includes(SHORT), rowWide); // IDX-1433: IDX-737 Simpler IDX retired the ask-on-line-1 row of ticket 1183: a wide row shows the short title too, the ask is in the tooltip
  // IDX-599 Settings > Sidebar chats > about line Off = the row as before: the short title on one line, the full first message in the tooltip.
  // Simpler is on, so the about line is prefs.rowLine (chatAboutLine is the legacy switch).
  await page.eval(`window.__idxTest.prefs.getState().update({ chatAboutLine: false, rowLine: false })`);
  const rowOff = await until('row, about line off', async () => { const r = await page.eval(rowInfo(a.id)); return noDots(r?.text.split('\n')[0] ?? '') === noDots(SHORT) ? r : null; }, 10_000).catch(() => null);
  check('sidebar row with the about line Off shows the short title on one line, full text in the tooltip', !!rowOff && rowOff.tip.includes('Please refactor the authentication middleware') && rowOff.tip.length > SHORT.length && rowOff.lines <= 56 && rowOff.overflowX === false, rowOff);
  await page.eval(`window.__idxTest.prefs.getState().update({ chatAboutLine: null, rowLine: null })`);
  await main.eval(`__idxWindows.setBounds(${JSON.stringify(win)}, {x:0,y:0,width:1440,height:900})`);
  const header = await until('chat header', () => page.eval(`(() => { const b = document.querySelector('button[aria-label^="Rename chat:"]'); if (!b) return null; const label = b.getAttribute('aria-label'); return label === ${JSON.stringify(`Rename chat: ${SHORT}`)} ? { label, h: Math.round(b.getBoundingClientRect().height) } : null; })()`), 15_000).catch(() => null);
  check('chat header shows the short title', !!header && header.label === `Rename chat: ${SHORT}`, header);

  // double-click renames in place; Esc cancels and renames nothing
  await page.eval(`document.querySelector('[data-chat-row="${a.id}"] button').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
  const edit = await until('rename field', () => page.eval(`(() => { const i = document.querySelector('input[aria-label="Rename chat"]'); return i ? i.value : null; })()`), 5000).catch(() => null);
  await page.eval(`document.querySelector('input[aria-label="Rename chat"]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await sleep(300);
  const gone = await page.eval(`!document.querySelector('input[aria-label="Rename chat"]')`);
  check('double-click opens the rename field; Esc cancels without renaming', edit === SHORT && gone && (await get(a.id)).titleSource === 'auto-local', { edit, gone });

  // a quick chat: Dock label + sandbox name are the same short title
  const q = await host.call('session.quickStart', {});
  await host.call('session.send', { id: q.session.id, input: { text: LONG } });
  await reply(q.session.id, 1);
  const qs = (await host.call('session.list', {})).find((x) => x.id === q.session.id);
  const qp = (await host.call('project.list', {})).find((x) => x.id === q.project.id);
  check('quick chat: session title and sandbox name are the same short title', qs.title === SHORT && qp?.name === SHORT, { title: qs.title, name: qp?.name });

  // ---------- 2. the CLI's own title replaces the local one ----------
  writeAiTitle(s1.providerSessionId, 'Handle expired auth tokens');
  await host.call('session.send', { id: a.id, input: { text: 'and the second turn' } });
  await reply(a.id, 2);
  const s2 = await until('cli title applied', async () => { const s = await get(a.id); return s.titleSource === 'cli' ? s : null; }, 30_000);
  check('CLI ai-title replaces the local title (source cli)', s2.title === 'Handle expired auth tokens', s2);
  const row2 = await until('row updated', async () => { const r = await page.eval(rowInfo(a.id)); return r?.text === 'Handle expired auth tokens' ? r : null; }, 10_000).catch(() => null);
  check('sidebar row follows the CLI title live', !!row2, row2);

  // ---------- 3. rename wins ----------
  await host.call('session.rename', { id: a.id, title: 'My auth work' });
  writeAiTitle(s1.providerSessionId, 'Another generated title');
  await host.call('session.send', { id: a.id, input: { text: 'third turn' } });
  await reply(a.id, 3);
  await hold('a chosen title stays', async () => (await get(a.id)).title === 'My auth work', 6500);
  const s3 = await get(a.id);
  check('rename wins: a later ai-title and turn never overwrite it', s3.title === 'My auth work' && s3.titleSource === 'user', s3);

  // a long user title does not wrap or push the layout
  const long = 'x'.repeat(40) + ' ' + 'a very long name that a person might paste in as a rename '.repeat(3);
  await host.call('session.rename', { id: a.id, title: long });
  const row3 = await until('long user title row', async () => { const r = await page.eval(rowInfo(a.id)); return r?.text.startsWith('xxxx') ? r : null; }, 10_000).catch(() => null);
  check('a very long user title stays on one line (ellipsis, no overflow)', !!row3 && row3.lines <= 56 && row3.overflowX === false, row3);
  await host.call('session.rename', { id: a.id, title: 'My auth work' });
  page.close();

  // ---------- 4. relaunch: rename survives; legacy long auto title is shortened once ----------
  const legacy = await host.call('session.create', { projectId: project.id, kind: 'claude' });
  const renamedLegacy = await host.call('session.create', { projectId: project.id, kind: 'claude' });
  await host.close();
  await run.close();
  const require = createRequire(join(ROOT, 'apps/host/package.json'));
  const Database = require('better-sqlite3');
  await until('database free', () => {
    try {
      const probe = new Database(join(DIR, 'data', 'idx.db'), { readonly: true, fileMustExist: true });
      probe.close();
      return true;
    } catch { return null; }
  }, 8000);
  const db = new Database(join(DIR, 'data', 'idx.db'));
  const OLD = 'Fix the thing where the sidebar shows…'; // what the 40-character cut of an older build made
  const HAND = 'Fix the thing where the sidebar shows lo…'; // looks similar, but no older build made it: a person typed it
  const put = db.prepare("UPDATE sessions SET title = ?, title_source = NULL, title_full = NULL WHERE id = ?");
  put.run(OLD, legacy.id);
  put.run(HAND, renamedLegacy.id);
  const msg = db.prepare("INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, 'user', ?, ?)");
  msg.run('legacy-m1', legacy.id, JSON.stringify([{ type: 'text', text: 'Fix the thing where the sidebar shows long titles everywhere. Then more.' }]), Date.now());
  msg.run('legacy-m2', renamedLegacy.id, JSON.stringify([{ type: 'text', text: 'Something else entirely' }]), Date.now());
  db.close();
  run = await launch(DIR, PORTS, ENV);
  host = await rpc();
  await until('host ready again', () => host.call('host.ping', {}).then(() => true), 20_000);
  const back = await get(a.id);
  check('rename survives a relaunch', back.title === 'My auth work' && back.titleSource === 'user', back);
  const l1 = await get(legacy.id);
  check('legacy long auto title is shortened once; full text kept', l1.title === 'Fix the thing where the sidebar shows long…' && l1.titleSource === 'auto-local' && l1.titleFull === 'Fix the thing where the sidebar shows long titles everywhere', l1);
  const l2 = await get(renamedLegacy.id);
  check('a title that is not a known auto title is treated as the user\'s and left alone', l2.title === HAND && l2.titleSource === 'user', l2);
} catch (err) {
  check('run completed', false, String(err?.stack ?? err));
} finally {
  try { host?.close(); } catch { /* gone */ }
  if (run) await run.close();
  const left = killLeftovers(DIR);
  check('nothing left running', left.length === 0, left.map((r) => r.command.slice(0, 80)));
  writeFileSync(join(OUT, 'chat-titles.json'), JSON.stringify(list, null, 2));
  const failed = list.filter((c) => !c.ok);
  log(`${list.length - failed.length}/${list.length} passed → ${OUT}`);
  process.exit(failed.length === 0 ? 0 : 1);
}
