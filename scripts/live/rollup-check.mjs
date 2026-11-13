#!/usr/bin/env node
// Project roll-up check (IDX-652): live, hidden scratch IDX Dev, REAL Claude driver on scripts/live/fake-claude-sendnow.mjs, CDP/RPC only.
// No real CLI, no sign-in, nothing on the screen.
//
//   pnpm build && scripts/live/live-lock.sh rollup pnpm live:rollup [outDir] [--shots]
//
// Two projects open as tabs, "front" in front. A chat in "back" answers while you are in "front": its unread reply (the chat row's ink dot)
// rolls up onto the "back" tab, onto its folded row under Open projects and onto the folded Open projects header. A chat in "back" that then
// asks for approval wins: the tab keeps its quiet needs-you count (ticket 636) and the folded header shows the needs-you look; no dot beside
// them. Answering it and opening the finished chat clears every mark, exactly when the chat's own dot clears. Nothing reorders.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hostRpc, launch, log, rendererFor, results, sleep, until, openProject, livePorts } from './lib.mjs';

const args = process.argv.slice(2);
const SHOTS = args.includes('--shots');
const pos = args.filter((a) => !a.startsWith('--'));
const OUT = pos[0] ?? mkdtempSync(join(tmpdir(), 'idx-rollup-'));
const LABEL = pos[1] ?? 'rollup';
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-rollup-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-sendnow.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'claude'), 0o755);
const ENV = { IDX_LIVE_PROJECT_TABS: '1', IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: join(DIR, 'fake-claude.jsonl'), PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` }; // IDX-955: project tabs are off by default (#737); this check drives the top strip
const facts = {};

let run; let host;
try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
  await M.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined);
  await M.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  const mk = async (name) => { const path = join(DIR, 'projects', name); mkdirSync(path, { recursive: true }); const p = await host.call('project.create', { path }); await openProject(M, p.id); return p; };
  const front = await mk('front');
  const back = await mk('back');
  const chatFront = await host.call('session.create', { projectId: front.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
  const done = await host.call('session.create', { projectId: back.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
  const asker = await host.call('session.create', { projectId: back.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
  const status = async (id) => (await host.call('session.list', { projectId: back.id })).find((x) => x.id === id)?.status;
  await until('front tab', () => M.eval(`(() => { const t = [...document.querySelectorAll('[role=tab]')].find((x) => /front/.test(x.textContent)); t?.click(); return !!t; })()`), 15000);
  await until('front chat row', () => M.eval(`!!document.querySelector('[data-chat-row="${chatFront.id}"] button')`), 15000);
  await M.eval(`document.querySelector('[data-chat-row="${chatFront.id}"] button').click()`);
  await until('front in front', () => M.eval(`window.__idxTest.getState().activeProjectId === ${JSON.stringify(front.id)}`), 10000);
  await sleep(600);

  /** What a person can see: the back tab's marks, the back row's marks, the Open projects header's marks, and the order of tabs / rows. */
  const read = () => M.eval(`(() => {
    const tab = [...document.querySelectorAll('[role=tab]')].find((t) => /back/.test(t.textContent));
    const row = document.querySelector('[data-project-row="${back.id}"]');
    const head = document.querySelector('[data-sidebar-section="other-projects"] [data-fold-head]');
    const seen = (el) => { const m = el?.querySelector('[data-rollup] [role=img]'); if (!m) return null; const r = m.getBoundingClientRect(); if (!(r.width > 0 && r.height > 0)) return false;
      for (let e = m; e && e !== document.body; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.opacity === '0' || cs.visibility === 'hidden' || cs.display === 'none') return false;
        if (cs.overflow !== 'visible' || cs.overflowX !== 'visible') { const b = e.getBoundingClientRect(); if (r.left < b.left - 0.5 || r.right > b.right + 0.5 || r.top < b.top - 0.5 || r.bottom > b.bottom + 0.5) { window.__clip = { mark: [r.left, r.top, r.width, r.height], by: e.tagName + '.' + e.className.toString().slice(0, 120), box: [b.left, b.top, b.width, b.height] }; return false; } } }
      return true; };
    const mark = (el) => el ? { visible: seen(el), rollup: el.querySelector('[data-rollup]')?.getAttribute('data-rollup') ?? null, words: el.querySelector('[data-rollup] [role=img]')?.getAttribute('aria-label') ?? null, count: el.querySelector('[data-needs-you-count]')?.getAttribute('data-needs-you-count') ?? null } : null;
    return { tab: mark(tab), row: row ? mark(row) : null, head: mark(head), headOpen: head?.querySelector('button[aria-expanded]')?.getAttribute('aria-expanded'),
      tabs: [...document.querySelectorAll('[role=tab]')].map((t) => t.textContent.trim()), rows: [...document.querySelectorAll('[data-sidebar-section="other-projects"] [data-project-row]')].map((r) => r.getAttribute('data-project-row')),
      chatDot: /new repl/i.test(document.querySelector('[data-chat-row="${done.id}"] [data-glyph]')?.getAttribute('aria-label') ?? '') };
  })()`);
  const shot = async (tag) => { if (!SHOTS) return; for (const t of ['dark', 'light']) { await M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: t }] }); await M.eval(`document.documentElement.dataset.theme = ${JSON.stringify(t)}`); await sleep(300); await M.shot(join(OUT, `${LABEL}-${tag}-${t}.png`)); } };

  facts.start = await read();
  await shot('0-start');
  check('at rest: no roll-up anywhere', !facts.start.tab?.rollup && !facts.start.row?.rollup, facts.start);

  // 1. A reply lands in "back" while you are in "front".
  await host.call('session.send', { id: done.id, input: { text: 'hello there', attachments: [] } });
  await until('reply landed (unread)', () => M.eval(`window.__idxTest.getState().attention.some((a) => a.sessionId === ${JSON.stringify(done.id)} && a.kind === 'done')`), 20000);
  await sleep(500);
  facts.reply = await read();
  await shot('1-new-reply');
  check('new reply: the back tab shows the ink dot (on screen), with words', facts.reply.tab?.visible === true && facts.reply.tab?.rollup === 'new_reply' && /new repl/.test(facts.reply.tab.words ?? ''), facts.reply.tab);
  check('new reply: the folded back row shows the dot (on screen)', facts.reply.row?.rollup === 'new_reply' && facts.reply.row.visible === true, facts.reply.row);
  check('new reply: nothing reordered (tabs and rows)', JSON.stringify(facts.reply.tabs) === JSON.stringify(facts.start.tabs) && JSON.stringify(facts.reply.rows) === JSON.stringify(facts.start.rows), { before: facts.start, after: facts.reply });
  await M.eval(`[...document.querySelectorAll('[data-sidebar-section="other-projects"] button[aria-expanded="true"]')][0]?.click()`);
  await sleep(400);
  facts.folded = await read();
  facts.foldedClip = await M.eval('window.__clip ?? null'); log('clip', JSON.stringify(facts.foldedClip));
  await shot('2-section-folded');
  check('folded Open projects header shows the dot (on screen, not covered)', facts.folded.headOpen === 'false' && facts.folded.head?.rollup === 'new_reply' && facts.folded.head.visible === true, facts.folded.head);

  // 2. A chat in "back" asks for approval: needs you wins.
  await host.call('session.send', { id: asker.id, input: { text: '!ask', attachments: [] } });
  await until('asker needs you', async () => (await status(asker.id)) === 'needs_you', 20000);
  await sleep(600);
  facts.needs = await read();
  await shot('3-needs-you');
  const needsRow = await M.eval(`document.querySelector('[data-needs-row="${asker.id}"]')?.getAttribute('data-needs-row') ?? null`);
  check('needs you: the tab shows no amber dot; the Needs you row names the chat', !facts.needs.tab?.rollup && facts.needs.tab?.count == null && needsRow === asker.id, { tab: facts.needs.tab, needsRow });
  check('needs you: the folded header shows the needs-you look (on screen), not the dot', facts.needs.head?.rollup === 'needs_you' && facts.needs.head.visible === true, facts.needs.head);
  await M.eval(`[...document.querySelectorAll('[data-sidebar-section="other-projects"] button[aria-expanded="false"]')][0]?.click()`);
  await sleep(300);
  await host.call('session.interrupt', { id: asker.id }).catch(() => undefined);
  await until('asker no longer needs you', async () => (await status(asker.id)) !== 'needs_you', 20000).catch(() => undefined);
  await sleep(600);
  facts.afterAsk = await read();
  check('after the approval is gone: back to the dot (the reply is still unread)', facts.afterAsk.tab?.rollup === 'new_reply', facts.afterAsk.tab);

  // 3. Reading the chat clears every mark at once.
  // The chevron is hover-only and the fold unmounts its rows, so open the section and the project through the same actions the row uses.
  await M.eval(`(() => {
    const a = window.__idxTest.actions;
    a.setNav({ otherOpen: true });
    a.toggleExpanded(${JSON.stringify(back.id)}, true);
  })()`);
  await until('back project lists its chats', () => M.eval(`!!document.querySelector('[data-project-row="${back.id}"][data-expanded] [data-chat-row="${done.id}"], [data-show-all-chats="${back.id}"]')`), 5000);
  await M.eval(`document.querySelector('[data-show-all-chats="${back.id}"]')?.click()`);
  await until('back chat row', () => M.eval(`!!document.querySelector('[data-chat-row="${done.id}"]')`), 10000);
  facts.expanded = await read();
  check('expanded: the chat row shows its dot and the project row does not repeat it', facts.expanded.chatDot && !facts.expanded.row?.rollup, facts.expanded);
  await M.eval(`document.querySelector('[data-chat-row="${done.id}"]')?.querySelector('button')?.click()`);
  await until('read', () => M.eval(`!window.__idxTest.getState().attention.some((a) => a.sessionId === ${JSON.stringify(done.id)} && a.kind === 'done')`), 15000);
  await sleep(500);
  facts.read = await read();
  await shot('4-read');
  check('read: the tab mark clears together with the chat dot', !facts.read.tab?.rollup && !facts.read.chatDot, facts.read);
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  host?.close();
  if (run) await run.close();
}
writeFileSync(join(OUT, `${LABEL}.json`), JSON.stringify({ facts, checks: list }, null, 2));
const passed = list.filter((x) => x.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(process.exitCode || (passed === list.length && list.length > 0 ? 0 : 1));
