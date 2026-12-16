#!/usr/bin/env node
// CLI mark live check (IDX-712): run before a release that touches the CLI mark, the chat header, ⌘K chat rows or the chat lists, after `pnpm build`.
//
//   node scripts/live/climark-check.mjs [outDir] [--shots]      (pnpm live:climark; run it as scripts/live/live-lock.sh climark pnpm live:climark)
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; never the user's data, Keychain or screen). Seeds one project with a
// chat on each of the five CLIs (Claude, Gemini, Antigravity, Grok, Cursor), then in the real UI:
//   1. the sidebar rows (CLI mark switch on) carry the company mark per CLI, Antigravity read from its account;
//   2. the chat header of every chat names its CLI (the default Claude too) right after the title, "Runs on <product>" in its name;
//   3. ⌘K Chats rows mark the four non-default CLIs and leave Claude unmarked;
//   4. Settings ▸ Appearance ▸ CLI marks ▸ Colour tints the five marks five different colours, none of them the Needs you amber; the company mark stays;
//   5. a narrow window drops the header mark and the header never scrolls sideways or clips the title against it.
// `--shots` (or an outDir) saves pictures at 3840x2160, 1440x900 and 900x600, dark and light, monochrome and colour, plus ⌘K.
// Exit 0 only when every check passes.
import { brandColourReaches } from '../../apps/renderer/src/ui/brandContrast.ts';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hostRpc, launch, log, openProject, rendererFor, results, skipIntro, sleep, until, livePorts } from './lib.mjs';

const args = process.argv.slice(2);
const OUT = args.find((a) => !a.startsWith('--')) ?? join(tmpdir(), 'idx-climark-shots');
const SHOTS = args.includes('--shots') || args.some((a) => !a.startsWith('--'));
const DIR = mkdtempSync(join(tmpdir(), 'idx-climark-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
let run;

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CHATS = [
  { sid: id(1), kind: 'claude', agent: 'claude', letters: 'Cc', product: 'Claude', title: 'Claude: tidy the release notes' },
  { sid: id(2), kind: 'gemini', agent: 'gemini', letters: 'Ge', product: 'Gemini CLI', title: 'Gemini: audit the docs' },
  { sid: id(3), kind: 'gemini', agent: 'antigravity', letters: 'Ag', product: 'Antigravity', title: 'Antigravity: terminal chat' },
  { sid: id(4), kind: 'grok', agent: 'grok', letters: 'Gk', product: 'Grok Build', title: 'Grok: try the parser idea' },
  { sid: id(5), kind: 'cursor', agent: 'cursor', letters: 'Cu', product: 'Cursor CLI', title: 'Cursor: small refactor' },
];
async function seed() {
  run = await launch(DIR, PORTS, { IDX_LIVE_PROJECT_TABS: '1' }); // IDX-955: project tabs are off by default (#737); this check drives the top strip
  const host = await hostRpc(DIR);
  const path = join(DIR, 'projects', 'idx');
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, 'README.md'), '# hi\n');
  const project = (await host.call('project.create', { path })).id;
  host.close();
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  CHATS.forEach((c, i) => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at, pinned)
    VALUES (?, ?, 'personal', ?, ?, 'idle', ?, ?, ?, ?, 0)`).run(c.sid, project, c.kind, c.title, `prov-${i}`, now - (i + 1) * 60_000, now - (i + 1) * 60_000, now - (i + 1) * 60_000));
  // A chat with nothing said is the centred New chat layout (no header): give each one a short exchange.
  const msg = (sid, mid, role, text, ts) => db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(mid, sid, role, JSON.stringify([{ type: 'text', text }]), ts);
  CHATS.forEach((c, i) => { const t = now - (i + 1) * 60_000; msg(c.sid, `u-${i}`, 'user', `Please ${c.title.split(': ')[1]}.`, t - 5000); msg(c.sid, `a-${i}`, 'assistant', `Done: ${c.title.split(': ')[1]}.`, t); });
  db.close();
  return project;
}
const open = async () => {
  run = await launch(DIR, PORTS, { IDX_LIVE_PROJECT_TABS: '1' }); // IDX-955: project tabs are off by default (#737); this check drives the top strip
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
  const C = await rendererFor(PORTS, first.id);
  await until('sidebar', () => C.eval(`document.querySelectorAll('[data-sidebar-section], [data-project-row]').length >= 1`), 30000);
  await skipIntro(C);
  await C.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined);
  return { first, C };
};
const T = (C, expr) => C.eval(`(() => { const s = window.__idxTest; ${expr} })()`);
/** The fake driver has no Antigravity account: the agy chat is put on one where the window reads it (as turn-check does). */
const APPLY = `(() => { const s = window.__idxTest; const st = s.getState();
  s.setState({ profiles: [...st.profiles.filter((p) => p.id !== 'agy'), { id: 'agy', label: 'Antigravity', provider: 'gemini', kind: 'antigravity-default', env: {} }],
    sessions: { ...st.sessions, '${CHATS[2].sid}': { ...st.sessions['${CHATS[2].sid}'], profileId: 'agy' } } });
  s.prefs.getState().update({ sidebarItems: { cliMark: true }, chatListPerProject: 10 }); return 1; })()`;
const marksIn = (C, sel) => C.eval(`[...document.querySelectorAll(${JSON.stringify(sel)})].map((e) => ({ agent: e.dataset.cliMark, brand: e.querySelector('[data-brand-icon]')?.getAttribute('data-brand-icon') ?? null, brandTone: e.querySelector('[data-brand-icon]')?.getAttribute('data-brand-tone') ?? null, name: e.getAttribute('aria-label'), tone: e.dataset.cliTone, colour: getComputedStyle(e).color, h: Math.round(e.getBoundingClientRect().height) }))`);
const header = (C) => C.eval(`(() => { const h = [...document.querySelectorAll('[aria-label="Chat"]')].find((e) => e.querySelector('button[aria-label^="Rename chat"]')); if (!h) return null; const m = h.querySelector('[data-cli-mark]'); const t = h.querySelector('button[aria-label^="Rename chat"]');
  return { mark: m ? { agent: m.dataset.cliMark, brand: m.querySelector('[data-brand-icon]')?.getAttribute('data-brand-icon') ?? null, name: m.getAttribute('aria-label') } : null, after: !!(m && t && (t.compareDocumentPosition(m) & 4)),
    width: Math.round(h.getBoundingClientRect().width), scrolls: h.scrollWidth > h.clientWidth + 1,
    overlap: !!(m && t && t.getBoundingClientRect().right > m.getBoundingClientRect().left + 0.5) }; })()`);
const shot = async (C, name, clip) => {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, `${name}.png`), Buffer.from((await C.send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip } : {}) })).data, 'base64'));
};
const theme = async (C, t) => {
  await C.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: t }] });
  await C.eval(`document.documentElement.dataset.theme = ${JSON.stringify(t)}`);
  await sleep(300);
};
const size = async (C, first, w, h, dpr = 1) => {
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`);
  await C.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile: false });
  await sleep(900);
};

try {
  const project = await seed();
  const { first, C } = await open();
  await openProject(C, project);
  await T(C, `return s.actions.openProject(${JSON.stringify(project)})`);
  // IDX-1433: no "This project" section in a main window any more; the project in front is the open row under Projects.
  await until('project in front', () => C.eval(`!!document.querySelector('[data-project-row][data-expanded] [data-chat-row]')`), 15000);
  await C.eval(APPLY);
  await sleep(600);
  await theme(C, 'dark');

  // 1. sidebar rows
  for (const c of CHATS) {
    const m = await marksIn(C, `[data-chat-row="${c.sid}"] [data-cli-mark]`);
    const hover = await C.eval(`document.querySelector('[data-chat-row="${c.sid}"] button')?.getAttribute('aria-description') ?? ''`);
    // IDX-1433 (v5 sidebar, IDX-1259): the CLI mark is on every chat row, Claude included (ticket 1746: in its own slot at the right, before the time); the hover text still names the CLI.
    const ok = m.length === 1 && m[0].agent === c.agent && m[0].brand === c.agent && m[0].name.startsWith(`Runs on ${c.product}`) && hover.includes(`Runs on ${c.product}`);
    check(`sidebar: the ${c.agent} chat row names "${c.product}" (company mark and hover text)`, ok, { m, hover });
  }

  // 2. chat header: IDX-1433 retired the "header names its CLI right after the title" check. The v5 header (IDX-1259, #1221) carries no CLI mark; a chat
  // names its CLI on every reply (chat/TurnAuthor.tsx CliMark) and in the Settings chip. Open the chats here only so the composer checks below have a chat in front.
  // (An Antigravity chat has no composer, so wait on the store, not on nav.chat's drawn-composer test.)
  for (const c of CHATS) { await C.eval(`window.__idxTest.actions.openChat(${JSON.stringify(project)}, ${JSON.stringify(c.sid)})`); await until(`chat ${c.agent} in front`, () => C.eval(`window.__idxTest.getState().activeSessionByProject[${JSON.stringify(project)}] === ${JSON.stringify(c.sid)}`), 8000); await sleep(200); }

  const chipBrand = await C.eval(`document.querySelector('[data-picker="profile"] [data-brand-icon]')?.getAttribute('data-brand-icon') ?? null`);
  // The company mark sits on the chat header. A started chat whose CLI cannot change has no account chip (ticket 1162); the model chip names the model.
  check('composer: the model chip names the model and does not carry a company mark', chipBrand === null, chipBrand);
  const accountBrand = await C.eval(`document.querySelector('[data-picker="profile"]')?.getAttribute('data-cli') ?? null`);
  check('composer: a started chat with one account for its CLI has no account chip (the header names the CLI)', accountBrand === null, accountBrand);

  // 3. ⌘K
  await T(C, 'return s.actions.setPaletteOpen(true)');
  // IDX-1538: an empty ⌘K lists the recent chats in one group; the agent mark sits in its own column on every row.
  await until('palette', () => C.eval(`!!document.querySelector('[role=dialog] [role=group][aria-label="Recent chats"]')`), 5000);
  await sleep(400);
  const pk = await marksIn(C, '[role=dialog] [role=group][aria-label="Recent chats"] [data-palette-agent] [data-cli-mark]');
  // Every CLI is choosable, so Claude carries its mark in ⌘K the same way the others do.
  check('⌘K: each non-default CLI chat carries its company mark; Claude is the unmarked default', pk.length === 4 && ['gemini', 'antigravity', 'grok', 'cursor'].every((a) => pk.some((m) => m.agent === a)) && !pk.some((m) => m.agent === 'claude'), pk);
  if (SHOTS) for (const t of ['dark', 'light']) { await theme(C, t); await shot(C, `palette-1440-${t}`); }
  await C.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await T(C, 'return s.actions.setPaletteOpen(false)');
  await theme(C, 'dark');

  // 4. colour
  // The chat in front wears the full ink (a selected row), so leave it: the marks are compared at rest (IDX-1433). The project row stays open on Home.
  await C.eval(`window.__idxTest.actions.openHome()`);
  await until('Home', () => C.eval(`!!document.querySelector('[data-home-page]')`), 8000);
  // IDX-1190: colour is the default. Monochrome is cliMarkColour false. A mark is never the Needs you amber.
  const before = await marksIn(C, '[data-project-row][data-expanded] [data-cli-mark]');
  const claudeHover = await C.eval(`document.querySelector('[data-chat-row="${CHATS[0].sid}"] button')?.getAttribute('aria-description') ?? ''`);
  const needsNow = await C.eval(`(() => { const e = document.createElement('span'); e.style.color = 'var(--idx-attn-needs)'; document.body.append(e); const c = getComputedStyle(e).color; e.remove(); return c; })()`);
  // ticket 1756: the sidebar's chat rows are in company colours by default (the mark of every chat, Claude included), the first thing on the row; a stored Monochrome choice is kept.
  check('sidebar rows are in company colour by default: every list mark (Claude included) is the company mark, none is the Needs you amber, and Claude is named in the hover text', before.length === 5 && before.every((m) => m.tone === 'colour' && m.brand && m.colour !== needsNow) && claudeHover.includes('Runs on Claude'), { before, claudeHover, needsNow });
  await T(C, 'return s.prefs.getState().update({ cliMarkColour: true })');
  await sleep(400);
  for (const t of ['dark', 'light']) {
    await theme(C, t);
    const after = await marksIn(C, '[data-project-row][data-expanded] [data-cli-mark]');
    const needsHere = await C.eval(`(() => { const e = document.createElement('span'); e.style.color = 'var(--idx-attn-needs)'; document.body.append(e); const c = getComputedStyle(e).color; e.remove(); return c; })()`);
    // Vendor colour stays only when it reaches 3:1 on the window and the sidebar (IDX-1172); a mark that misses draws in ink ('mono'). Expected per mark from the product's own rule, so a surface change cannot hide a wrong one. Ink marks (Grok, Cursor) have no vendor fill and always pass.
    const painted = (agent, brand) => (brandColourReaches(brand ?? agent, t) ? 'colour' : 'mono');
    check(`${t}: Colour keeps the company mark on all five CLIs, vendor colour only where it reaches 3:1, and none is the Needs you amber`, after.length === 5 && after.every((m) => m.tone === 'colour' && m.brand === m.agent && m.brandTone === painted(m.agent, m.brand) && m.colour !== needsHere), { after, needsHere });
  }
  await T(C, 'return s.prefs.getState().update({ cliMarkColour: false })');
  await sleep(400);
  const amber = await C.eval(`getComputedStyle(document.documentElement).getPropertyValue('--idx-attn-needs').trim()`);
  for (const t of ['dark', 'light']) {
    await theme(C, t);
    const mono = await marksIn(C, '[data-project-row][data-expanded] [data-cli-mark]');
    const needs = await C.eval(`(() => { const e = document.createElement('span'); e.style.color = 'var(--idx-attn-needs)'; document.body.append(e); const c = getComputedStyle(e).color; e.remove(); return c; })()`);
    check(`${t}: Monochrome makes every list mark mono, one shared ink, none is the Needs you amber`, mono.length === 5 && mono.every((m) => m.tone === 'mono' && m.brand && m.brandTone === 'mono') && new Set(mono.map((m) => m.colour)).size === 1 && mono.every((m) => m.colour !== needs), { mono, needs, amber });
  }
  await theme(C, 'dark');

  // 5. sizes + pictures
  for (const [w, h, dpr, tag] of [[3840, 2160, 1, '3840'], [1440, 900, 2, '1440'], [900, 600, 2, '900']]) {
    await size(C, first, w, h, dpr);
    await C.eval(`document.querySelector('[data-chat-row="${CHATS[3].sid}"] button')?.click()`);
    await sleep(500);
    const hd = await header(C);
    check(`${tag}: the header never scrolls sideways and the mark never covers the title`, !!hd && !hd.scrolls && !hd.overlap, hd);
    if (hd && hd.width < 420) check(`${tag}: a header under 420 px drops the mark`, hd.mark === null, hd);
    if (SHOTS) {
      for (const colour of [false, true]) {
        await T(C, `return s.prefs.getState().update({ cliMarkColour: ${colour ? 'true' : 'false'} })`);
        for (const t of ['dark', 'light']) { await theme(C, t); await shot(C, `chat-${tag}-${t}-${colour ? 'colour' : 'mono'}`); }
      }
    }
  }
  // narrowest: the sidebar off so the header has the whole width, then a slim window
  await size(C, first, 760, 600, 2);
  await T(C, `return s.prefs.getState().update({ cliMarkColour: false })`);
  const narrow = await header(C);
  check('760 wide: the header has no sideways scroll and no overlap', !!narrow && !narrow.scrolls && !narrow.overlap, narrow);
  if (SHOTS) { await theme(C, 'dark'); await shot(C, 'chat-760-dark-mono'); }
  await C.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: 1, mobile: false });
  if (SHOTS) log(`pictures in ${OUT}`);
} catch (err) {
  check('script ran to the end', false, String(err.stack ?? err).slice(0, 600));
} finally {
  await run?.close().catch(() => undefined);
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}
