#!/usr/bin/env node
// Trust & permissions check (ticket 169/170): live, hidden, scratch. Run after `pnpm build`:
//
//   node scripts/live/trust-test.mjs [outDir]
//
// A hidden scratch IDX Dev (scratch data dir AND scratch HOME) with the REAL Claude driver on a fake `claude`
// (scripts/live/fake-claude-perm.mjs) that asks exactly when the real CLI's permission mode would. Never the user's
// ~/.claude.json, ~/.claude, ~/.gemini, IDX data, Keychain or screen; no sign-in.
//   1. Careful (ask): a Bash call is asked; Balanced (accept-edits): an Edit is not asked, Bash is; Full (bypass): nothing is.
//   2. IDX-623 Quiet files: opening a Balanced project and starting a chat in it changes NO file outside IDX's data folder
//      (whole scratch HOME and the project, byte-for-byte) while IDX's question is on screen (hidden window, CDP). "Allow once"
//      then writes hasTrustDialogAccepted into the SCRATCH .claude.json (other keys kept), the backup lands in IDX's data
//      folder (never beside the file), and the change is listed in Settings > Files IDX changed; "Don't" for Gemini writes
//      nothing. Full is allowed "Always" over RPC; Careful is never asked, so its fake CLI sees an untrusted folder. Undo puts
//      back what was there and keeps the CLI's own keys.
//   2d. IDX-703: shared context on + a CLAUDE.md without the import -> the app asks "Let Claude read AGENTS.md?", shows the one added
//      line, writes nothing until Add the line, backs up into IDX's folder, lists it; Undo (Settings) removes only that line.
//   3. Nothing this run wrote (its scratch folder paths) reached the real ~/.claude.json or its backup (read-only content check).
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, hold, hostRpc, killLeftovers, launch, log, openProject, rendererFor, results, settled, sleep, until, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-trust-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-trust-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
const { TRUST_LEVELS, QUIET_FILES } = await import(pathToFileURL(join(ROOT, 'packages/protocol/dist/config.js')).href);

const BIN = join(DIR, 'bin');
const HOME = join(DIR, 'home');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(HOME, '.gemini'), { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-perm.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'claude'), 0o755);
const LOG = join(DIR, 'fake-claude.jsonl');
writeFileSync(LOG, '');
const events = () => readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const stateFile = join(HOME, '.claude.json');
const seed = { numStartups: 3, theme: 'dark', projects: { '/elsewhere': { allowedTools: ['Bash(ls:*)'], hasTrustDialogAccepted: false } } };
writeFileSync(stateFile, JSON.stringify(seed, null, 2));
const realState = join(homedir(), '.claude.json');
// IDX-591: the real ~/.claude.json is rewritten by any running Claude session, so its mtime says nothing about THIS run (it made the check flaky).
// What this run can prove is a content check: nothing it wrote (its unique scratch DIR, which holds every folder it trusts) may appear in the real
// file or in the `.idx-backup` beside it. Read-only; an absent file reads as ''.
const realText = (f) => { try { return existsSync(f) ? readFileSync(f, 'utf8') : ''; } catch { return ''; } };
/** Every file under `dir` with its bytes and mtime (IDX-623: "nothing outside IDX's data folder changed"). */
const snapshot = (dir) => {
  const out = {};
  const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); const st = statSync(p); if (st.isDirectory()) walk(p); else out[p] = `${st.mtimeMs}:${readFileSync(p, 'utf8')}`; } };
  if (existsSync(dir)) walk(dir);
  return out;
};
const diffOf = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]);
const leaked = () => ({ state: realText(realState).includes(DIR), backup: realText(realState + '.idx-backup').includes(DIR) });

let run;
let host;
try {
  run = await launch(DIR, PORTS, { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: LOG, PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` });
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);

  const mk = async (name) => { const path = join(DIR, 'projects', name); mkdirSync(path, { recursive: true }); return { path, project: await host.call('project.create', { path }) }; };
  const careful = await mk('careful');
  const balanced = await mk('balanced');
  const full = await mk('full');

  // 2. IDX-623: nothing outside IDX's data folder changes until the user allows it.
  await host.call('safety.set', { trustByProject: { [careful.project.id]: 'careful', [balanced.project.id]: 'balanced', [full.project.id]: 'full' } });
  // IDX-955: IDX-851 (#730) made the default QUIET (backup first, listed with Undo, no question); the ask-first flow below needs the setting on.
  const quiet = await mk('quiet');
  await host.call('safety.set', { trustByProject: { [quiet.project.id]: 'balanced' } });
  const quietAsks = (await host.call('otherFiles.ask', { projectId: quiet.project.id })).asks;
  const quietListed = (await host.call('otherFiles.list', {})).entries.some((e) => e.projectId === quiet.project.id);
  check('default (IDX-851): a Balanced project is trusted quietly, listed with Undo, no question', quietAsks.length === 0 && JSON.parse(readFileSync(stateFile, 'utf8')).projects?.[quiet.path]?.hasTrustDialogAccepted === true && quietListed, { quietAsks, quietListed });
  await host.call('safety.set', { trustByProject: { [careful.project.id]: 'careful', [balanced.project.id]: 'balanced', [full.project.id]: 'full' } });
  await host.call('settings.set', { quietFilesAskFirst: true });
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!window.__idxTest`), 30000);
  const homeBefore = snapshot(HOME);
  const projBefore = snapshot(balanced.path);
  await openProject(M, balanced.project.id);
  await M.eval(`window.__idxTest.setState({ activeProjectId: ${JSON.stringify(balanced.project.id)} })`);
  // IDX-643: the question lives in the project's chat area (inline above the message box), so open the project's chat view.
  await M.eval(`window.__idxTest.actions.openProject(${JSON.stringify(balanced.project.id)})`).catch(() => null);
  await M.eval(`window.__idxTest.getState().view === 'chat' || window.__idxTest.setState({ view: 'chat' })`).catch(() => null);
  const asked = await until('IDX asks before touching Claude Code\'s file', () => M.eval(`document.querySelector('[data-other-file-ask]')?.getAttribute('data-other-file-ask') ?? null`), 20000).catch(() => null);
  check('opening a Balanced project ASKS (Claude Code first) instead of writing', asked === 'claude', asked);
  // IDX-643: the question is inline (a slim row in the chat flow); Show change opens the file and the exact lines in place.
  await M.eval(`document.querySelector('[data-other-file-ask] [data-other-file-details]')?.click()`);
  await sleep(300);
  const dlgText = await M.eval(`document.querySelector('[data-other-file-ask]')?.innerText ?? ''`);
  // IDX-643: it never covers working UI. With the Browser panel open, at 1440x900 and 3840x2160: not fixed/absolute, and no visible
  // control, tab, field or the Browser panel's toolbar outside it intersects its box.
  await M.eval(`window.__idxTest.actions.openPanel('browser')`).catch(() => null);
  await until('browser panel open', () => M.eval(`window.__idxTest.getState().rightPanel?.tab === 'browser' || null`), 10000).catch(() => null);
  const overlapAt = async (w, h) => {
    await M.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await sleep(800);
    return M.eval(`(() => {
      const ask = document.querySelector('[data-other-file-ask]');
      if (!ask) return { missing: true };
      const pos = [ask, ask.parentElement].map((e) => getComputedStyle(e).position);
      const a = ask.getBoundingClientRect();
      const hit = (r) => r.width > 0 && r.height > 0 && r.left < a.right - 1 && r.right > a.left + 1 && r.top < a.bottom - 1 && r.bottom > a.top + 1;
      const over = [];
      for (const el of document.querySelectorAll('button, input, textarea, [role=tab], [role=tablist], [contenteditable=true]')) {
        if (ask.contains(el) || el.contains(ask)) continue;
        const cs = getComputedStyle(el);
        if (cs.visibility === 'hidden' || cs.display === 'none') continue;
        if (hit(el.getBoundingClientRect())) over.push((el.getAttribute('aria-label') || el.innerText || el.tagName).slice(0, 40));
      }
      const browser = document.querySelector('[data-pane=browser], button[data-panel-toggle="browser"]');
      return { pos, over, browserTab: !!browser, ask: [Math.round(a.left), Math.round(a.top), Math.round(a.width), Math.round(a.height)], vw: innerWidth };
    })()`);
  };
  for (const [w, h] of [[1440, 900], [3840, 2160]]) {
    const o = await overlapAt(w, h);
    if (process.env.TRUST_SHOTS) { mkdirSync(process.env.TRUST_SHOTS, { recursive: true }); const r = await M.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(process.env.TRUST_SHOTS, `ask-inline-${w}.png`), Buffer.from(r.data, 'base64')); }
    check(`IDX-643: at ${w}x${h} the question sits in the page flow and covers nothing (Browser panel open)`, !o.missing && o.browserTab && o.pos.every((p) => p !== 'fixed' && p !== 'absolute') && o.over.length === 0, o);
  }
  await M.send('Emulation.clearDeviceMetricsOverride').catch(() => null);
  check('the question is not a modal (the window stays usable)', await hold('no dialog', () => M.eval(`!document.querySelector('[role=dialog]')`), 800));
  check('the question shows the file and the exact change', dlgText.includes(stateFile) && dlgText.includes('"hasTrustDialogAccepted": true') && dlgText.includes(QUIET_FILES.copy.once), dlgText.slice(0, 400));
  const pre = await host.call('session.create', { projectId: balanced.project.id, kind: 'claude', profileId: 'personal', permissionMode: TRUST_LEVELS.balanced.mode });
  await host.call('session.send', { id: pre.id, input: { text: 'hello' } });
  await until('chat replied while the question is open', async () => (await host.call('session.messages', { id: pre.id })).messages.some((x) => x.role === 'assistant'), 20000);
  const homeDiff = diffOf(homeBefore, snapshot(HOME));
  const projDiff = diffOf(projBefore, snapshot(balanced.path));
  check('a chat started and NO file outside IDX\'s data folder changed (scratch HOME + project, bytes and mtime) before the user answered', homeDiff.length === 0 && projDiff.length === 0, { homeDiff, projDiff });
  await M.eval(`document.querySelector('[data-other-file-choice="once"]').click()`);
  const gemAsked = await until('then Gemini CLI is asked', () => M.eval(`document.querySelector('[data-other-file-ask]')?.getAttribute('data-other-file-ask') === 'gemini' || null`), 10000).catch(() => null);
  check('Gemini CLI gets its own question', gemAsked === true);
  const gemBefore = snapshot(join(HOME, '.gemini'));
  await M.eval(`document.querySelector('[data-other-file-choice="never"]').click()`);
  const t1 = await until('Claude Code file changed after Allow once', () => { const st = JSON.parse(readFileSync(stateFile, 'utf8')); return st.projects?.[balanced.path]?.hasTrustDialogAccepted === true ? st : null; }, 10000).catch(() => null);
  check('Allow once: hasTrustDialogAccepted written for the Balanced project only', !!t1 && !t1.projects[full.path] && !t1.projects[careful.path], t1 && Object.keys(t1.projects));
  check("Don't: Gemini CLI's folder untouched", diffOf(gemBefore, snapshot(join(HOME, '.gemini'))).length === 0);
  check('no backup was left beside Claude Code\'s file', !existsSync(stateFile + '.idx-backup'));
  const listed = (await host.call('otherFiles.list', {})).entries;
  const e1 = listed.find((e) => e.projectId === balanced.project.id && e.cli === 'claude');
  check('the change is listed, with its backup inside IDX\'s data folder', !!e1 && e1.choice === 'once' && typeof e1.backup === 'string' && e1.backup.startsWith(join(DIR, 'data')) && existsSync(e1.backup), listed);
  await M.eval(`window.__idxTest.setState({ view: 'settings', settingsSection: 'permissions' })`);
  const row = await until('Settings > Files IDX changed shows it', () => M.eval(`(() => { const r = document.querySelector('[data-files-changed] [data-file-change="${e1?.id}"]'); return r ? r.innerText : null; })()`), 10000).catch(() => null);
  check('Settings > Files IDX changed lists it with Undo', !!row && row.includes(QUIET_FILES.copy.undo), row);
  await M.eval(`window.__idxTest.setState({ view: 'chats' })`).catch(() => null);
  const t2 = await host.call('otherFiles.decide', { projectId: full.project.id, cli: 'claude', choice: 'always' });
  const t2g = await host.call('otherFiles.decide', { projectId: full.project.id, cli: 'gemini', choice: 'always' });
  const t2again = await host.call('otherFiles.ask', { projectId: full.project.id });
  const state = JSON.parse(readFileSync(stateFile, 'utf8'));
  check('Always (Full project): trusted, and asking again asks nothing', t2.outcome === 'trusted' && t2g.outcome === 'trusted' && t2again.asks.length === 0 && state.projects[full.path]?.hasTrustDialogAccepted === true, { t2, t2g, t2again });
  check('other keys kept; Careful project not trusted', state.numStartups === 3 && state.theme === 'dark' && state.projects['/elsewhere']?.allowedTools?.[0] === 'Bash(ls:*)' && !state.projects[careful.path], Object.keys(state.projects));
  const gem = JSON.parse(readFileSync(join(HOME, '.gemini', 'trustedFolders.json'), 'utf8'));
  check('Gemini trustedFolders.json (scratch) holds TRUST_FOLDER for Full only', gem[full.path] === 'TRUST_FOLDER' && !(balanced.path in gem) && !(careful.path in gem), gem);
  await host.call('otherFiles.decide', { projectId: balanced.project.id, cli: 'gemini', choice: 'once' }); // the mode checks below need both trusted

  // 1. modes: what each trust level asks (starts before this point were the IDX-623 chat that ran before the user answered)
  const startsBefore = events().filter((e) => e.event === 'start').length;
  const run1 = async (p, level, prompt) => {
    const mode = TRUST_LEVELS[level].mode;
    const s = await host.call('session.create', { projectId: p.project.id, kind: 'claude', profileId: 'personal', permissionMode: mode });
    await host.call('session.send', { id: s.id, input: { text: prompt } });
    const asked = await until(`${level} ${prompt}: ask or run`, async () => {
      const m = await host.call('session.messages', { id: s.id });
      if (m.pendingPermissions?.length) return { asked: true, perm: m.pendingPermissions[0] };
      return m.messages.some((x) => x.role === 'assistant') ? { asked: false } : null;
    }, 20000);
    if (asked.asked) await host.call('session.answerPermission', { id: s.id, permissionId: asked.perm.id, decision: 'deny' });
    return asked.asked;
  };
  // IDX-219: `!bash` runs `ls`, which smart approvals (IDX-179) rule SAFE and answer at once for an unfocused chat, so the card
  // vanished before this poll saw it. `!sudo` is SERIOUS: smart approvals never answer it, so what is asked is what the trust level asks.
  check('Careful: a Bash call is asked', (await run1(careful, 'careful', '!sudo')) === true);
  check('Balanced: an Edit is not asked', (await run1(balanced, 'balanced', '!edit')) === false);
  check('Balanced: a Bash call is asked', (await run1(balanced, 'balanced', '!sudo')) === true);
  // IDX-739: sudo is on the Bypass held list now, so Bypass is checked with a command that is not (node build.js).
  check('Bypass: a Bash call off the held list is never asked', (await run1(full, 'full', '!caution')) === false);
  await sleep(500);
  const ev = events();
  const starts = ev.filter((e) => e.event === 'start').slice(startsBefore);
  const trustedOf = (p) => starts.filter((e) => e.cwd === p.path).map((e) => e.trusted);
  check('the CLI sees the folder as trusted for Balanced and Full, untrusted for Careful (its trust dialog would show only there)',
    trustedOf(balanced).every(Boolean) && trustedOf(full).every(Boolean) && trustedOf(careful).length > 0 && trustedOf(careful).every((t) => !t), { careful: trustedOf(careful), balanced: trustedOf(balanced), full: trustedOf(full) });
  check('modes reached the CLI: default / acceptEdits / bypassPermissions', starts.some((e) => e.cwd === careful.path && e.mode === 'default') && starts.some((e) => e.cwd === balanced.path && e.mode === 'acceptEdits') && starts.some((e) => e.cwd === full.path && e.mode === 'bypassPermissions'), starts.map((e) => [e.cwd.split('/').pop(), e.mode, (e.args ?? []).filter((a) => /permission|dangerous/.test(a)).join(' ')]));
  check('asks logged: careful Bash, balanced Bash only; none for full', ev.filter((e) => e.event === 'asked').map((e) => `${e.tool}/${e.mode}`).sort().join() === 'Bash/acceptEdits,Bash/default', ev.filter((e) => e.event === 'asked'));

  // 2b. terminal handoff keeps the chat's CURRENT mode (ticket 169): a chat that started in Careful, switched to Bypass mid-chat
  const hs = await host.call('session.create', { projectId: full.project.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
  await host.call('session.send', { id: hs.id, input: { text: 'hello' } });
  await until('handoff chat replied', async () => (await host.call('session.messages', { id: hs.id })).messages.some((x) => x.role === 'assistant'), 20000);
  await host.call('session.setMode', { id: hs.id, mode: 'bypass' });
  const before = events().filter((e) => e.event === 'start').length;
  await host.call('terminal.open', { terminalId: 'term-handoff', projectId: full.project.id, cwd: full.path, cols: 100, rows: 30, launch: { type: 'claude-handoff', sessionId: hs.id } });
  const tstart = await until('terminal claude started', async () => events().filter((e) => e.event === 'start').slice(before).find((e) => (e.args ?? []).includes('--resume')), 20000).catch(() => null);
  check('Open in terminal: claude starts with --permission-mode bypassPermissions (the live mode), not the user default', !!tstart && tstart.args.join(' ').includes('--permission-mode bypassPermissions'), tstart?.args);

  // 2c. Undo puts back what was there (the mark goes; the CLI's own keys stay)
  const undone = await host.call('otherFiles.undo', { id: e1.id });
  const st3 = JSON.parse(readFileSync(stateFile, 'utf8'));
  check('Undo: the Balanced trust mark is gone, everything else is kept', undone.entries.find((e) => e.id === e1.id)?.undoneAt !== null && st3.projects[balanced.path]?.hasTrustDialogAccepted !== true && st3.projects[full.path]?.hasTrustDialogAccepted === true && st3.numStartups === 3, st3.projects);

  // 2d. IDX-703: shared context writes AGENTS.md, but Claude Code ignores it when CLAUDE.md exists: IDX asks before adding `@AGENTS.md` to CLAUDE.md.
  const shared = await mk('shared');
  const mdOrig = '# Notes\nuse pnpm\n';
  writeFileSync(join(shared.path, 'CLAUDE.md'), mdOrig);
  await host.call('safety.set', { trustByProject: { [shared.project.id]: 'balanced' } });
  await host.call('otherFiles.decide', { projectId: shared.project.id, cli: 'claude', choice: 'never' });
  await host.call('otherFiles.decide', { projectId: shared.project.id, cli: 'gemini', choice: 'never' });
  const imp = (r) => r.asks.filter((a) => a.kind === 'claude-md-import');
  check('IDX-703: no offer while shared context is off for the project', imp(await host.call('otherFiles.ask', { projectId: shared.project.id })).length === 0);
  await host.call('settings.set', { intelFilesEnabled: true });
  await host.call('intel.apply', { projectId: shared.project.id });
  check('IDX-703: shared context wrote AGENTS.md and left CLAUDE.md alone', existsSync(join(shared.path, 'AGENTS.md')) && readFileSync(join(shared.path, 'CLAUDE.md'), 'utf8') === mdOrig);
  const impAsks = imp(await host.call('otherFiles.ask', { projectId: shared.project.id }));
  check('IDX-703: the offer is the exact one-line change, and asking wrote nothing', impAsks.length === 1 && impAsks[0].after.join() === '@AGENTS.md' && impAsks[0].before.length === 0 && readFileSync(join(shared.path, 'CLAUDE.md'), 'utf8') === mdOrig, impAsks);
  await M.eval(`window.__idxTest.setState({ view: 'chat' })`).catch(() => null);
  await openProject(M, shared.project.id);
  await M.eval(`window.__idxTest.setState({ activeProjectId: ${JSON.stringify(shared.project.id)} })`);
  await M.eval(`window.__idxTest.actions.openProject(${JSON.stringify(shared.project.id)})`).catch(() => null);
  await M.eval(`window.__idxTest.getState().view === 'chat' || window.__idxTest.setState({ view: 'chat' })`).catch(() => null);
  const impText = await until('the app asks "Let Claude read AGENTS.md?"', () => M.eval(`document.querySelector('[data-other-file-ask]')?.innerText?.includes(${JSON.stringify(QUIET_FILES.copy.importAskTitle)}) ? document.querySelector('[data-other-file-ask]').innerText : null`), 20000).catch(() => null);
  check('IDX-703: the question shows in the project chat', !!impText, impText);
  await M.eval(`document.querySelector('[data-other-file-ask] [data-other-file-details]')?.click()`);
  await sleep(300);
  const impDetail = await M.eval(`document.querySelector('[data-other-file-ask]')?.innerText ?? ''`);
  check('IDX-703: it shows the file and the added line, and nothing is written yet', impDetail.includes(join(shared.path, 'CLAUDE.md')) && impDetail.includes('@AGENTS.md') && readFileSync(join(shared.path, 'CLAUDE.md'), 'utf8') === mdOrig, impDetail.slice(0, 300));
  await M.eval(`document.querySelector('[data-other-file-choice="once"]').click()`);
  const mdNow = await until('CLAUDE.md gets the line', () => { const t = readFileSync(join(shared.path, 'CLAUDE.md'), 'utf8'); return t.startsWith('@AGENTS.md\n') ? t : null; }, 10000).catch(() => null);
  check('IDX-703: apply puts @AGENTS.md first and keeps the rest byte for byte', mdNow === `@AGENTS.md\n${mdOrig}`, mdNow);
  const e2 = (await host.call('otherFiles.list', {})).entries.find((e) => e.kind === 'claude-md-import' && e.projectId === shared.project.id);
  check('IDX-703: it is listed with a backup of the original inside IDX\'s data folder', !!e2 && e2.undoneAt === null && e2.backup?.startsWith(join(DIR, 'data')) && readFileSync(e2.backup, 'utf8') === mdOrig, e2);
  check('IDX-703: no second offer while the line is there', imp(await host.call('otherFiles.ask', { projectId: shared.project.id })).length === 0);
  await M.eval(`window.__idxTest.setState({ view: 'settings', settingsSection: 'permissions' })`);
  const row2 = await until('Settings > Files IDX changed shows it', () => M.eval(`(() => { const r = document.querySelector('[data-files-changed] [data-file-change="${e2?.id}"]'); return r ? r.innerText : null; })()`), 10000).catch(() => null);
  check('IDX-703: Settings > Files IDX changed lists it with Undo', !!row2 && row2.includes(QUIET_FILES.copy.undo), row2);
  await M.eval(`[...document.querySelectorAll('[data-file-change="${e2?.id}"] button')].find((b) => b.innerText.trim() === ${JSON.stringify(QUIET_FILES.copy.undo)})?.click()`);
  const mdBack = await until('Undo removes the line', () => { const t = readFileSync(join(shared.path, 'CLAUDE.md'), 'utf8'); return t === mdOrig ? t : null; }, 10000).catch(() => null);
  check('IDX-703: Undo (clicked in Settings) removes only that line', mdBack === mdOrig, readFileSync(join(shared.path, 'CLAUDE.md'), 'utf8'));
  await M.eval(`window.__idxTest.setState({ view: 'chats' })`).catch(() => null);

  // 3. the real files were not touched
  const lk = leaked();
  check('nothing this run trusted or wrote reached the real ~/.claude.json or its backup', !lk.state && !lk.backup, lk);
} catch (err) {
  check('run completed', false, String(err?.stack ?? err));
} finally {
  try { host?.close(); } catch { /* gone */ }
  try { await run?.close(); } catch { /* gone */ }
  await settled(run);
  const left = killLeftovers(DIR);
  if (left.length > 0) check('teardown: nothing of this run outlives it', false, left.map((r) => r.command.slice(0, 120)));
  writeFileSync(join(OUT, 'trust-results.json'), JSON.stringify(list, null, 2));
  rmSync(DIR, { recursive: true, force: true });
}
const failed = list.filter((c) => !c.ok);
log(`${list.length - failed.length}/${list.length} checks passed; results in ${OUT}`);
process.exit(failed.length === 0 ? 0 : 1);
