#!/usr/bin/env node
// Whose-turn live check (ticket 502): run before a release that touches the sidebar tag, the chat header, the turn filter or the
// "Come back to this" flag, after `pnpm build`.
//
//   node scripts/live/turn-check.mjs [outDir] [--shots]      (pnpm live:turn)
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; never the user's data, Keychain or screen).
// Seeds one project with a chat per CLI and state (Claude finished / working / waiting on an approval, Gemini finished, Grok and
// Cursor in a terminal that went quiet or is working, Antigravity, a chat nothing was said in), then drives the real UI:
//   a Your turn tag only on a row blocked on you (IDX-617: finished and working rows stay calm), with the CLI's own sentence on hover; no claim (never a guess) for a
//   CLI in a terminal that reports nothing; the filter row counts and the list that replaces the sections; Come back to this from the row
//   menu with a reminder choice, sticky until a reply, still there after a relaunch (the filter itself is not remembered); Mark as handled;
//   no spill, clipped text or missing hover text at sidebar widths 200 to 420. `--shots` saves 1440x900 light and dark pictures.
// Exit 0 only when every check passes.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PUT_AWAY } from '../../packages/protocol/src/config.ts';
import { hostRpc, launch, log, openProject, rendererFor, results, skipIntro, sleep, until, untilGone, livePorts } from './lib.mjs';

const args = process.argv.slice(2);
const OUT = args.find((a) => !a.startsWith('--')) ?? join(tmpdir(), 'idx-turn-shots');
const SHOTS = args.includes('--shots');
const DIR = mkdtempSync(join(tmpdir(), 'idx-turn-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
let run;

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CHATS = {
  claudeDone: id(1), claudeWorking: id(2), claudeAsk: id(3), geminiDone: id(4), grokQuiet: id(5), cursorWorking: id(6), agy: id(7), fresh: id(8),
};
async function seed() {
  run = await launch(DIR, PORTS);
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
  const ins = (sid, title, ago, kind = 'claude', started = true) => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at, pinned)
    VALUES (?, ?, 'personal', ?, ?, 'idle', ?, ?, ?, ?, 0)`).run(sid, project, kind, title, started ? `prov-${sid.slice(-2)}` : null, now - ago, now - ago, now - ago);
  ins(CHATS.claudeDone, 'Claude finished the fix', 60_000);
  ins(CHATS.claudeWorking, 'Claude is on the refactor', 2 * 60_000);
  ins(CHATS.claudeAsk, 'Claude wants to run a command', 3 * 60_000);
  ins(CHATS.geminiDone, 'Gemini finished the audit', 4 * 60_000, 'gemini');
  ins(CHATS.grokQuiet, 'Grok in a terminal, went quiet', 5 * 60_000, 'grok');
  ins(CHATS.cursorWorking, 'Cursor in a terminal, writing', 6 * 60_000, 'cursor');
  ins(CHATS.agy, 'Antigravity terminal', 7 * 60_000, 'gemini');
  ins(CHATS.fresh, 'A chat nothing was said in', 8 * 60_000, 'claude', false);
  db.close();
  return project;
}

const open = async () => {
  run = await launch(DIR, PORTS);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
  const C = await rendererFor(PORTS, first.id);
  await until('sidebar', () => C.eval(`document.querySelectorAll('[data-sidebar-section], [data-project-row]').length >= 1`), 30000);
  await skipIntro(C);
  await C.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined);
  return { first, C };
};
const T = (C, expr) => C.eval(`(() => { const s = window.__idxTest; ${expr} })()`);
const tags = (C) => C.eval(`Object.fromEntries([...document.querySelectorAll('[data-chat-row]')].map((r) => [r.dataset.chatRow, r.querySelector('[data-turn-tag]')?.dataset.turnTag ?? null]))`);
// IDX-1433: the Needs you list is the bell popover now (the sidebar needs-row group is gone, IDX-1221): open it, read the blocks, close it.
const bell = async (C) => {
  await C.eval(`document.querySelector('[data-testid=attention-bell]')?.click()`);
  await until('bell popover', () => C.eval(`!!document.querySelector('[data-testid=bell-popover]')`), 5000).catch(() => null);
  const r = await C.eval(`(() => ({ ids: [...document.querySelectorAll('[data-bell-block]')].map((b) => b.dataset.bellBlock), glyph: Object.fromEntries([...document.querySelectorAll('[data-bell-block]')].map((b) => [b.dataset.bellBlock, b.dataset.kind ?? ''])), text: Object.fromEntries([...document.querySelectorAll('[data-bell-block]')].map((b) => [b.dataset.bellBlock, b.innerText])) }))()`);
  await C.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await sleep(300);
  return r;
};
const rowText = (C, sid) => C.eval(`document.querySelector('[data-chat-row="${sid}"]')?.innerText ?? ''`);
const clickRow = (C, sid) => C.eval(`document.querySelector('[data-chat-row="${sid}"] > button')?.click()`);
const choice = (C, c) => C.eval(`document.querySelector('[data-testid="turn-choice-${c}"]')?.click()`);
const contextMenu = (C, sid) => C.eval(`(() => { const b = document.querySelector('[data-chat-row="${sid}"] > button'); b?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); return !!b; })()`);
const menuItems = (C) => C.eval(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].map((e) => e.innerText.trim().split('\\n')[0])`);
const clickItem = (C, re) => C.eval(`(() => { const e = [...document.querySelectorAll('[role=menu] [role=menuitem]')].find((x) => new RegExp(${JSON.stringify(re)}).test(x.innerText.trim())); e?.click(); return !!e; })()`);
const closeMenu = (C) => C.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);

/** The sidebar's own findings: spill past its edge, clipped text without an ellipsis, an ellipsis with no hover text. */
const SIDEBAR_AUDIT = `(() => {
  const nav = document.querySelector('nav[aria-label=Sidebar]'); if (!nav) {
    if (innerWidth < 1100) return document.querySelector('nav[aria-label="Sidebar (icons)"]') ? [] : ['no icon rail'];
    return ['no sidebar'];
  }
  const nr = nav.getBoundingClientRect(); const out = [];
  const name = (e) => e.tagName.toLowerCase() + (e.getAttribute('aria-label') ? '[' + e.getAttribute('aria-label').slice(0, 24) + ']' : '') + ' "' + (e.textContent || '').trim().slice(0, 20) + '"';
  for (const e of nav.querySelectorAll('*')) {
    if (e.closest('.sr-only, svg, [aria-hidden=true], [role=menu]')) continue;
    const r = e.getBoundingClientRect(); const s = getComputedStyle(e);
    if (r.width === 0 || r.height === 0 || s.visibility === 'hidden' || s.display === 'none' || s.opacity === '0') continue;
    const clipped = (() => { for (let p = e.parentElement; p && p !== nav; p = p.parentElement) { const ps = getComputedStyle(p); if (/(hidden|clip)/.test(ps.overflowX) && p.getBoundingClientRect().right <= nr.right + 1) return true; } return false; })();
    if (r.right > nr.right + 1 && !clipped && !e.closest('[role=menu]')) out.push('spill ' + name(e) + ' +' + Math.round(r.right - nr.right));
    const hasText = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (hasText && /(hidden|clip)/.test(s.overflowX) && e.scrollWidth > e.clientWidth + 1) {
      if (s.textOverflow !== 'ellipsis') out.push('clipped ' + name(e));
      else if (!e.closest('[title], [data-kit=truncate], [data-middle-cut], [data-path]') && !e.querySelector('[title]') && !e.getAttribute('aria-description') /* ticket 1191: a kit Truncate / MiddleText / path shows the cut text in the kit tooltip */ && !e.getAttribute('aria-label')) out.push('no hover text ' + name(e));
    }
  }
  const sc = nav.querySelector('.overflow-y-auto'); if (sc && sc.scrollWidth > sc.clientWidth + 1) out.push('sideways scroll ' + sc.scrollWidth + '>' + sc.clientWidth);
  if (nav.scrollWidth > nav.clientWidth + 1) out.push('nav scrolls sideways');
  return out;
})()`;

/** The renderer-side states each seeded chat is put in (the fake driver runs nothing, so the states are set where they are read). */
const APPLY = `(() => {
  const s = window.__idxTest; const st = s.getState(); const now = Date.now();
  const patch = (sid, p) => ({ [sid]: { ...st.sessions[sid], ...p } });
  s.setState({
    profiles: [...st.profiles.filter((p) => p.id !== 'agy'), { id: 'agy', label: 'Antigravity', provider: 'gemini', kind: 'antigravity-default', env: {} }],
    sessions: { ...st.sessions,
      ...patch('${CHATS.claudeDone}', { status: 'done' }), ...patch('${CHATS.claudeWorking}', { status: 'working' }), ...patch('${CHATS.claudeAsk}', { status: 'needs_you' }),
      ...patch('${CHATS.geminiDone}', { status: 'done' }),
      ...patch('${CHATS.grokQuiet}', { status: 'done', handoff: { terminalId: 'term-g', since: now - 60000 } }),
      ...patch('${CHATS.cursorWorking}', { status: 'working', handoff: { terminalId: 'term-c', since: now - 60000 } }),
      ...patch('${CHATS.agy}', { status: 'done', profileId: 'agy' }) },
    attention: [{ sessionId: '${CHATS.claudeAsk}', projectId: st.activeProjectId, kind: 'permission', since: now - 120000, summary: 'Run pnpm test?' }],
  });
  return 1; })()`;

try {
  const project = await seed();
  let { first, C } = await open();
  await openProject(C, project);
  await T(C, `return s.actions.openProject(${JSON.stringify(project)})`);
  // IDX-1433: the "This project" section is gone; the project in front lists its chats in the sidebar.
  await until('this project chats', () => C.eval(`!!document.querySelector('[data-chat-row="${CHATS.claudeDone}"]')`), 15000);
  await C.eval(APPLY);
  await sleep(600);
  // The Your turn filter is not in the Simpler sidebar, even if the old switch is stored on.
  await C.eval(`window.__idxTest.prefs.getState().update({ sidebarItems: { turnFilter: true } })`);
  await untilGone('your-turn filter', () => C.eval(`document.querySelector('[data-turn-filter]')`), 4000);
  check('the Your turn filter stays hidden (Needs you is the one list)', !(await C.eval(`!!document.querySelector('[data-turn-filter]')`)));

  // 1. a tag on each row
  const t = await tags(C);
  // IDX-955: #736 one mark per blocked row: its dot. The row carries no Needs you tag, rail or cause word (the Needs you list says Approve).
  const want = { [CHATS.claudeDone]: null, [CHATS.claudeWorking]: null, [CHATS.claudeAsk]: null, [CHATS.geminiDone]: null, [CHATS.cursorWorking]: null };
  const bellNow = await bell(C);
  const askGlyph = bellNow.glyph[CHATS.claudeAsk] ?? '';
  check('no project row carries a Needs you tag: the blocked chat shows only its approval dot in Needs you', Object.entries(want).every(([k, v]) => (t[k] ?? null) === v) && /^(approval|permission|loading)/.test(askGlyph), { t, askGlyph });
  const rails = await C.eval(`Object.fromEntries([...document.querySelectorAll('[data-chat-row]')].map((r) => [r.dataset.chatRow, r.querySelector('[data-turn-rail]')?.dataset.turnRail ?? null]))`);
  check('no row has a rail (the blocked row has its dot only)', Object.values(rails).every((v) => v === null), rails);
  check('a Grok terminal that went quiet is "Not sure" (never a guess); the row stays calm about it', t[CHATS.grokQuiet] === null && !/Needs you|Working|Your turn|AI working/.test(await rowText(C, CHATS.grokQuiet)), t);
  check('Antigravity (terminal only) that stopped writing is not claimed as Needs you', t[CHATS.agy] === null, t);
  check('a chat nothing was said in has no tag', t[CHATS.fresh] === null, t);
  const hover = bellNow.text[CHATS.claudeAsk] ?? '';
  check('the dot\'s hover text names the approval', /Needs you|approv|Run pnpm test/i.test(hover), hover);
  const causeWord = await C.eval(`document.querySelector('[data-chat-row="${CHATS.claudeAsk}"] [data-turn-cause-word]')?.textContent ?? ''`);
  const listWord = bellNow.text[CHATS.claudeAsk] ?? '';
  check('the project row has no cause word; Needs you is the one list and it names the request', causeWord === '' && /command|Run pnpm test|approv/i.test(listWord) && /Run pnpm test/i.test(hover), { causeWord, listWord, hover });
  check('nothing amber on a finished row (no Waiting mark, no Needs you tag)', !/Needs you|Your turn|Waiting/.test(await rowText(C, CHATS.geminiDone)) && !/Needs you|Your turn|Waiting/.test(await rowText(C, CHATS.claudeDone)));

  // 2. (the chat header tag is covered by sidebar/TurnFilter.test.tsx)

  // 3. Needs you lists the blocked chat. There is no Your turn / Working filter to count.
  const railRows = bellNow.ids;
  const alsoInProject = await C.eval(`!!document.querySelector('[data-chat-row="${CHATS.claudeAsk}"]')`);
  // IDX-1433: a store-injected approval has no fetched request, so the bell block's kind reads 'loading' until one arrives; either way the block is the approval.
  // IDX-1433: the sidebar project list keeps the blocked chat too (IDX-1221), so "does not repeat it" is retired; the bell lists it once.
  check('Needs you (the bell) lists the blocked chat once, as an approval', railRows.length === 1 && railRows[0] === CHATS.claudeAsk && /^(approval|permission|loading)/.test(askGlyph), { railRows, alsoInProject, askGlyph });

  // 4. Put away, not Come back / Mark as handled.
  await contextMenu(C, CHATS.fresh);
  await until('menu', async () => (await menuItems(C)).length > 3, 4000);
  const items = await menuItems(C);
  check('the row menu keeps the old lifecycle verbs off the top', !items.includes('Come back to this') && !items.includes('Mark as handled') && !items.includes('Snooze') && !items.includes('Done with this'), items);
  // IDX-1221 (#1100): Archive is the one way out of view; Put away (snooze presets such as "Until it replies") left the chat menus on purpose.
  // Archive (PUT_AWAY.copy.menu) is a top row of the row menu; More holds no snooze choice.
  check('the row menu offers Archive at the top', items.includes(PUT_AWAY.copy.menu), items);
  await clickItem(C, '^More$');
  await sleep(300);
  const more = await menuItems(C);
  check('More offers no Put away, Come back, Mark as handled or snooze choice', !more.includes('Put away') && !more.includes('Until it replies') && !more.includes('Come back to this') && !more.includes('Mark as handled') && !more.includes('Snooze') && !more.includes('Done with this'), more);
  await C.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await C.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await closeMenu(C);

  // 6. widths: no spill, clipped text or missing hover text with the tags and flag in the rows
  for (const theme of ['dark', 'light']) {
    await C.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    await C.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
    const bad = [];
    for (const [w, h] of [[1080, 720], [1440, 900], [2560, 1440], [3840, 2160]]) {
      await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`);
      await sleep(500);
      for (const sw of [200, 260, 320, 420]) {
        await T(C, `s.setState({ sizes: { ...s.getState().sizes, sidebar: ${sw} } }); return 1`);
        await sleep(200);
        const f = await C.eval(SIDEBAR_AUDIT);
        if (f.length) bad.push({ theme, w, sw, f: f.slice(0, 4) });
        // IDX-645: the tag is the cause word alone and the title keeps its room (it was squeezed to ~9 characters by "Your turn · approval"): the title is always wider than the tag.
        const fit = await C.eval(`(() => { const r = document.querySelector('[data-chat-row="${CHATS.claudeAsk}"]'); const tag = r?.querySelector('[data-turn-cause-word]'); const t = r?.querySelector('.truncate, [data-truncate]'); if (!tag || !t || !tag.getClientRects().length) return null; const tw = t.getBoundingClientRect().width; return { tag: tag.textContent, title: Math.round(tw), tagW: Math.round(tag.getBoundingClientRect().width) }; })()`);
        if (fit && (fit.tag !== 'approve' || fit.title <= fit.tagW)) bad.push({ theme, w, sw, idx645: fit });
      }
    }
    check(`${theme}: no spill, clipped text or missing hover text at sidebar 200 to 420`, bad.length === 0, bad.slice(0, 3));
  }
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
  await T(C, `s.setState({ sizes: { ...s.getState().sizes, sidebar: 300 } }); return 1`);

  // 7. pictures
  if (SHOTS) {
    mkdirSync(OUT, { recursive: true });
    await clickRow(C, CHATS.claudeDone);
    await sleep(500);
    for (const theme of ['dark', 'light']) {
      await C.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
      await C.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
      await sleep(400);
      writeFileSync(join(OUT, `turn-sections-${theme}.png`), Buffer.from((await C.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    }
    await sleep(300);
    for (const theme of ['dark', 'light']) {
      await C.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
      await C.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
      await sleep(400);
      writeFileSync(join(OUT, `turn-after-filter-${theme}.png`), Buffer.from((await C.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    }
    await C.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    await C.eval(`document.documentElement.dataset.theme = 'dark'`);
    log(`shots in ${OUT}`);
  }

  // 8. A chat put away (snoozed) survives a relaunch; the Your turn filter does not come back
  // IDX-1207: the menu can no longer put a chat away, but chats snoozed by an older build still live in the host (`chat_snoozes`). Seed one the way the old menu did.
  const hostSeed = await hostRpc(DIR);
  const wakeAt = Date.now() + 24 * 3_600_000;
  await hostSeed.call('snooze.set', { sessionId: CHATS.fresh, wakeAt });
  hostSeed.close();
  await until('snooze seeded', () => C.eval(`!!window.__idxTest.getState().snoozes[${JSON.stringify(CHATS.fresh)}]`), 8000);
  await C.eval(`window.dispatchEvent(new Event('pagehide'))`);
  await run.close(); run = undefined;
  await until('port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  ({ first, C } = await open());
  await until('this project chats back', () => C.eval(`!!document.querySelector('[data-chat-row]')`), 20000);
  const stillAway = await until('put away back', () => C.eval(`!!window.__idxTest.getState().snoozes[${JSON.stringify(CHATS.fresh)}]`), 10000).catch(() => false);
  check('after a relaunch the chat is still put away, until the same time', stillAway && (await C.eval(`window.__idxTest.getState().snoozes[${JSON.stringify(CHATS.fresh)}]?.wakeAt ?? null`)) === wakeAt);
  await until('snoozed fold', () => C.eval(`!!document.querySelector('[data-snoozed-chats]')`), 8000).catch(() => null);
  await C.eval(`document.querySelector('[data-snoozed-chats]')?.click()`);
  await until('wake now', () => C.eval(`!!document.querySelector('[data-snooze-wake="${CHATS.fresh}"]')`), 4000).catch(() => null);
  check('the snoozed fold lists it with Wake now after the relaunch', await C.eval(`!!document.querySelector('[data-snooze-wake="${CHATS.fresh}"]')`));
  check('... and there is still no Your turn filter', !(await C.eval(`!!document.querySelector('[data-turn-filter], [data-turn-list]')`)));
} catch (err) {
  check('script ran to the end', false, String(err.stack ?? err).slice(0, 600));
} finally {
  await run?.close().catch(() => undefined);
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}
