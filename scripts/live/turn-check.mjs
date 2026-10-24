#!/usr/bin/env node
// Whose-turn live check (ticket 502): run before a release that touches the sidebar tag, the chat header, the turn filter or the
// "Come back to this" flag, after `pnpm build`.
//
//   node scripts/live/turn-check.mjs [outDir] [--shots]      (pnpm live:turn)
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; never the user's data, Keychain or screen).
// Seeds one project with a chat per CLI and state (Claude finished / working / waiting on an approval, Gemini finished, Grok and
// Cursor in a terminal that went quiet or is working, Antigravity, a chat nothing was said in), then drives the real UI:
//   a Your turn / AI working tag on each row and in the chat header, with the CLI's own sentence on hover; "Not sure" (never a guess) for a
//   CLI in a terminal that reports nothing; the filter row counts and the list that replaces the sections; Come back to this from the row
//   menu with a reminder choice, sticky until a reply, still there after a relaunch (the filter itself is not remembered); Mark as handled;
//   no spill, clipped text or missing hover text at sidebar widths 200 to 420. `--shots` saves 1440x900 light and dark pictures.
// Exit 0 only when every check passes.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hostRpc, launch, log, openProject, rendererFor, results, sleep, until, livePorts } from './lib.mjs';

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
  await sleep(1200);
  await C.eval(`[...document.querySelectorAll('[role=dialog] button')].find((b) => /^Skip for now/.test(b.innerText))?.click()`);
  await C.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined);
  return { first, C };
};
const T = (C, expr) => C.eval(`(() => { const s = window.__idxTest; ${expr} })()`);
const tags = (C) => C.eval(`Object.fromEntries([...document.querySelectorAll('[data-sidebar-section=this-project] [data-chat-row]')].map((r) => [r.dataset.chatRow, r.querySelector('[data-turn-tag]')?.dataset.turnTag ?? null]))`);
const rowText = (C, sid) => C.eval(`document.querySelector('[data-chat-row="${sid}"]')?.innerText ?? ''`);
const clickRow = (C, sid) => C.eval(`document.querySelector('[data-chat-row="${sid}"] > button')?.click()`);
const choice = (C, c) => C.eval(`document.querySelector('[data-turn-choice="${c}"]')?.click()`);
const contextMenu = (C, sid) => C.eval(`(() => { const b = document.querySelector('[data-chat-row="${sid}"] > button'); b?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); return !!b; })()`);
const menuItems = (C) => C.eval(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].map((e) => e.innerText.trim().split('\\n')[0])`);
const clickItem = (C, re) => C.eval(`(() => { const e = [...document.querySelectorAll('[role=menu] [role=menuitem]')].find((x) => new RegExp(${JSON.stringify(re)}).test(x.innerText.trim())); e?.click(); return !!e; })()`);
const closeMenu = (C) => C.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);

/** The sidebar's own findings: spill past its edge, clipped text without an ellipsis, an ellipsis with no hover text. */
const SIDEBAR_AUDIT = `(() => {
  const nav = document.querySelector('nav[aria-label=Sidebar]'); if (!nav) return innerWidth < 900 ? [] : ['no sidebar'];
  const nr = nav.getBoundingClientRect(); const out = [];
  const name = (e) => e.tagName.toLowerCase() + (e.getAttribute('aria-label') ? '[' + e.getAttribute('aria-label').slice(0, 24) + ']' : '') + ' "' + (e.textContent || '').trim().slice(0, 20) + '"';
  for (const e of nav.querySelectorAll('*')) {
    if (e.closest('.sr-only, svg, [aria-hidden=true]')) continue;
    const r = e.getBoundingClientRect(); const s = getComputedStyle(e);
    if (r.width === 0 || r.height === 0 || s.visibility === 'hidden' || s.display === 'none' || s.opacity === '0') continue;
    const clipped = (() => { for (let p = e.parentElement; p && p !== nav; p = p.parentElement) { const ps = getComputedStyle(p); if (/(hidden|clip)/.test(ps.overflowX) && p.getBoundingClientRect().right <= nr.right + 1) return true; } return false; })();
    if (r.right > nr.right + 1 && !clipped && !e.closest('[role=menu]')) out.push('spill ' + name(e) + ' +' + Math.round(r.right - nr.right));
    const hasText = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (hasText && /(hidden|clip)/.test(s.overflowX) && e.scrollWidth > e.clientWidth + 1) {
      if (s.textOverflow !== 'ellipsis') out.push('clipped ' + name(e));
      else if (!e.closest('[title]') && !e.querySelector('[title]') && !e.getAttribute('aria-label')) out.push('no hover text ' + name(e));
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
  await until('this project', () => C.eval(`!!document.querySelector('[data-this-project]')`), 15000);
  await C.eval(APPLY);
  await sleep(600);

  // 1. a tag on each row
  const t = await tags(C);
  const want = { [CHATS.claudeDone]: 'you', [CHATS.claudeWorking]: 'ai', [CHATS.claudeAsk]: 'you', [CHATS.geminiDone]: 'you', [CHATS.cursorWorking]: 'ai' };
  check('each row says whose turn it is (finished = you, working = AI, an approval = you; a CLI in a terminal that is working = AI)', Object.entries(want).every(([k, v]) => t[k] === v), t);
  check('a Grok terminal that went quiet is "Not sure" (never a guess); the row stays calm about it', t[CHATS.grokQuiet] === null && !/Your turn|AI working/.test(await rowText(C, CHATS.grokQuiet)), t);
  check('Antigravity (terminal only) that stopped writing is not claimed as Your turn', t[CHATS.agy] === null, t);
  check('a chat nothing was said in has no tag', t[CHATS.fresh] === null, t);
  const hover = await C.eval(`document.querySelector('[data-chat-row="${CHATS.claudeDone}"] [data-turn-tag]')?.title`);
  check('the tag\'s hover text is the CLI\'s own sentence', /^Your turn\. Claude finished\. The next move is yours\.$/.test(hover ?? ''), hover);
  const gemHover = await C.eval(`document.querySelector('[data-chat-row="${CHATS.geminiDone}"] [data-turn-tag]')?.title`);
  check('Gemini says Gemini', /Gemini finished/.test(gemHover ?? '') && !/Claude/.test(gemHover ?? ''), gemHover);

  // 2. the chat header says the same; a terminal CLI that reports nothing says Not sure and why
  await clickRow(C, CHATS.claudeDone);
  await until('header tag', () => C.eval(`!!document.querySelector('[aria-label=Chat] [data-turn-tag]')`), 8000).catch(() => undefined);
  check('the chat header carries the same tag', (await C.eval(`document.querySelector('[aria-label=Chat] [data-turn-tag]')?.dataset.turnTag`)) === 'you', await C.eval(`({ active: window.__idxTest.getState().activeSessionByProject, hdr: [...document.querySelectorAll('[aria-label=Chat]')].map((e) => e.tagName + ':' + e.innerText.slice(0, 60)), view: window.__idxTest.getState().view })`));
  await clickRow(C, CHATS.grokQuiet);
  await until('grok header', () => C.eval(`document.querySelector('[aria-label=Chat] [data-turn-tag]')?.dataset.turnTag === 'unknown'`), 8000).catch(() => undefined);
  const grok = await C.eval(`(() => { const e = document.querySelector('[aria-label=Chat] [data-turn-tag]'); return { turn: e?.dataset.turnTag, text: e?.innerText.trim(), title: e?.title }; })()`);
  check('Grok in a terminal: "Not sure", from the output, and says it does not tell', grok.turn === 'unknown' && /Not sure/.test(grok.text ?? '') && /terminal.s output/.test(grok.title ?? '') && /does not tell/.test(grok.title ?? ''), grok);

  // 3. the filter
  const counts = await C.eval(`Object.fromEntries([...document.querySelectorAll('[data-turn-choice]')].map((b) => [b.dataset.turnChoice, b.innerText.replace(/\\D+/g, '')]))`);
  check('the filter counts: 3 on you, 2 on the AI, 0 flagged', counts.you === '3' && counts.ai === '2' && counts.flagged === '0', counts);
  await choice(C, 'you');
  await until('turn list', () => C.eval(`!!document.querySelector('[data-turn-list=you]')`), 5000);
  const listed = await C.eval(`[...document.querySelectorAll('[data-turn-list] [data-chat-row]')].map((r) => r.dataset.chatRow).sort()`);
  check('Your turn lists those chats in place of the sections', JSON.stringify(listed) === JSON.stringify([CHATS.claudeDone, CHATS.claudeAsk, CHATS.geminiDone].sort()) && (await C.eval(`getComputedStyle(document.querySelector('[data-sidebar-section=this-project]').parentElement.parentElement).display`)) === 'none', listed);
  await choice(C, 'you');
  check('the same choice again shows every chat again', await until('back', () => C.eval(`!document.querySelector('[data-turn-list]')`), 4000).catch(() => false));

  // 4. Come back to this: the row menu, a reminder, sticky; Clear
  await contextMenu(C, CHATS.fresh);
  await until('menu', async () => (await menuItems(C)).length > 3, 4000);
  const items = await menuItems(C);
  check('the row menu offers Come back to this and Mark as handled (dimmed here: nothing waits)', items.includes('Come back to this') && items.includes('Mark as handled') && !items.includes('Clear come-back flag'), items);
  await clickItem(C, '^Come back to this');
  await until('submenu', async () => (await menuItems(C)).includes('Remind me in 1 hour'), 4000);
  await clickItem(C, '^Remind me in 1 hour');
  await sleep(500);
  const mark = await C.eval(`JSON.parse(localStorage.getItem('idx.prefs') ?? '{}').turnMarks?.[${JSON.stringify(CHATS.fresh)}]`);
  check('flagging stores the flag with a reminder one hour on', mark && mark.remindAt - mark.flagAt === 3_600_000, mark);
  check('the row shows the flag and the filter counts it', (await C.eval(`!!document.querySelector('[data-chat-row="${CHATS.fresh}"] [data-turn-flag]')`)) && (await C.eval(`document.querySelector('[data-turn-choice=flagged]')?.innerText.replace(/\\D+/g, '')`)) === '1');
  await contextMenu(C, CHATS.fresh);
  await until('menu 2', async () => (await menuItems(C)).length > 3, 4000);
  check('a flagged chat\'s menu offers Clear come-back flag instead', (await menuItems(C)).includes('Clear come-back flag') && !(await menuItems(C)).includes('Come back to this'), await menuItems(C));
  await closeMenu(C);

  // 5. Mark as handled closes a finished reply
  await contextMenu(C, CHATS.geminiDone);
  await until('menu 3', async () => (await menuItems(C)).length > 3, 4000);
  await clickItem(C, '^Mark as handled');
  await sleep(400);
  check('Mark as handled takes Your turn off a finished reply', (await tags(C))[CHATS.geminiDone] === null, await tags(C));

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
    await choice(C, 'you');
    await sleep(400);
    for (const theme of ['dark', 'light']) {
      await C.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
      await C.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
      await sleep(400);
      writeFileSync(join(OUT, `turn-filtered-${theme}.png`), Buffer.from((await C.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    }
    await choice(C, 'you');
    await clickRow(C, CHATS.grokQuiet);
    await sleep(500);
    for (const theme of ['dark', 'light']) {
      await C.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
      await C.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
      await sleep(400);
      writeFileSync(join(OUT, `turn-not-sure-${theme}.png`), Buffer.from((await C.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    }
    await C.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    await C.eval(`document.documentElement.dataset.theme = 'dark'`);
    log(`shots in ${OUT}`);
  }

  // 8. the flag survives a relaunch; the filter does not
  await choice(C, 'flagged');
  await sleep(1200);
  await C.eval(`window.dispatchEvent(new Event('pagehide'))`);
  await run.close(); run = undefined;
  await until('port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  ({ first, C } = await open());
  await until('this project back', () => C.eval(`!!document.querySelector('[data-this-project]')`), 20000);
  const flagged = await until('flag back', () => C.eval(`!!document.querySelector('[data-chat-row="${CHATS.fresh}"] [data-turn-flag]')`), 10000).catch(() => false);
  check('after a relaunch the flag is still on the chat', flagged);
  check('... and the filter is back to every chat (it is not remembered)', await C.eval(`!document.querySelector('[data-turn-list]') && !!document.querySelector('[data-this-project]')`));
} catch (err) {
  check('script ran to the end', false, String(err.stack ?? err).slice(0, 600));
} finally {
  await run?.close().catch(() => undefined);
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}
