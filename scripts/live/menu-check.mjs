#!/usr/bin/env node
// Menu / popover anchoring live check (IDX-161): run before a release, after `pnpm build`.
//
//   node scripts/live/menu-check.mjs [outDir]      (pnpm live:menus)
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; never the user's data, Keychain or screen).
// Opens EVERY menu / popover / tooltip / context menu it can reach and asserts, from the real layout:
//   - the floating box is fully inside the window;
//   - it sits next to its trigger (a few px gap, above / below / beside, never covering it);
//   - for above / below placements the trigger's centre lies over the box (so a menu for a button at the far right never
//     lands mid-window: the IDX-161 "chat ⋯ opens in the middle of the chat" bug class).
// Triggers are found generically (every `aria-haspopup`, every row's right-click, tooltips on icon buttons, links, the
// composer lists, ⌘K) in: the main window (chat, Settings, panels), a project window, a chat pop-out, and at 900x520,
// 1440x900 and 3840x2160, with the chat scrolled. Captures (both themes for the chat menu) and results JSON go to outDir.
// Exit 0 only when every check passes.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import * as nav from './nav.mjs';
import { hostRpc, launch, log, rendererFor, results, sleep, until, openAllProjects, revealChatRow, livePorts } from './lib.mjs';
import { LAYOUT } from '../../packages/protocol/src/config.ts';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-menus-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-menus-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
const GAP_MAX = 14; // floatOffset is 6; allow for rounding and the top-bar clamp
const SIZES = [{ name: '1440x900', width: 1440, height: 900 }, { name: '900x520', width: 900, height: 520 }, { name: '3840x2160', width: 3840, height: 2160 }];

/** Page side: rect helper and the floating layer currently open. */
const PAGE = `(() => {
  if (window.__mc) return true;
  const R = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; };
  window.__mc = {
    R,
    floats: () => [...document.querySelectorAll('[role=menu], [role=tooltip], [role=dialog]:not([aria-modal=true]), [data-composer-menu]')].filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden'),
    visible: (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; },
    close: async () => {
      for (const t of [document.activeElement, document]) t?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 260));
    },
  };
  return true;
})()`;

/** Node side: is `f` (floating) well placed against `t` (trigger) in a vw x vh window? Returns a list of problems. */
export function judge(f, t, vw, vh, { loose = false, span = false } = {}) {
  const bad = [];
  const e = 0.75;
  if (f.l < -e || f.t < -e || f.r > vw + e || f.b > vh + e) bad.push(`outside window (${[f.l, f.t, f.r, f.b].map(Math.round)} in ${vw}x${vh})`);
  if (!t) return bad;
  const below = f.t >= t.b - 1; const above = f.b <= t.t + 1;
  const right = f.l >= t.r - 1; const left = f.r <= t.l + 1;
  if (!below && !above && !right && !left) { if (!loose) bad.push('covers its trigger'); return bad; }
  const gap = below ? f.t - t.b : above ? t.t - f.b : right ? f.l - t.r : t.l - f.r;
  if (gap > GAP_MAX) bad.push(`${Math.round(gap)}px from its trigger (${below ? 'below' : above ? 'above' : right ? 'right of' : 'left of'})`);
  if (below || above) {
    const cx = (t.l + t.r) / 2;
    const overCentre = cx >= f.l - 2 && cx <= f.r + 2;
    const overSpan = f.r >= t.l - 2 && f.l <= t.r + 2;
    if (span ? !overSpan : !overCentre) bad.push(`not over its trigger horizontally (trigger centre ${Math.round(cx)}, box ${Math.round(f.l)}..${Math.round(f.r)})`);
  } else {
    const cy = (t.t + t.b) / 2;
    if (cy < f.t - 2 || cy > f.b + 2) bad.push(`not beside its trigger vertically (trigger centre ${Math.round(cy)}, box ${Math.round(f.t)}..${Math.round(f.b)})`);
  }
  return bad;
}

/**
 * Opens one thing: `ref` is a JS expression for the trigger element, `open` a JS expression (default `ref.click()`).
 * The newest floating layer's box is judged against the trigger.
 */
async function probe(C, ctx, name, { ref, open, loose = false, span = false, expect = true, optional = false, wait = 450, shot }) {
  const label = `${ctx.tag} ${name}`;
  try {
    await C.eval(PAGE);
    const r = await C.eval(`(async () => {
      const t = ${ref};
      if (!t) return { missing: true };
      t.scrollIntoView?.({ block: 'nearest' });
      const before = new Set(__mc.floats());
      let tr = __mc.R(t);
      ${open ?? 't.click();'}
      await new Promise((r) => setTimeout(r, ${wait}));
      const fl = __mc.floats().filter((e) => !before.has(e));
      const f = fl.at(-1);
      // A composer chip's menu clears the message box ([data-float-clear]), not the chip's own edge.
      // Horizontal alignment stays the chip; the gap is measured from that box.
      if (f) {
        const clear = t.closest('[data-float-clear], .composer-surface');
        if (clear) {
          const b = clear.getBoundingClientRect();
          const fr = f.getBoundingClientRect();
          if (fr.bottom <= b.top + 2) tr = { ...tr, t: b.top, b: b.top };
          else if (fr.top >= b.bottom - 2) tr = { ...tr, t: b.bottom, b: b.bottom };
        }
      }
      return { t: tr, f: f ? __mc.R(f) : null, n: fl.length, vw: innerWidth, vh: innerHeight, role: f?.getAttribute('role') ?? null, label: f?.getAttribute('aria-label') ?? f?.innerText?.slice(0, 30) ?? null };
    })()`);
    if (r.missing) { if (!optional) check(`${label}: trigger exists`, false); else log('skip (not on screen at this size)', label); return null; }
    if (!r.f) { if (expect) check(`${label}: opens`, false, { trigger: r.t }); await C.eval('__mc.close()'); return null; }
    const bad = judge(r.f, r.t, r.vw, r.vh, { loose, span });
    check(`${label}: anchored to its trigger and inside the window`, bad.length === 0, bad.length ? { problems: bad, trigger: r.t, box: r.f, role: r.role, label: r.label } : undefined);
    if (shot) await C.shot(join(OUT, `${shot}.png`));
    await C.eval('__mc.close()');
    return r;
  } catch (err) {
    check(`${label}: probe ran`, false, String(err).slice(0, 200));
    await C.eval('__mc.close()').catch(() => undefined);
    return null;
  }
}

/** Every `aria-haspopup` trigger on screen, one by one (re-queried each time: opening may re-render). */
async function allMenus(C, ctx) {
  await C.eval(PAGE);
  const n = await C.eval(`[...document.querySelectorAll('[aria-haspopup="menu"]:not(:disabled)')].filter((e) => __mc.visible(e) || e.closest('[class*=opacity-0]')).length`);
  for (let i = 0; i < n; i++) {
    const sel = `[...document.querySelectorAll('[aria-haspopup="menu"]:not(:disabled)')].filter((e) => __mc.visible(e) || e.closest('[class*=opacity-0]'))[${i}]`;
    const nm = await C.eval(`(() => { const e = ${sel}; return e ? (e.getAttribute('aria-label') || e.innerText || e.tagName).trim().slice(0, 40) : null; })()`);
    if (nm === null) continue;
    await probe(C, ctx, `menu "${nm}" (#${i})`, { ref: sel });
  }
  return n;
}

/** Tooltips: hover every icon-only button for the delay, judge the tooltip against it. */
async function allTooltips(C, ctx, max = 40) {
  await C.eval(PAGE);
  const n = Math.min(max, await C.eval(`[...document.querySelectorAll('button[aria-label]')].filter((e) => __mc.visible(e)).length`));
  for (let i = 0; i < n; i++) {
    const sel = `[...document.querySelectorAll('button[aria-label]')].filter((e) => __mc.visible(e))[${i}]`;
    const nm = await C.eval(`${sel}?.getAttribute('aria-label') ?? null`);
    if (nm === null) continue;
    await probe(C, ctx, `tooltip "${nm}" (#${i})`, { ref: sel, wait: 800, expect: false, loose: false,
      open: `t.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })); t.dispatchEvent(new PointerEvent('pointerenter', { bubbles: false })); t.focus();` });
  }
}

const rowContext = (sel, key) => ({ ref: `document.querySelector(${JSON.stringify(sel)})`, open: `t.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: ${key?.x ?? 'tr.l + 20'}, clientY: ${key?.y ?? 'tr.t + 8'} }));`, loose: true });

let run;
try {
  // ---------- first launch: projects through the host ----------
  run = await launch(DIR, PORTS);
  let host = await hostRpc(DIR);
  const { mkdirSync: mk, writeFileSync: wf } = await import('node:fs');
  const mkProject = async (name) => { const path = join(DIR, 'projects', name); mk(path, { recursive: true }); wf(join(path, 'README.md'), '# hi\n'); wf(join(path, 'index.html'), '<h1>hi</h1>'); return host.call('project.create', { path }); };
  const p1 = await mkProject('alpha');
  const p2 = await mkProject('beta');
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);

  // ---------- seed: a long chat with a link and a file path, so the transcript scrolls ----------
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  const sess = (id, projectId, title) => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at)
    VALUES (?, ?, 'personal', 'claude', ?, 'idle', NULL, ?, ?, ?)`).run(id, projectId, title, now - 60_000, now - 60_000, now - 1000);
  let ts = now - 50_000;
  const msg = (sid, id, role, parts) => db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(id, sid, role, JSON.stringify(parts), ts++);
  sess('chat-a', p1.id, 'Menu anchor chat');
  for (let i = 0; i < 24; i++) {
    msg('chat-a', `u${i}`, 'user', [{ type: 'text', text: `Question ${i}: where is the thing?` }]);
    msg('chat-a', `a${i}`, 'assistant', [{ type: 'text', text: i === 23 ? 'See https://example.com/docs and open README.md for the details.\n\n' + 'More text. '.repeat(30) : `Answer ${i}. ` + 'Some words here. '.repeat(40) }]);
  }
  sess('chat-b', p1.id, 'Second chat');
  sess('chat-c', p2.id, 'Beta chat');
  db.close();

  // ---------- relaunch on the seeded data ----------
  run = await launch(DIR, PORTS);
  host = await hostRpc(DIR);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const setSize = async (id, s) => { await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(id)}, {x:0,y:0,width:${s.width},height:${s.height}})`); await sleep(700); };
  const M = await rendererFor(PORTS, first.id);
  // IDX-1259: the project tab strip and its prefs are gone; the page still reloads once so the absence check below runs on a fresh window.
  await M.eval(`location.reload()`);
  await until('window ready after reload', () => M.eval(`!!window.__idxTest`), 30000);
  await openAllProjects(M);
  await until('sidebar', () => M.eval(`document.querySelectorAll('[data-project-row]').length >= 2`));
  const theme = (C, t) => C.eval(`document.documentElement.dataset.theme = ${JSON.stringify(t)}`);
  const transcriptMisses = [];
  const openChat = async (C, id, project) => {
    // IDX-1593: the sidebar is one column of Chats and Projects now, so a row may sit in a fold; open the chat through the store (nav.chat) and wait for its transcript.
    await nav.leaveSettings(C, 3000).catch(() => undefined); // IDX-1593: Settings is a full-window page
    await nav.closePanes(C).catch(() => undefined); // IDX-1593: with panels open the chat column can be swapped for the panel (no transcript to wait for)
    await nav.chat(C, id, { projectId: project });
    // IDX-1609 (QA-18, IDX-1615): wait for the transcript as a STATE (up to 20 s under load) and record a miss, so a blank chat after Settings is caught, not skipped.
    await until('chat open', () => C.eval(`!!document.querySelector('[role=log]')`), 20000).catch(() => { transcriptMisses.push(id); });
    await sleep(500);
  };
  const scrollChat = (C, frac) => C.eval(`(() => { const log = document.querySelector('[role=log]'); const s = [...document.querySelectorAll('*')].find((e) => e.scrollHeight > e.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(e).overflowY) && e.contains(log)); if (s) s.scrollTop = s.scrollHeight * ${frac}; return !!s; })()`);

  await openChat(M, 'chat-a');
  for (const size of SIZES) {
    const ctx = { tag: `[main ${size.name}]` };
    await setSize(first.id, size);
    if (!(await M.eval(`!!document.querySelector('[role=log]')`))) await openChat(M, 'chat-a');
    await scrollChat(M, 0.5);
    await sleep(300);

    // the reported bug: the Chat menu trigger, dark and light
    for (const t of ['dark', 'light']) {
      await theme(M, t);
      // ticket 632: the title chevron is gone (it opened the same menu as ⋯).
      await probe(M, ctx, `chat ⋯ button (${t})`, { ref: `document.querySelector('[aria-label="More chat actions"]')`, shot: size.name === '1440x900' ? `chat-menu-dots-${t}` : undefined });
    }
    await theme(M, 'dark');
    const n = await allMenus(M, ctx);
    check(`${ctx.tag} found menu triggers on screen`, n >= 5, { n, ...(n >= 5 ? {} : { screen: await M.eval(`document.body.innerText.slice(0, 160).replace(/\\s+/g, ' ')`) }) });
    if (size.name !== '3840x2160') await allTooltips(M, ctx);

    // Under 1100px the sidebar is an icon rail; the full list opens over the page.
    if (!(await M.eval(`(() => { const e = document.querySelector('[data-project-row]'); if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= innerWidth; })()`))) {
      await M.eval(`[...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Toggle sidebar')?.click()`);
      await until('sidebar over the page', () => M.eval(`(() => { const e = document.querySelector('[data-project-row]'); if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= innerWidth; })()`), 8000);
    }
    await probe(M, ctx, 'sidebar project row (right-click)', rowContext('[data-project-row] [data-project-open]'));
    await probe(M, ctx, 'sidebar chat row (right-click)', rowContext('[data-chat-row="chat-a"] button'));
    // IDX-1259: the header no longer draws project tabs, so there is no strip-tab menu to probe; the project menu is the sidebar line's (probed above).
    // With the sidebar hidden the header must carry no tab strip. Under the wide threshold the sidebar is an icon rail and there is no hidden state to test.
    const wideNow = await M.eval(`innerWidth >= ${LAYOUT.sidebar.narrowBelow}`);
    if (wideNow) {
      await M.eval(`window.__idxTest.setState({ sidebarOpen: false })`);
      const noTabs = await until('no project tabs in the header', () => M.eval(`!document.querySelector('header [data-strip-tab], header [role=tablist][aria-label=Projects]')`), 4000);
      check(`${ctx.tag} sidebar hidden: the header draws no project tab strip (IDX-1259)`, noTabs);
      await M.eval(`window.__idxTest.setState({ sidebarOpen: true })`); await sleep(400);
    }
    // ticket 639: the menu model on the project and chat menus: at most 12 rows, nothing dimmed, one line per row, Close / Archive last.
    if (size.name === '1440x900') {
      const shape = async (open) => {
        await M.eval(open);
        await until('menu rows', () => M.eval(`document.querySelector('[role=menu] [role=menuitem], [role=menu] [role=menuitemcheckbox]') ? true : null`), 4000);
        const r = await M.eval(`(() => { const m = document.querySelector('[role=menu]'); if (!m) return null; const rows = [...m.querySelectorAll('[role=menuitem], [role=menuitemcheckbox]')]; return { rows: rows.map((e) => (e.querySelector('[id$="-label"]')?.innerText ?? e.innerText).trim()), dimmed: rows.filter((e) => e.getAttribute('aria-disabled') === 'true').length, twoLine: rows.filter((e) => [...e.querySelectorAll('[id$="-desc"]')].some((d) => !d.classList.contains('sr-only'))).length }; })()`);
        await M.eval('__mc.close()'); await sleep(200);
        return r;
      };
      // The same project menu from the sidebar's project line (right-click), which is on screen with the sidebar shown.
      const proj = await shape(`(() => { const t = document.querySelector('[data-project-row] [data-project-open]'); const b = t.getBoundingClientRect(); t.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: b.left + 8, clientY: b.top + 8 })); })()`);
      check(`${ctx.tag} project menu: <= 12 rows, nothing dimmed, one line per row, Close project then Archive last`, !!proj && proj.rows.length <= 12 && proj.dimmed === 0 && proj.twoLine === 0
        && /^Close project/.test(proj.rows.at(-2) ?? '') && /^(Archive project|Discard sandbox)/.test(proj.rows.at(-1) ?? '') && proj.rows.some((x) => x.startsWith('Project settings')), proj);
      const chat = await shape(`document.querySelector('[aria-label="More chat actions"]')?.click()`);
      check(`${ctx.tag} chat menu: <= 12 rows, nothing dimmed, one line per row`, !!chat && chat.rows.length <= 12 && chat.dimmed === 0 && chat.twoLine === 0, chat);
    }

    // composer: model / mode / account chips open upward; slash and @ lists
    const tx = `document.querySelector('[data-testid=composer-slot] textarea')`;
    await probe(M, ctx, 'composer slash list', { ref: tx, open: `t.focus(); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(t, '/'); t.setSelectionRange(1, 1); t.dispatchEvent(new Event('input', { bubbles: true }));`, loose: true });
    await M.eval(`(() => { const t = ${tx}; if (!t) return; const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(t, ''); t.dispatchEvent(new Event('input', { bubbles: true })); })()`);

    // links in the transcript
    await scrollChat(M, 1);
    await sleep(300);
    await probe(M, ctx, 'chat link (right-click)', rowContext('[role=log] a[href^="https://example.com"]'));
    await probe(M, ctx, 'file path in chat (right-click)', { ...rowContext('[role=log] [data-file-link], [role=log] button[data-path]'), expect: false, optional: true });

    // ⌘K palette: inside the window, near the top, centred
    await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }))`);
    await sleep(500);
    const pal = await M.eval(`(() => { const d = document.querySelector('[role=dialog][aria-modal=true]'); if (!d) return null; const r = d.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, vw: innerWidth, vh: innerHeight }; })()`);
    check(`${ctx.tag} ⌘K palette inside the window and centred`, !!pal && judge(pal, null, pal.vw, pal.vh).length === 0 && Math.abs((pal.l + pal.r) / 2 - pal.vw / 2) < 2, pal);
    if (size.name === '1440x900') await M.shot(join(OUT, 'palette-dark.png'));
    await M.eval('__mc.close()');

  }

  // ---------- panels (Files / Browser / Diff / Terminal) at 1440x900 ----------
  await setSize(first.id, SIZES[0]);
  await openChat(M, 'chat-a');
  for (const panel of ['Files', 'Browser', 'Shell', 'Changes']) {
    const opened = await M.eval(`(() => { const b = [...document.querySelectorAll('button, [role=tab]')].find((x) => new RegExp('^' + ${JSON.stringify(panel)} + '$', 'i').test((x.getAttribute('aria-label') || x.innerText || '').trim())); if (b) b.click(); return !!b; })()`);
    if (!opened) continue;
    await sleep(700);
    await allMenus(M, { tag: `[panel ${panel}]` });
    // IDX-565 (supersedes ticket 639's header button): Pop out is never a header button; it is a row of the one panel menu; no one-row ⋯ menus.
    const pop = await M.eval(`({ header: document.querySelectorAll('[data-panel-pop-out], button[aria-label="Pop out to new window"]').length, groups: document.querySelectorAll('[data-group-header]').length, expand: document.querySelectorAll('[data-panel-expand]').length, close: document.querySelectorAll('[data-group-close]').length, oneRow: [...document.querySelectorAll('button[aria-label="File actions"], button[aria-label="Diff actions"], button[aria-label="Terminal actions"]')].length })`);
    check(`[panel ${panel}] no Pop out button in the header, expand and close are icons, no one-row ⋯ menus`, pop.header === 0 && pop.expand > 0 && pop.close > 0 && pop.oneRow === 0, pop);
    if (pop.groups === 0) continue; // this button opened the terminal drawer, not a pane group
    await M.eval(`document.querySelector('[data-group-header]')?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`);
    await sleep(400);
    const rows = await M.eval(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].map((x) => x.innerText.trim().split('\\n')[0])`);
    check(`[panel ${panel}] the pane menu holds Expand (or Restore) and Close (Pop out when the pane has something to pop out)`, rows.some((x) => /^(Expand|Restore)$/.test(x)) && rows.some((x) => /^Close /.test(x)), rows);
    await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await sleep(200);
  }
  // Settings
  await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ',', metaKey: true, bubbles: true }))`);
  await sleep(800);
  if (await M.eval(`/Accounts/.test(document.body.innerText)`)) await allMenus(M, { tag: '[settings 1440x900]' });
  await M.eval(`([...document.querySelectorAll('button')].find((b) => /^Back to /.test((b.innerText || '').trim())) || {}).click?.()`);
  await sleep(500);
  await openChat(M, 'chat-a');
  // file tree row context menu
  await nav.pane(M, 'files'); // IDX-1593: the header toggle opens Files (the Panel tablist is gone)
  await until('file row', () => M.eval(`!!document.querySelector('[role=tree] [role=treeitem], [data-file-row]')`), 8000);
  await probe(M, { tag: '[panel Files]' }, 'file row (right-click)', { ...rowContext('[role=tree] [role=treeitem], [data-file-row], li button[title*="README"]'), expect: false, span: true });

  // ---------- project window and chat pop-out ----------
  const ids = async () => new Set((await run.main.eval('__idxWindows.list()')).map((w) => w.id));
  let before = await ids();
  await M.eval(`window.idx.window.openPlace(${JSON.stringify(p2.id)}, { newWindow: true, sessionId: 'chat-c' })`);
  const pwId = await until('project window', async () => (await run.main.eval('__idxWindows.list()')).find((w) => !before.has(w.id))?.id ?? null);
  const PW = await rendererFor(PORTS, pwId);
  await until('project window ready', () => PW.eval(`!!document.querySelector('[data-placement], [data-home-page], [data-projects-page], [data-new-chat-page]')`));
  for (const size of SIZES.slice(0, 2)) {
    await setSize(pwId, size);
    await allMenus(PW, { tag: `[project window ${size.name}]` });
  }
  before = await ids();
  await M.eval(`window.idx.views.popOut({ kind: 'session', projectId: ${JSON.stringify(p1.id)}, ref: { sessionId: 'chat-a' } })`);
  const poId = await until('pop-out', async () => (await run.main.eval('__idxWindows.list()')).find((w) => !before.has(w.id))?.id ?? null);
  const PO = await rendererFor(PORTS, poId);
  await until('pop-out ready', () => PO.eval(`!!document.querySelector('[data-testid=view-window]') && !!document.querySelector('[role=log]')`), 15000);
  for (const size of SIZES.slice(0, 2)) {
    await setSize(poId, size);
    const ctx = { tag: `[pop-out ${size.name}]` };
    await allMenus(PO, ctx);
    await allTooltips(PO, ctx, 20);
  }
  check('every chat opened after Settings or a panel showed its transcript within 20 s (IDX-1615)', transcriptMisses.length === 0, transcriptMisses);
  host.close();
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  if (run) await run.close();
}
writeFileSync(join(OUT, 'menu-check.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);
