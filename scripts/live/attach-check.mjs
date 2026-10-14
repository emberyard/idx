#!/usr/bin/env node
// Image attach live check (ticket 224): run before a release that touches the composer, attachments or the file scheme, after `pnpm build`.
//
//   node scripts/live/attach-check.mjs [outDir]
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; never the user's data, Keychain, clipboard or screen).
// Root cause it guards: a picture attached from anywhere but a project folder (a macOS screenshot in /var/folders/…/TemporaryItems,
// Downloads, Claude's own /private/tmp/…/images/1.png) was refused by the app's file scheme, so its thumbnail was a blank box with
// no message. Every attached image is now COPIED into the app's own folder first. Fixtures live in a scratch folder under the
// system temp dir (outside every served folder, like the real temp screenshot folder) and go through the real paste-a-path flow:
//   1. a name with the narrow no-break space, spaces and parentheses; a 4K and a 2x Retina PNG; a `@2x` name; a TIFF; every
//      thumbnail loads from IDX's own folder, in its real proportions (long edge capped at the model limit), size in its title;
//   2. a file blocked from reading (mode 000) is an error chip with the file name and the reason (not a toast, not blank);
//      Send is held until Retry (after the block is lifted) or Remove; Retry brings it in;
//   3. the originals are DELETED after attaching: the composer still shows them, the send keeps them, a renderer reload keeps them;
//   4. an old message whose picture is outside the served folders (and one that is gone) shows an error row with its name and Retry;
//      Retry on the one that still exists re-attaches it from a copy; the gone one says so;
//   5. a click enlarges a picture with its pixel size.
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { hostRpc, launch, log, rendererFor, results, sleep, until } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-attach-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-attach-scratch-')));
const PORT_OFFSET = Number(process.env.IDX_LIVE_PORT_OFFSET ?? 0);
const PORTS = { cdp: 9511 + PORT_OFFSET, inspector: 9512 + PORT_OFFSET };
const { list, check } = results();

function solidPng(width, height) {
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = table[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc(body), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.alloc(1 + width * 3, 0x7f); row[0] = 0;
  const raw = Buffer.alloc(row.length * height);
  for (let y = 0; y < height; y++) row.copy(raw, y * row.length);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// ---------- fixtures: outside every served folder ----------
const TEMP = join(DIR, 'TemporaryItems', 'NSIRD_screencaptureui_ab12');
mkdirSync(TEMP, { recursive: true });
const NNBSP_NAME = 'Screenshot 2026-10-14 at 8.43.11 PM (2).png';
const fx = {
  nnbsp: join(TEMP, NNBSP_NAME),
  k4: join(TEMP, 'Big 4K shot.png'),
  retina: join(TEMP, 'Retina 2880x1800.png'),
  at2x: join(TEMP, 'icon@2x.png'),
  tiff: join(TEMP, 'clip copy.tiff'),
  locked: join(TEMP, 'locked.png'),
};
writeFileSync(fx.nnbsp, solidPng(640, 360));
writeFileSync(fx.k4, solidPng(3840, 2160));
writeFileSync(fx.retina, solidPng(2880, 1800));
writeFileSync(fx.at2x, solidPng(100, 50));
writeFileSync(join(TEMP, 'seed.png'), solidPng(120, 80));
execFileSync('sips', ['-s', 'format', 'tiff', join(TEMP, 'seed.png'), '--out', fx.tiff], { stdio: 'ignore' });
writeFileSync(fx.locked, solidPng(64, 64));
chmodSync(fx.locked, 0o000);
const legacyAlive = join(DIR, 'old claude images', '1.png');
mkdirSync(join(DIR, 'old claude images'));
writeFileSync(legacyAlive, solidPng(200, 100));
const legacyGone = join(DIR, 'gone-forever', '2.png');
const EXPECT = { // [long edge, short edge] of the copy the chat holds (long edge capped at COMPOSER.imageMaxLongEdgePx = 2576)
  [NNBSP_NAME]: [640, 360], 'Big 4K shot.png': [2576, 1449], 'Retina 2880x1800.png': [2576, 1610], 'icon@2x.png': [100, 50],
};

let run;
try {
  run = await launch(DIR, PORTS);
  let host = await hostRpc(DIR);
  const proj = await host.call('project.createSandbox', { asProject: true, name: 'attach check' });
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);

  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  const sess = (id, title) => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at, transcript_mark)
    VALUES (?, ?, 'personal', 'claude', ?, 'idle', NULL, ?, ?, ?, NULL)`).run(id, proj.id, title, now - 60_000, now - 60_000, now - 1000);
  const msg = (sessionId, id, role, parts, ts) => db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(id, sessionId, role, JSON.stringify(parts), ts);
  sess('chat-new', 'attach flow');
  sess('chat-old', 'old pictures');
  msg('chat-old', 'o-1', 'user', [{ type: 'text', text: 'see these' }, { type: 'image', path: legacyAlive }, { type: 'image', path: legacyGone }], now - 5000);
  msg('chat-old', 'o-2', 'assistant', [{ type: 'text', text: 'I can see them.' }], now - 4000);
  db.close();

  run = await launch(DIR, PORTS);
  host = await hostRpc(DIR);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:960})`);
  const M = await rendererFor(PORTS, first.id);
  await until('sidebar', () => M.eval(`document.querySelectorAll('[data-project-row]').length >= 1`));
  await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`);
  const openChat = async (re) => {
    await until(`chat row ${re}`, () => M.eval(`!![...document.querySelectorAll('[data-chat-row] button')].find((b) => /${re}/i.test(b.innerText))`));
    await M.eval(`[...document.querySelectorAll('[data-chat-row] button')].find((b) => /${re}/i.test(b.innerText))?.click()`);
    await sleep(700);
  };
  const pastePaths = (paths) => M.eval(`(() => {
    const box = document.querySelector('textarea[aria-label=Message]'); box.focus();
    const dt = new DataTransfer(); dt.setData('text/plain', ${JSON.stringify(paths.join('\n'))});
    box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  })()`);
  const strip = () => M.eval(`(() => {
    const items = [...document.querySelectorAll('ul[aria-label=Attachments] > li')];
    return items.map((li) => {
      const img = li.querySelector('img[data-image-chip]');
      const err = li.querySelector('[data-image-error]');
      return { loaded: !!img && img.complete && img.naturalWidth > 0, w: img?.naturalWidth ?? 0, h: img?.naturalHeight ?? 0, src: img ? decodeURIComponent(img.src) : null,
        title: li.querySelector('button[aria-label^=Preview]')?.title ?? null, error: err ? { name: err.getAttribute('aria-label'), text: err.innerText } : null,
        boxH: img ? Math.round(img.getBoundingClientRect().height) : 0, boxW: img ? Math.round(img.getBoundingClientRect().width) : 0 };
    });
  })()`);

  // ---------- 1 + 2: attach through the real paste-a-path flow ----------
  await openChat('attach flow');
  await until('composer', () => M.eval(`!!document.querySelector('textarea[aria-label=Message]')`));
  await pastePaths([fx.nnbsp, fx.k4, fx.retina, fx.at2x, fx.tiff, fx.locked]);
  await until('six chips', async () => (await strip()).length === 6, 30000);
  await sleep(1500);
  const chips = await strip();
  const store = join(DIR, 'data', 'screenshots');
  const stored = (c) => c.src?.startsWith(`idx-file://local${store}/`);
  const byName = (name) => chips.find((c) => c.title?.startsWith(name));
  for (const [name, [w, h]] of Object.entries(EXPECT)) {
    const c = byName(name);
    check(`1 "${name}": loads from the app's own folder at ${w}x${h}, size in its title`, !!c && c.loaded && stored(c) && c.w === w && c.h === h && c.title.endsWith(`${w} × ${h}`), c);
  }
  const tiff = byName('clip copy');
  check('1 TIFF (clipboard/Finder format) becomes a PNG copy that loads', !!tiff && tiff.loaded && stored(tiff) && tiff.src.endsWith('.png') && tiff.w === 120 && tiff.h === 80, tiff);
  const shape = chips.filter((c) => c.loaded && c.h > 0).map((c) => [c.w / c.h, c.boxW / c.boxH]);
  check('1 thumbnails keep each picture\'s proportions (no square crop)', shape.length === 5 && shape.every(([natural, box]) => Math.abs(natural - box) < 0.08), shape);
  const files = readdirSync(store, { recursive: true }).join('|');
  check('1 the copy keeps the original name, narrow no-break space included', files.includes(NNBSP_NAME), files.slice(0, 300));
  const locked = chips.find((c) => c.error);
  check('2 a file macOS blocked reading is an error chip with its name and reason (not blank, not just a toast)', !!locked && /locked\.png/.test(locked.error.name) && /did not allow reading/.test(locked.error.text) && /Retry/.test(locked.error.text), locked);
  const toasts = await M.eval(`document.body.innerText.includes("Couldn't attach")`);
  check('2 no toast to miss: the chip is the message', toasts === false);
  await M.eval(`(() => { const box = document.querySelector('textarea[aria-label=Message]'); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(box, 'look at these'); box.dispatchEvent(new Event('input', { bubbles: true })); box.focus(); })()`);
  await sleep(200);
  const before = (await host.call('session.messages', { id: 'chat-new' })).messages.length;
  await M.eval(`document.querySelector('button[aria-label=Send]')?.click()`);
  await sleep(900);
  const held = (await host.call('session.messages', { id: 'chat-new' })).messages.length === before;
  check('2 Send is held while a picture failed (nothing sent, the chip stays)', held && (await strip()).some((c) => c.error));
  chmodSync(fx.locked, 0o644);
  await M.eval(`[...document.querySelectorAll('[data-image-error] button')].find((b) => /Retry/.test(b.innerText))?.click()`);
  await until('retry loads', async () => (await strip()).every((c) => !c.error && c.loaded), 15000);
  const after = await strip();
  check('2 Retry (block lifted) brings the picture in from a copy', after.length === 6 && after.every((c) => stored(c)), after.map((c) => c.src));
  await M.shot(join(OUT, 'composer-chips.png'));

  // ---------- 5: enlarge ----------
  await M.eval(`document.querySelector('ul[aria-label=Attachments] button[aria-label^="Preview Big"]')?.click()`);
  await sleep(500);
  const big = await M.eval(`(() => { const d = document.querySelector('[role=dialog]'); const i = d?.querySelector('img'); return d ? { text: d.innerText, w: i?.naturalWidth ?? 0 } : null; })()`);
  check('5 a click enlarges the picture with its pixel size', !!big && big.w === 2576 && /2576 × 1449 px/.test(big.text), big);
  await M.eval(`document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await sleep(300);

  // ---------- 3: originals deleted, then sent, then the renderer reloads ----------
  chmodSync(fx.locked, 0o644);
  rmSync(TEMP, { recursive: true, force: true });
  const kept = await strip();
  check('3 originals deleted: the composer still shows every picture', kept.length === 6 && kept.every((c) => c.loaded), kept.map((c) => c.loaded));
  await M.eval(`document.querySelector('button[aria-label=Send]')?.click()`);
  await until('user message', async () => (await host.call('session.messages', { id: 'chat-new' })).messages.some((m) => m.role === 'user'), 15000);
  await sleep(1500);
  const sent = (await host.call('session.messages', { id: 'chat-new' })).messages.find((m) => m.role === 'user');
  const imgParts = sent.parts.filter((p) => p.type === 'image');
  check('3 the sent message holds 6 images, all under the app folder (never the temp path)', imgParts.length === 6 && imgParts.every((p) => p.path.startsWith(store)), imgParts.map((p) => p.path));
  const bubble = () => M.eval(`(() => [...document.querySelectorAll('[role=log] [aria-label="Attached images"] img')].map((i) => ({ ok: i.complete && i.naturalWidth > 0, w: i.naturalWidth })))()`);
  const inChat = await bubble();
  check('3 the transcript shows all six thumbnails', inChat.length === 6 && inChat.every((i) => i.ok), inChat);
  await M.send('Page.reload');
  await sleep(2500);
  await until('composer again', () => M.eval(`!!document.querySelector('[role=log]')`), 30000);
  await openChat('attach flow');
  await until('thumbnails after reload', async () => { const r = await bubble(); return r.length === 6 && r.every((i) => i.ok); }, 20000);
  check('3 after a reload (originals still deleted) every thumbnail still loads', (await bubble()).every((i) => i.ok));
  await M.shot(join(OUT, 'transcript-after-reload.png'));

  // ---------- 4: an old message with pictures outside the served folders ----------
  await openChat('old pictures');
  await until('error rows', () => M.eval(`document.querySelectorAll('[role=log] [data-image-error]').length === 2`), 20000);
  const rows = await M.eval(`[...document.querySelectorAll('[role=log] [data-image-error]')].map((e) => ({ label: e.getAttribute('aria-label'), hasRetry: /Retry/.test(e.innerText) }))`);
  check('4 old pictures that cannot load show their names and Retry (never blank)', rows.length === 2 && rows.every((r) => r.hasRetry) && rows.some((r) => /1\.png/.test(r.label)) && rows.some((r) => /2\.png/.test(r.label)), rows);
  await M.eval(`[...document.querySelectorAll('[role=log] [data-image-error]')].find((e) => /1\\.png/.test(e.getAttribute('aria-label')))?.querySelector('button')?.click()`);
  await until('rescued', () => M.eval(`(() => { const i = [...document.querySelectorAll('[role=log] [aria-label="Attached images"] img')].find((x) => x.complete && x.naturalWidth === 200); return !!i && decodeURIComponent(i.src).includes('/data/screenshots/'); })()`), 15000);
  await M.eval(`[...document.querySelectorAll('[role=log] [data-image-error]')].find((e) => /2\\.png/.test(e.getAttribute('aria-label')))?.querySelector('button')?.click()`);
  const gone = await until('gone says so', () => M.eval(`(() => { const e = [...document.querySelectorAll('[role=log] [data-image-error]')].find((x) => /2\\.png/.test(x.getAttribute('aria-label'))); return e && /not found/.test(e.innerText) ? e.innerText : null; })()`), 10000);
  check('4 Retry on an old picture that still exists re-attaches it from a copy; one that is gone says "not found"', !!gone, gone);
  await M.shot(join(OUT, 'old-pictures.png'));
  host.close();
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  if (run) await run.close();
  try { chmodSync(fx.locked, 0o644); } catch { /* removed */ }
}
writeFileSync(join(OUT, 'attach-check.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);
