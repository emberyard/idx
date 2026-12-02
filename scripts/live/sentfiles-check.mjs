#!/usr/bin/env node
// Sent-files block live check (ticket 380 / 381). Run after `pnpm build`:   scripts/live/live-lock.sh sentfiles pnpm live:sentfiles [outDir]
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only). One seeded chat: Claude sends a tall PNG (a phone-screen
// capture), a wide PNG, an HTML page, a CSV and a file that is gone, with a "Left / Right" caption, then writes the text that introduces them.
// Checks: the files sit UNDER that text (inside the answer, above its action row); the tall picture is a readable thumbnail (up to 320 CSS px
// wide, cropped to its top) with name, kind, pixel size and file size; the HTML / CSV are cards with kind and size; the missing file is a calm
// card; click opens in Details; the Retry tip opens below the row and never covers the answer text. Pictures (CDP only) at 5120x2880, 2560x1440
// and 1280x800, light and dark, go to outDir. Exit 0 only when every check passes.
import { deflateSync } from 'node:zlib';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hostRpc, launch, log, rendererFor, results, sleep, until, openProject, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-sentfiles-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-sentfiles-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
let run; let M; let first;

/** A real PNG (RGB, a banded gradient with dark text-like rows) so thumbnails look like a screen capture; no dependencies. */
function png(w, h) {
  const crc = (buf) => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } let x = 0xffffffff; for (const b of buf) x = t[(x ^ b) & 0xff] ^ (x >>> 8); return (x ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const o = y * (w * 3 + 1) + 1 + x * 3;
      const line = Math.floor(y / 14) % 2 === 0 && x > w * 0.08 && x < w * (0.35 + 0.5 * ((Math.floor(y / 14) * 37) % 10) / 10);
      const band = Math.floor(y / (h / 6)) % 2 === 0;
      raw[o] = line ? 40 : band ? 238 : 226; raw[o + 1] = line ? 44 : band ? 242 : 232; raw[o + 2] = line ? 52 : band ? 250 : 240;
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const TEXT = "I've sent two things: the five product screens as an HTML page, and the top of the session card as a picture. The CSV has the raw numbers.";
try {
  run = await launch(DIR, PORTS);
  let host = await hostRpc(DIR);
  const proj = await host.call('project.createSandbox', { asProject: true, name: 'sent files check' });
  host.close();
  await run.close();
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  const P = proj.path;
  mkdirSync(join(P, 'design'), { recursive: true });
  writeFileSync(join(P, 'card-top.png'), png(585, 1266));
  writeFileSync(join(P, 'wide.png'), png(1280, 480));
  writeFileSync(join(P, 'design/fitness-screens-v0.html'), '<h1>Screens</h1>' + '<p>row</p>'.repeat(900));
  writeFileSync(join(P, 'numbers.csv'), 'a,b\n' + '1,2\n'.repeat(400));
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at)
    VALUES ('chat-s', ?, 'personal', 'claude', 'Sent files check', 'idle', NULL, ?, ?, ?)`).run(proj.id, now - 900000, now - 900000, now - 1000);
  let ts = now - 800000;
  const msg = (id, role, parts) => db.prepare('INSERT INTO messages (id, session_id, role, parts, ts, parent_tool_use_id) VALUES (?, ?, ?, ?, ?, ?)').run(id, 'chat-s', role, JSON.stringify(parts), (ts += 4000), null);
  msg('u1', 'user', [{ type: 'text', text: 'can i view them in here?' }]);
  msg('a1', 'assistant', [{ type: 'tool_use', id: 'send', name: 'SendUserFile', input: { files: ['design/fitness-screens-v0.html', 'card-top.png', 'wide.png', 'numbers.csv', 'gone/old.md'], status: 'normal', display: 'render', caption: 'Left: 5 product screens. Right: top of the session card.' } }]);
  msg('a2', 'tool', [{ type: 'tool_result', id: 'send', output: '5 files delivered to user.', isError: false }]);
  msg('a3', 'assistant', [{ type: 'text', text: TEXT }, { type: 'worked', durationMs: 13000, toolCount: 1 }]);
  db.close();

  run = await launch(DIR, PORTS, {});
  first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  M = await rendererFor(PORTS, first.id);
  await M.eval(`localStorage.setItem('idx.prefs', JSON.stringify({ editor: 'default' })); location.reload()`);
  M = await rendererFor(PORTS, first.id);
  // The icon rail (under 1100 px) has no project rows. Widen, then open the full sidebar if the rail is what came up.
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:40,y:40,width:1600,height:1000}); __idxWindows.focus(${JSON.stringify(first.id)})`);
  await openProject(M, proj.id);
  await until('sidebar wide enough for rows', async () => {
    const rail = await M.eval(`!!document.querySelector('[data-sidebar-rail]')`);
    if (rail) await M.eval(`document.querySelector('button[aria-label="Toggle sidebar"]')?.click()`);
    return M.eval(`document.querySelectorAll('[data-project-row], [data-this-project]').length >= 1`);
  });
  const setSize = async (w, h, dpr) => {
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}}); __idxWindows.focus(${JSON.stringify(first.id)})`);
    await M.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile: false });
    await sleep(900);
  };
  await setSize(1600, 1000, 1);
  await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`);
  await sleep(500);
  await M.eval(`[...document.querySelectorAll('[data-chat-row] button')].find((b) => /Sent files check/i.test(b.innerText))?.click()`);
  await until('chat open', () => M.eval(`document.querySelector('[role=log]')?.innerText.includes('can i view them')`));
  await until('files block', () => M.eval(`document.querySelectorAll('[data-sent-files] li').length === 5`), 15000);
  await until('thumbnails drawn', () => M.eval(`(() => { const imgs = [...document.querySelectorAll('[data-sent-files] img')]; return imgs.length >= 1 && imgs.every((i) => i.complete && i.naturalWidth > 0) ? true : null; })()`), 4000);

  const geo = () => M.eval(`(() => {
    const r = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return { l: Math.round(b.left), t: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height), b: Math.round(b.bottom), r: Math.round(b.right) }; };
    const answer = document.querySelector('[data-answer]');
    const block = document.querySelector('[data-sent-files]');
    const img = document.querySelector('[data-sent-image$="card-top.png"] img');
    const wide = document.querySelector('[data-sent-image$="wide.png"] img');
    const text = (sel) => document.querySelector(sel)?.innerText.replace(/\\s+/g, ' ').trim() ?? null;
    return {
      inAnswer: !!answer && !!block && answer.contains(block),
      textBeforeFiles: !!answer && !!block && [...answer.children].findIndex((c) => c.contains(block)) > 0,
      actionsAfterFiles: !!answer && !!block && (() => { const a = answer.querySelector('[role=group][aria-label="Answer actions"]'); return !!a && !!(block.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING); })(),
      block: r(block), thumb: r(img), wide: r(wide), thumbCropped: document.querySelector('[data-sent-image$="card-top.png"]')?.dataset.cropped === 'true',
      thumbFacts: text('[data-sent-image$="card-top.png"]'), htmlFacts: text('[data-sent-file$="fitness-screens-v0.html"]'), csvFacts: text('[data-sent-file$="numbers.csv"]'), goneFacts: text('[data-sent-file$="old.md"]'),
      htmlLabel: document.querySelector('[data-sent-file$="fitness-screens-v0.html"]')?.getAttribute('aria-label') ?? null,
      listLabel: document.querySelector('[data-sent-files] ul')?.getAttribute('aria-label') ?? null, items: document.querySelectorAll('[data-sent-files] li').length, buttonsPerLi: [...document.querySelectorAll('[data-sent-files] li')].map((li) => li.querySelectorAll('button').length),
      goneMissing: document.querySelector('[data-sent-file$="old.md"]')?.dataset.missing === 'true',
      winW: innerWidth, pageScroll: document.documentElement.scrollWidth > innerWidth + 1,
    };
  })()`);
  let g = await geo();
  check('the files sit under the text that introduces them, inside the answer, above its action row', g.inAnswer && g.textBeforeFiles && g.actionsAfterFiles, g);
  check('the tall picture is a readable thumbnail: 320 css px wide, cropped to its top (not ~60 px)', g.thumb && g.thumb.w >= 300 && g.thumb.w <= 320 && g.thumb.h >= 200 && g.thumbCropped, g.thumb);
  check('the wide picture is shown about 320 wide, uncropped, with its true aspect', g.wide && Math.abs(g.wide.w - 320) <= 3 && Math.abs(g.wide.h - 120) <= 3, g.wide);
  check('the picture says its name, kind, pixel size and file size', /card-top\.png/.test(g.thumbFacts ?? '') && /Image/.test(g.thumbFacts ?? '') && /585×1266/.test(g.thumbFacts ?? '') && /KB|MB/.test(g.thumbFacts ?? ''), g.thumbFacts);
  check('the HTML file is a card with its kind and size, and its accessible name starts with Open', /fitness-screens-v0\.html/.test(g.htmlFacts ?? '') && /HTML page/.test(g.htmlFacts ?? '') && /KB/.test(g.htmlFacts ?? '') && /^Open /.test(g.htmlLabel ?? ''), { facts: g.htmlFacts, label: g.htmlLabel });
  // IDX-1433: the v5 result chip (IDX-1259) shows name and facts only; "Open" is its accessible name (FILE_OPEN.copy.chipTitle), not visible text.
  check('the CSV is a card with kind and size', /Table/.test(g.csvFacts ?? '') && /KB/.test(g.csvFacts ?? ''), g.csvFacts);
  check('the missing file is a calm card that says so (no Open hint)', g.goneMissing && /No longer there/.test(g.goneFacts ?? '') && !/Open/.test(g.goneFacts ?? ''), g.goneFacts);
  // IDX-1433: the visible count heading is retired (the <p> is now the agent's own caption); the list is named "Files sent to you" for readers and has one item per file.
  check('one control per file, the list is named and holds all 5, no page scroll', g.buttonsPerLi.every((n) => n === 1) && /Files sent to you/.test(g.listLabel ?? '') && g.items === 5 && !g.pageScroll, { b: g.buttonsPerLi, label: g.listLabel, items: g.items });

  // click opens in Details (no pop-up window)
  const pt = await M.eval(`(() => { const b = document.querySelector('[data-sent-image$="card-top.png"]').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + 40 }; })()`);
  await M.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y });
  await M.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', buttons: 1, clickCount: 1 });
  await M.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(900);
  const opened = await M.eval(`({ panel: __idxTest.getState().rightPanel, title: document.querySelector('[data-testid=item-title]')?.innerText ?? null, dialogs: document.querySelectorAll('[role=dialog]').length })`);
  check('a click on the picture opens it in Details at full size (no pop-up window)', opened.panel.open && opened.title === 'card-top.png' && opened.dialogs === 0, opened);
  await M.eval(`__idxTest.actions.closeRightPanel?.(); 0`);
  await sleep(400);

  // Retry tip below the row, never over the answer text
  const rb = await M.eval(`(() => { const b = document.querySelector('[data-answer] button[aria-label=Retry]'); b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await M.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rb.x - 6, y: rb.y });
  await M.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rb.x, y: rb.y });
  await until('tooltip', () => M.eval(`!!document.querySelector('[role=tooltip]')`), 5000).catch(() => undefined);
  await sleep(300);
  const tip = await M.eval(`(() => { const t = document.querySelector('[role=tooltip]'); const md = document.querySelector('[data-answer] > :first-child'); const b = document.querySelector('[data-answer] button[aria-label=Retry]'); const tr = t?.getBoundingClientRect(); const mr = md?.getBoundingClientRect(); const br = b.getBoundingClientRect(); return { text: t?.innerText ?? null, tipTop: tr && Math.round(tr.top), btnBottom: Math.round(br.bottom), textBottom: mr && Math.round(mr.bottom), overlapsText: !!tr && !!mr && tr.top < mr.bottom && tr.bottom > mr.top && tr.left < mr.right && tr.right > mr.left }; })()`);
  check('the Retry tip opens below the button and does not cover the answer text', !!tip.text && /Retry/.test(tip.text) && tip.tipTop >= tip.btnBottom - 2 && !tip.overlapsText, tip);
  await M.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });

  // pictures
  for (const [w, h, dpr] of [[5120, 2880, 1], [2560, 1440, 2], [1280, 800, 2]]) {
    await setSize(w, h, dpr);
    for (const theme of ['light', 'dark']) {
      await M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
      await M.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}; document.querySelector('[data-sent-files]')?.scrollIntoView({ block: 'center' })`);
      await sleep(700);
      await M.shot(join(OUT, `sent-${w}-${theme}.png`));
      const gg = await geo();
      check(`${w}x${h} ${theme}: block inside the column, no page scroll`, gg.block && gg.block.r <= gg.winW && !gg.pageScroll, gg.block);
    }
  }
  await M.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: 1, mobile: false });
  const guard = await run.screenGuard();
  check('screen guard: nothing reached the real screen', guard.dialogs.length === 0 && guard.visible.length === 0, guard);
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 700));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  if (run) await run.close();
}
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed. Pictures in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);
