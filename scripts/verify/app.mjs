// The scratch app behind the verify walks: a hidden app on its own data folder and HOME, the repo's fake `claude` behind the
// real driver, seeded full, driven with real key and mouse events over the debug port. Never touches the installed app.
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ROOT, hostRpc, killLeftovers, launch, livePorts, openAllProjects, rendererFor, revealChatRow, settleTarget, sleep, until } from '../live/lib.mjs';

export { sleep, until };
export const BOX = 'form[aria-label=Composer] textarea[aria-label=Message]';
const DIR = '/private/tmp/idx-verify-scratch';
const MARK = join(DIR, '.verify'); // only a folder this script made is ever removed
const BIN = join(DIR, 'home', '.local', 'bin');
const u = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const PROJECT_NAMES = ['harbor-api', 'atlas-web', 'mail-robot', 'field-notes', 'ledger', 'studio-site'];
const TOPICS = ['Loader cache', 'Table spacing', 'Retry backoff', 'Signup form', 'Export to CSV', 'Dark theme', 'Search ranking', 'Image upload', 'Cron schedule', 'Error pages'];
/** 40 chats. 1-6 wait (3 approvals, 3 questions), 7-13 just finished, 14-16 are working, the rest are old and quiet. */
export const CHATS = Array.from({ length: 40 }, (_, i) => ({ id: u(i + 1), title: `${TOPICS[i % TOPICS.length]} ${i + 1}`, project: i % PROJECT_NAMES.length }));
export const APPROVALS = CHATS.slice(0, 3);
export const QUESTIONS = CHATS.slice(3, 6);
export const FINISHED = CHATS.slice(6, 13);
export const WORKING = CHATS.slice(13, 16);
export const QUIET = CHATS.slice(16);

function makeHome() {
  if (existsSync(DIR) && !existsSync(MARK)) throw new Error(`${DIR} exists and was not made by verify`);
  if (existsSync(DIR)) killLeftovers(DIR); // a run that was killed
  rmSync(DIR, { recursive: true, force: true });
  mkdirSync(BIN, { recursive: true });
  writeFileSync(MARK, '');
  const fake = join(BIN, 'claude');
  // The chat engine speaks the SDK's stream-json; typed at a terminal it is the fake TUI. Both keep one transcript store.
  const run = (file) => `exec "${process.execPath}" "${join(ROOT, 'scripts/live', file)}" "$@"`;
  writeFileSync(fake, `#!/bin/sh\ncase "$*" in *--input-format*|*--version*|auth*) ${run('fake-claude-sendnow.mjs')};; esac\n${run('fake-claude.mjs')}\n`);
  // Every other agent is a shim that only answers --version, so no real one is ever run.
  const shims = ['gemini', 'grok', 'cursor-agent', 'agy', 'codex', 'kimi', 'opencode', 'dsh'];
  for (const name of shims) writeFileSync(join(BIN, name), '#!/bin/sh\ncase "$*" in *--version*|-v) echo 99.0.0; exit 0;; esac\nexit 1\n');
  for (const name of ['claude', ...shims]) chmodSync(join(BIN, name), 0o755);
  for (const rc of ['.zprofile', '.zshrc']) writeFileSync(join(DIR, 'home', rc), 'export PATH="$HOME/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin"\n');
}

/** One chat of 3,000 messages and 40 prompts for the `long-chat` walk: long answers, code, a table, pictures, many tool steps. */
export const LONG = { id: u(900), title: 'Long notes', prompts: 40 };
/** A chat that went on from a short one, so that one is drawn above it as its earlier part. */
export const CARRIED = { id: u(901), title: 'Carried notes', parent: CHATS[30] };
const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpXxwAAAABJRU5ErkJggg==';

/** Written straight into the scratch database (app and host stopped). */
function seedLong() {
  const picture = join(DIR, 'home', 'code', PROJECT_NAMES[0], 'shot.png');
  writeFileSync(picture, Buffer.from(PNG_1PX, 'base64'));
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const at = Date.now() - 1000;
  const start = at - 3000 * 1000;
  db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at, last_activity_at) VALUES (?, (SELECT project_id FROM sessions WHERE id = ?), 'personal', 'claude', ?, 'done', ?, ?, ?, ?)")
    .run(LONG.id, CHATS[0].id, LONG.title, start, at, at, at);
  const msg = db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)');
  let n = 0;
  const put = (role, ...parts) => msg.run(`long-${String(n).padStart(4, '0')}`, LONG.id, role, JSON.stringify(parts), start + n++ * 1000);
  const text = (t) => ({ type: 'text', text: t });
  db.exec('BEGIN');
  for (let p = 1; p <= LONG.prompts; p++) {
    const words = p === 3 ? ' Remember the zebrafish marker.' : '';
    put('user', text(`Prompt ${p}: check the loader, part ${p}.${words}`), ...(p % 4 === 0 ? [{ type: 'image', path: picture }] : []));
    for (let k = 1; k <= 24; k++) {
      put('assistant', text(`Turn ${p} step ${k}: reading the next file.`));
      put('assistant', { type: 'tool_use', id: `t${p}-${k}`, name: k % 3 ? 'Read' : 'Bash', input: k % 3 ? { file_path: `src/part_${p}_${k}.py` } : { command: `wc -l src/part_${p}_${k}.py` } });
      put('user', { type: 'tool_result', id: `t${p}-${k}`, output: `line ${k}\n`.repeat(8), isError: false });
    }
    put('assistant', text(`Turn ${p} note: the files are read.`));
    const para = (i) => `Answer ${p}.${i}: the loader reads the file once, keeps it, and hands the same copy to each caller, so a second read costs nothing and a change on disk is seen after a restart.`;
    const code = Array.from({ length: 14 }, (_, i) => `export const value_${p}_${i} = load('part-${i}', { retries: ${i} });`).join('\n');
    const table = ['| File | Lines | State |', '| --- | --- | --- |', ...Array.from({ length: 6 }, (_, i) => `| part_${p}_${i}.py | ${40 + i} | read |`)].join('\n');
    put('assistant', text([para(1), '```ts\n' + code + '\n```', para(2), table, para(3), `Answer ${p} ends here.${p === 3 ? ' The zebrafish marker is kept.' : ''}`].join('\n\n')),
      { type: 'worked', durationMs: 42000, toolCount: 24 });
  }
  db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at, last_activity_at) VALUES (?, (SELECT project_id FROM sessions WHERE id = ?), 'personal', 'claude', ?, 'done', ?, ?, ?, ?)")
    .run(CARRIED.id, CHATS[0].id, CARRIED.title, at, at, at, at);
  const two = (id, role, t, ts) => msg.run(id, CARRIED.id, role, JSON.stringify([text(t)]), ts);
  two('carried-0', 'user', `Hand-off from a Claude chat \u201c${CARRIED.parent.title}\u201d (chat id ${CARRIED.parent.id}).`, at);
  two('carried-1', 'assistant', 'Carried on from there.', at + 1);
  two('carried-2', 'user', 'And the second caller?', at + 2);
  two('carried-3', 'assistant', 'It gets the same copy.', at + 3);
  db.exec('COMMIT');
  db.close();
  return n;
}

function makeRepo(name) {
  const path = join(DIR, 'home', 'code', name);
  mkdirSync(join(path, 'src'), { recursive: true });
  writeFileSync(join(path, 'README.md'), `# ${name}\n\nA small sample project.\n`);
  writeFileSync(join(path, 'src', 'main.py'), 'def handle(payload):\n    return payload["body"]\n');
  const git = (...a) => execFileSync('git', ['-C', path, ...a], { env: { HOME: join(DIR, 'home'), PATH: '/usr/bin:/bin', GIT_CONFIG_NOSYSTEM: '1' }, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('-c', 'user.name=Sample', '-c', 'user.email=sample@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'Start');
  return path;
}

/** Old chats written straight into the scratch database (app and host stopped). */
function seedDb(projectIds) {
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const chat = db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at, last_activity_at) VALUES (?, ?, 'personal', 'claude', ?, 'done', ?, ?, ?, ?)");
  const msg = db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)');
  db.exec('BEGIN');
  CHATS.forEach((c, i) => {
    const at = Date.now() - (i + 1) * 600_000;
    chat.run(c.id, projectIds[c.project], c.title, at - 60_000, at, at, at);
    msg.run(`verify-${i}-q`, c.id, 'user', JSON.stringify([{ type: 'text', text: `${c.title}: what does the loader do?` }]), at - 2000);
    msg.run(`verify-${i}-a`, c.id, 'assistant', JSON.stringify([{ type: 'text', text: `${c.title}: it reads the file once and keeps it.` }]), at - 1000);
  });
  db.exec('COMMIT');
  db.close();
}

export async function makeApp() {
  makeHome();
  const ports = await livePorts(['cdp', 'inspector', 'renderer']);
  const env = {
    IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: join(DIR, 'fake-claude.jsonl'),
    FAKE_TOOL_MS: '900000', PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin`,
  };
  const app = { run: null, host: null, page: null, errors: [] };
  const hostPids = new Set();
  const alive = (p) => { try { process.kill(p, 0); return true; } catch { return false; } };
  const notePid = () => { try { hostPids.add(JSON.parse(readFileSync(join(DIR, 'data', 'host.json'), 'utf8')).pid); } catch { /* not started */ } };
  const stopHost = async () => {
    notePid();
    for (const p of hostPids) if (alive(p)) process.kill(p, 'SIGTERM');
    await until('the host to stop', () => ![...hostPids].some(alive), 5000, 50).catch(() => { for (const p of hostPids) if (alive(p)) process.kill(p, 'SIGKILL'); });
    hostPids.clear();
  };

  app.boot = async () => {
    app.run = await launch(DIR, ports, env);
    const win = await until('first window', async () => (await app.run.main.eval('__idxWindows.list()'))[0], 30000, 50);
    app.page = await rendererFor(ports, win.id, 30000);
    await until('usable window', () => app.page.eval(`!!(window.__idxTest && document.querySelector('nav[aria-label=Sidebar]'))`), 30000, 50);
    app.page.ws.addEventListener('message', (m) => {
      const d = JSON.parse(m.data);
      if (d.method === 'Runtime.exceptionThrown') app.errors.push(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text);
    });
    await app.page.send('Runtime.enable');
    await app.run.main.eval(`__idxWindows.setBounds(${JSON.stringify(win.id)}, { x: 0, y: 0, width: 1440, height: 900 })`);
    app.host = await hostRpc(DIR);
    notePid();
  };
  app.stopHost = () => stopHost();
  app.home = join(DIR, 'home');
  app.fakeLog = () => readFileSync(join(DIR, 'fake-claude.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  app.db = (fn) => { const db = new DatabaseSync(join(DIR, 'data', 'idx.db')); try { return fn(db); } finally { db.close(); } };
  /** Stops app and host, writes the long chat, starts again. */
  app.addLong = async () => {
    await app.close();
    await stopHost();
    const rows = seedLong();
    await app.boot();
    await app.openProjects();
    return rows;
  };
  app.close = async () => {
    notePid();
    app.host?.close();
    app.host = null;
    await app.run?.close();
    app.run = null;
  };
  /** Quits the way a person does: Quit, then Quit anyway on the question about busy chats. */
  app.quit = async () => {
    const leaked = await app.run.screenGuard();
    if (!leaked || leaked.dialogs.length || leaked.visible.length) throw new Error(`something reached the screen: ${JSON.stringify(leaked)}`);
    const proc = app.run.app;
    notePid();
    await app.run.main.eval(`(() => { const { dialog } = process.mainModule.require('electron'); dialog.showMessageBox = async (...a) => { const o = a.find((x) => x?.buttons) ?? {}; const i = (o.buttons ?? []).findIndex((b) => /^Quit/.test(b)); return { response: Math.max(i, 0), checkboxChecked: false }; }; return true; })()`);
    app.host?.close();
    app.host = null;
    void app.run.main.send('Runtime.evaluate', { expression: '__idxWindows.quit()' }).catch(() => {}); // never answered: the app is going
    await sleep(500);
    app.run.main.close(); // an open debugger holds the app's exit
    await until('the app to quit', () => proc.exitCode !== null || proc.signalCode !== null, 15000, 50);
    app.run.dropAfterCrash();
    app.run = null;
    await until('the page port to be free', () => new Promise((ok) => { const s = createServer(); s.once('error', () => ok(false)); s.listen(ports.renderer, '127.0.0.1', () => s.close(() => ok(true))); }), 8000, 50);
  };
  app.stop = async () => {
    await app.close().catch((e) => console.log(`close: ${e.message}`));
    await stopHost();
    killLeftovers(DIR);
    if (!process.env.VERIFY_KEEP) rmSync(DIR, { recursive: true, force: true });
  };

  // ---- the page
  app.eval = (expr) => app.page.eval(expr);
  app.state = (body) => app.eval(`(() => { const s = window.__idxTest.getState(); return (${body}); })()`);
  app.expect = (what, expr, ms = 8000) => until(what, () => app.eval(expr), ms, 50);
  app.see = (what, selector, ms) => app.expect(what, `!!document.querySelector(${JSON.stringify(selector)})`, ms);
  app.inChat = (text) => app.expect(`"${text}" in the chat`, `[...document.querySelectorAll('[role=log]')].some((l) => l.innerText.includes(${JSON.stringify(text)}))`, 10000);
  app.front = () => app.state(`s.view === 'chat' ? s.activeSessionByProject[s.activeProjectId] ?? null : null`);
  app.open = async (chat) => {
    await revealChatRow(app.page, chat.id);
    await until(`${chat.title} in front`, async () => (await app.front()) === chat.id, 8000, 50);
  };
  /** A real mouse press on the first visible match. */
  app.click = async (selector, text = '') => {
    const find = `[...document.querySelectorAll(${JSON.stringify(selector)})].findIndex((e) => e.getBoundingClientRect().width > 0 && e.innerText.includes(${JSON.stringify(text)}))`;
    const i = await until(`${selector} ${text}`, async () => { const n = await app.eval(find); return n >= 0 ? { n } : null; }, 8000, 50);
    await settleTarget(app.page, selector, i.n);
    const at = await app.eval(`(() => { const e = document.querySelectorAll(${JSON.stringify(selector)})[${i.n}]; const r = e.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; const hit = document.elementFromPoint(x, y); return { x, y, ok: !!hit && (e.contains(hit) || hit.contains(e)) }; })()`);
    if (!at.ok) throw new Error(`${selector} ${text} is covered`);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await app.page.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 });
  };
  /** `enter`, `mod+k`, `mod+shift+i`: a real key press (the page's own handlers see it). */
  app.key = async (combo) => {
    const parts = combo.split('+');
    const k = parts.pop();
    const modifiers = (parts.includes('alt') ? 1 : 0) | (parts.includes('ctrl') ? 2 : 0) | (parts.includes('mod') ? 4 : 0) | (parts.includes('shift') ? 8 : 0);
    const [key, code, vk, text] = k === 'enter' ? ['Enter', 'Enter', 13, '\r'] : k === 'escape' ? ['Escape', 'Escape', 27] : k === 'backspace' ? ['Backspace', 'Backspace', 8] : k === 'up' ? ['ArrowUp', 'ArrowUp', 38] : k === 'down' ? ['ArrowDown', 'ArrowDown', 40] : [parts.includes('shift') ? k.toUpperCase() : k, `Key${k.toUpperCase()}`, k.toUpperCase().charCodeAt(0)];
    const t = text && !modifiers ? { text, unmodifiedText: text } : {};
    await app.page.send('Input.dispatchKeyEvent', { type: t.text ? 'keyDown' : 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, modifiers, ...t });
    await app.page.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers });
  };
  app.type = async (text) => {
    await app.click(BOX);
    await app.page.send('Input.insertText', { text });
    await app.expect('the typed words in the box', `document.querySelector(${JSON.stringify(BOX)})?.value.endsWith(${JSON.stringify(text)})`, 3000);
  };
  app.picture = async (path) => writeFileSync(path, Buffer.from((await app.page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  app.openProjects = () => openAllProjects(app.page);
  /** Picks files in the message box's own file input, as the Attach dialog would. */
  app.attach = async (paths) => {
    const { root } = await app.page.send('DOM.getDocument', {});
    const { nodeId } = await app.page.send('DOM.querySelector', { nodeId: root.nodeId, selector: 'form[aria-label=Composer] input[type=file]' });
    await app.page.send('DOM.setFileInputFiles', { nodeId, files: paths });
  };
  /** A real picture in the scratch folder. */
  app.png = (name) => {
    const path = join(DIR, 'home', name);
    writeFileSync(path, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpXxwAAAABJRU5ErkJggg==', 'base64'));
    return path;
  };
  /** While broken, the fake agent dies as it starts (it still answers --version), so a send fails and keeps its bubble. */
  app.breakAgent = (broken) => {
    const fake = join(BIN, 'claude');
    if (!broken) return renameSync(`${fake}.away`, fake);
    renameSync(fake, `${fake}.away`);
    writeFileSync(fake, '#!/bin/sh\ncase "$*" in *--version*) echo "2.1.295 (Claude Code)"; exit 0;; esac\necho "the sample agent could not start" >&2\nexit 1\n');
    chmodSync(fake, 0o755);
  };
  /** File > New Window. `use(fn)` runs the walk's helpers against it, then goes back to the first window. */
  app.newWindow = async () => {
    const ids = async () => (await app.run.main.eval('__idxWindows.list()')).map((w) => w.id);
    const before = await ids();
    await app.run.main.eval(`(() => { const { Menu } = process.mainModule.require('electron'); const walk = (l) => l.some((i) => (i.label === 'New Window' ? (i.click(), true) : i.submenu ? walk(i.submenu.items) : false)); return walk(Menu.getApplicationMenu().items); })()`);
    const id = await until('a second window', async () => (await ids()).find((w) => !before.includes(w)), 15000, 100);
    const page = await rendererFor(ports, id, 30000);
    await until('second window usable', () => page.eval(`!!(window.__idxTest && document.querySelector('nav[aria-label=Sidebar]'))`), 30000, 50);
    await app.run.main.eval(`__idxWindows.setBounds(${JSON.stringify(id)}, { x: 0, y: 0, width: 1440, height: 900 })`);
    const first = app.page;
    return {
      use: async (fn) => { app.page = page; try { return await fn(); } finally { app.page = first; } },
      close: async () => { page.close(); await app.run.main.eval(`__idxWindows.close(${JSON.stringify(id)})`); },
    };
  };

  /** A full app: 6 projects, 40 chats, then 6 waiting, 7 finished and 3 working for real through the host. */
  app.seed = async () => {
    await app.boot();
    const ids = [];
    for (const name of PROJECT_NAMES) ids.push((await app.host.call('project.create', { path: makeRepo(name) })).id);
    await app.host.call('settings.set', { autonomousOffer: 'later' });
    await app.close();
    await stopHost();
    seedDb(ids);
    await app.boot();
    await app.openProjects();
    const send = (chat, text) => app.host.call('session.send', { id: chat.id, input: { text } });
    for (const c of APPROVALS) await send(c, '!ask npm run lint');
    for (const c of QUESTIONS) await send(c, '!question');
    for (const c of FINISHED) await send(c, 'tidy the notes');
    for (const c of WORKING) await send(c, '!long');
    const status = (list, want) => `${JSON.stringify(list.map((c) => c.id))}.every((id) => ${JSON.stringify(want)}.includes(s.sessions[id]?.status))`;
    await until('the seeded states', () => app.state(`${status([...APPROVALS, ...QUESTIONS], ['needs_you'])} && ${status(FINISHED, ['done', 'idle'])} && ${status(WORKING, ['working'])}`), 60000, 200);
  };
  return app;
}
