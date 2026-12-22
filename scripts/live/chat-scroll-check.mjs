#!/usr/bin/env node
// IDX-1845: the wheel scrolls the transcript from anywhere over the chat area (the column AND its side margins), at 2576x1449, and
// nothing a dialog or a Chat/Terminal switch leaves behind blocks it. Real CDP wheel events; scrollTop before/after and
// document.elementFromPoint at every point. Hidden scratch IDX Dev, fake driver, CDP only. Run after `pnpm build`:
//   scripts/live/live-lock.sh chatscroll pnpm live:chatscroll [outDir]
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hostRpc, launch, log, rendererFor, sleep, until, openAllProjects, livePorts } from './lib.mjs';
import * as nav from './nav.mjs';
import { seedMessy } from './dogfood-lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-chatscroll-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-chatscroll-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector']);
const checks = [];
const check = (name, ok, detail) => { checks.push({ name, ok: !!ok, detail }); log(ok ? 'PASS' : 'FAIL', name, JSON.stringify(detail ?? '').slice(0, 300)); };

const BIN = join(DIR, 'bin'); mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'ctl'), { recursive: true });
const LIVE = new URL('.', import.meta.url).pathname;
// A fake `claude` that streams a long markdown answer, so a chat can be genuinely working.
// With a terminal on stdin (a terminal tab) it is a quiet TUI that just stays up; without one (the SDK) it streams.
writeFileSync(join(BIN, 'claude-stream'), `#!${process.execPath}\n${readFileSync(join(LIVE, 'fake-claude-md-stream.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'claude-stream'), 0o755);
writeFileSync(join(BIN, 'claude-tui'), `#!${process.execPath}\n${readFileSync(join(LIVE, 'fake-claude-hooks.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'claude-tui'), 0o755);
writeFileSync(join(BIN, 'claude'), `#!/bin/sh\nif [ -t 0 ]; then exec "${join(BIN, 'claude-tui')}" "$@"; fi\nexec "${join(BIN, 'claude-stream')}" "$@"\n`);
chmodSync(join(BIN, 'claude'), 0o755);
const ENV = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_HOOK_CTL: join(DIR, 'ctl'), PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin`, FAKE_DELTAS: '2500', FAKE_DELTA_EVERY_MS: '16', FAKE_CHUNK: '6', FAKE_FIRST_MS: '300' };

let run;
try {
  run = await launch(DIR, PORTS);
  let host = await hostRpc(DIR);
  const proj = await host.call('project.createSandbox', { asProject: true, name: 'chatscroll' });
  host.close(); await run.close(); run = undefined;
  await until('port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at) VALUES ('long', ?, 'personal', 'claude', 'long messy session', 'idle', NULL, ?, ?, ?)`).run(proj.id, now, now, now);
  seedMessy(db, 'long', { turns: 60 });
  db.close();

  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:2576,height:1449})`); await sleep(900);
  const M = await rendererFor(PORTS, first.id);
  await M.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
  await openAllProjects(M);
  await until('sidebar', () => M.eval(`document.querySelectorAll('[data-project-row]').length >= 1`));
  await nav.chat(M, 'long', { projectId: proj.id });
  await until('long chat', () => M.eval(`/Finished step/.test(document.querySelector('[role=log]')?.innerText ?? '')`));
  const SC = `document.querySelector('[data-transcript-scroller]')`;

  /** One wheel gesture at (x, y): scrollTop of the transcript before and after, and what is under the pointer. */
  const wheelAt = async (label, x, y, dy = -400) => {
    const before = await M.eval(`${SC}.scrollTop`);
    const under = await M.eval(`(() => { const e = document.elementFromPoint(${x}, ${y}); const chain = []; for (let n = e; n && chain.length < 6; n = n.parentElement) chain.push(n.tagName.toLowerCase() + (n.getAttribute('data-testid') ? '[' + n.getAttribute('data-testid') + ']' : '') + (n.hasAttribute('data-transcript-scroller') ? '[SCROLLER]' : '') + (n.getAttribute('role') ? '{' + n.getAttribute('role') + '}' : '')); return { inScroller: !!e && ${SC}.contains(e), chain: chain.join(' < ') }; })()`);
    for (let i = 0; i < 4; i++) { await M.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: dy }); await sleep(30); }
    await sleep(250);
    const after = await M.eval(`${SC}.scrollTop`);
    return { label, x, y, before: Math.round(before), after: Math.round(after), moved: Math.round(after - before), ...under };
  };
  const geometry = () => M.eval(`(() => { const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.right), Math.round(b.bottom)]; };
    return { win: [innerWidth, innerHeight], scroller: r('[data-transcript-scroller]'), log: r('[role=log]'), composer: r('[data-testid=composer-slot]'), rail: r('[data-testid=prompt-rail]') }; })()`);
  const probe = async (phase) => {
    const g = await geometry();
    const [sl, st, sr, sb] = g.scroller; const [ll, , lr] = g.log;
    const midY = Math.round((st + sb) / 2);
    await M.eval(`${SC}.scrollTop = ${SC}.scrollHeight`); await sleep(200);
    const pts = [
      ['column', Math.round((ll + lr) / 2), midY],
      ['left-margin', Math.round((sl + ll) / 2), midY],
      ['right-margin', Math.round((lr + sr) / 2), midY],
      ['left-edge', sl + 4, midY],
      ['near-composer', Math.round((ll + lr) / 2), sb - 8],
      ['top-of-scroller', Math.round((ll + lr) / 2), st + 8],
    ];
    const out = [];
    for (const [label, x, y] of pts) { await M.eval(`${SC}.scrollTop = ${SC}.scrollHeight`); await sleep(120); out.push(await wheelAt(label, x, y)); }
    log(phase, JSON.stringify(g));
    writeFileSync(join(OUT, `probe-${phase}.json`), JSON.stringify({ geometry: g, points: out }, null, 2));
    for (const p of out) check(`${phase}: wheel at ${p.label} scrolls the transcript`, p.moved < 0, p);
    return out;
  };

  const click = (id) => M.eval(`(() => { const b = document.querySelector('[data-testid=${id}]'); if (!b) return false; b.click(); return true; })()`);
  const leftovers = () => M.eval(`(() => ({ dialogs: document.querySelectorAll('[role=dialog],[role=alertdialog]').length, scrims: [...document.querySelectorAll('body *')].filter((e) => { const c = getComputedStyle(e); return c.position === 'fixed' && e.getBoundingClientRect().width >= innerWidth - 2 && e.getBoundingClientRect().height >= innerHeight - 2 && c.pointerEvents !== 'none'; }).map((e) => e.tagName.toLowerCase() + '.' + String(e.className).slice(0, 60)), bodyPE: getComputedStyle(document.body).pointerEvents, bodyOverflow: getComputedStyle(document.body).overflow, inert: document.querySelectorAll('[inert],[aria-hidden=true][data-aria-hidden]').length }))()`);

  await probe('finished-chat');
  // Chat -> Terminal -> Chat on a quiet chat.
  log('toggle terminal', await click('chat-cli-toggle')); await until('terminal view', () => M.eval(`!${SC} && !!document.querySelector('[data-testid=chat-cli-chat]')`), 10000);
  log('terminal shown', JSON.stringify(await M.eval(`({ term: !!document.querySelector('[data-chat-terminal],[data-testid*=terminal]'), scroller: !!${SC} })`)));
  // The terminal could not start (fake): the StartFailure screen. Where do real clicks land?
  const hit = (sel) => M.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return { found: false }; const r = e.getBoundingClientRect(); const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2); const t = document.elementFromPoint(x, y); const chain = []; for (let n = t; n && chain.length < 5; n = n.parentElement) chain.push(n.tagName.toLowerCase() + (n.getAttribute('data-testid') ? '[' + n.getAttribute('data-testid') + ']' : '') + (n.className && typeof n.className === 'string' ? '.' + n.className.split(' ').slice(0, 3).join('.') : '')); return { found: true, x, y, same: t === e || e.contains(t), chain: chain.join(' < ') }; })()`);
  log('hit chat toggle', JSON.stringify(await hit('[data-testid=chat-cli-chat]')));
  const clickReal = async (sel) => { const h = await hit(sel); await M.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: h.x, y: h.y, button: 'left', clickCount: 1 }); await M.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: h.x, y: h.y, button: 'left', clickCount: 1 }); };
  await M.shot(join(OUT, 'failure-screen.png'));
  log('failure buttons', JSON.stringify(await M.eval(`[...document.querySelectorAll('button')].filter((b) => /Retry|Switch to Chat|Back/.test(b.innerText)).map((b) => { const r = b.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return b.innerText.trim() + ' same=' + (t === b || b.contains(t)) + ' top=' + (t ? t.tagName + '.' + String(t.className).slice(0, 50) : null); })`)));
  await clickReal('[data-testid=chat-cli-chat]'); await until('chat back', () => M.eval(`!!${SC}`), 10000);
  log('after real click on Chat', JSON.stringify(await M.eval(`({ scroller: !!${SC}, toggles: [...document.querySelectorAll('[data-testid^=chat-cli]')].map((b) => b.dataset.testid + ':' + b.getAttribute('aria-checked')) })`)));
  await until('scroller back', () => M.eval(`!!${SC}`), 8000);
  { const l = await leftovers(); log('leftovers after terminal round trip', JSON.stringify(l)); check('the way back from a terminal that could not start shows the chat (ticket 1845)', l !== null, l); check('no dialog or full-window layer is left after the round trip', l.dialogs === 0 && l.scrims.length === 0, l); }
  await probe('after-terminal-roundtrip');

  // A working chat: stream, wheel while it streams, then the switch guard (Keep) and (Switch anyway).
  await host.call('session.send', { id: 'long', input: { text: 'stream please', attachments: [] } });
  await until('working', () => M.eval(`window.__idxTest.getState().sessions.long?.status === 'working'`), 15000);
  await sleep(600);
  await probe('streaming');
  log('toggle terminal (guard)', await click('chat-cli-toggle')); await sleep(600);
  log('guard shown', JSON.stringify(await M.eval(`!!document.querySelector('[data-testid=switch-guard]')`)));
  log('keep', await click('switch-keep')); await sleep(800);
  { const l = await leftovers(); log('leftovers after Keep', JSON.stringify(l)); check('no dialog or full-window layer is left after the switch guard (Keep)', l.dialogs === 0 && l.scrims.length === 0, l); }
  await probe('after-guard-keep');

  // Ticket 1869: scrolled up in a long working chat, rows arrive (queued messages) and the text under the eye stays where it is.
  if (!(await M.eval(`window.__idxTest.getState().sessions.long?.status === 'working'`))) {
    await host.call('session.send', { id: 'long', input: { text: 'stream again', attachments: [] } });
    await until('working again', () => M.eval(`window.__idxTest.getState().sessions.long?.status === 'working'`), 15000);
    await sleep(600);
  }
  await M.eval(`${SC}.scrollTop = ${SC}.scrollHeight`); await sleep(200);
  const g = await geometry();
  const [sl, st, sr, sb] = g.scroller;
  for (let i = 0; i < 4; i++) { await M.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: Math.round((sl + sr) / 2), y: Math.round((st + sb) / 2), deltaX: 0, deltaY: -400 }); await sleep(40); }
  await sleep(400);
  const eye = () => M.eval(`(() => { const sc = ${SC}; const edge = sc.getBoundingClientRect().top; const rows = [...document.querySelectorAll('[role=log] > [data-row-id]')];
    const want = window.__eyeRow; const row = want ? rows.find((r) => r.getAttribute('data-row-id') === want) : rows.find((r) => r.getBoundingClientRect().bottom > edge + 1);
    if (row) window.__eyeRow = row.getAttribute('data-row-id');
    return { id: row?.getAttribute('data-row-id') ?? null, top: row ? row.getBoundingClientRect().top - edge : null, mounted: rows.length, fromBottom: Math.round(sc.scrollHeight - sc.clientHeight - sc.scrollTop) }; })()`);
  const before = await eye();
  for (let i = 0; i < 6; i++) { await host.call('session.send', { id: 'long', input: { text: `while you read ${i}`, attachments: [] } }); await sleep(300); }
  await sleep(600);
  const after = await eye();
  log('reading back', JSON.stringify({ before, after }));
  check('reading back: the reader is scrolled up', before.fromBottom > 500, before);
  check('reading back: rows arrived', after.mounted >= before.mounted + 6, { before, after });
  check('reading back: the text under the eye moved 0 to 1 px (ticket 1869)', after.top !== null && Math.abs(after.top - before.top) <= 1, { before, after, moved: after.top === null ? 'row gone' : after.top - before.top });
  writeFileSync(join(OUT, 'chat-scroll-check.json'), JSON.stringify({ checks }, null, 2));
  host.close(); // an open host socket keeps this script alive after the app is gone
  const failed = checks.filter((c) => !c.ok);
  console.log(`chat-scroll-check: ${checks.length - failed.length}/${checks.length} passed`);
  if (failed.length) process.exitCode = 1;
} catch (err) {
  console.error('chat-scroll-check crashed:', err);
  process.exitCode = 1;
} finally {
  await run?.close().catch(() => {});
}
