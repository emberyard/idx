// Live-check toolkit: a hidden scratch "IDX Dev" (fake driver, scratch data dir and HOME, mock keychain) driven over
// CDP (renderers) and the main-process inspector (the IDX_TEST_WINDOWS_HOOK `__idxWindows` hook). It never touches the
// user's IDX data, Keychain or screen: windows stay hidden (IDX_HIDE_WINDOWS + stealth.cjs), captures are CDP only.
import { spawn, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MARKER_ENV, TAG_ENV, runGuard } from './reaper.mjs';

export const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const DESKTOP = join(ROOT, 'apps/desktop');
// IDX-1349: IDX_LIVE_RENDERER_DIST serves another build of the renderer (the speed sweep's unminified build, for readable component names).
const DIST = process.env.IDX_LIVE_RENDERER_DIST ? resolve(process.env.IDX_LIVE_RENDERER_DIST) : join(ROOT, 'apps/renderer/dist');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * IDX-1600: Changes and Work are rows of the Panels group of the chat's ... menu (`button[aria-label="More chat actions"]`); there is no More button. In-page
 * async snippet for `eval` (awaitPromise): opens that menu, waits for the row, then clicks it when its state differs from `want` (true / false; null = always
 * toggle) and closes the menu otherwise. Returns false when there is no such button or row. `label` is the panel's name ('Changes', 'Work').
 */
export const morePaneJs = (label, want = null) => `(async () => { const more = document.querySelector('button[aria-label="More chat actions"]'); if (!more) return false; more.click(); let row = null; for (let i = 0; i < 40 && !row; i++) { row = [...document.querySelectorAll('[role=menuitemcheckbox]')].find((r) => r.textContent.trim().startsWith(${JSON.stringify(label)})); if (!row) await new Promise((r) => setTimeout(r, 50)); } if (!row) return false; const on = row.getAttribute('aria-checked') === 'true'; if (${JSON.stringify(want)} === null || on !== ${JSON.stringify(want)}) row.click(); else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; })()`;

/** Ticket 779: live runs the dev-flavor app, which prefixes the native title with "DEV · ". Assertions read the product title. */
export function productWindowTitle(title) {
  return String(title ?? '').replace(/^DEV · /, '');
}
// IDX-491: a cold Electron start under load (other live runs, builds) took more than the 20 s default of `until`: live:switch failed at step "start", live:newchat/permissions at 'main inspector' / 'windows hook'.
export const LAUNCH_MS = Number(process.env.IDX_LIVE_LAUNCH_MS ?? 90000);
export const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

/**
 * IDX-273: nothing in a live run may wait forever. `step(name)` names what the run is doing now; every CDP / host answer counts as
 * progress. `stallWatch(ms, cleanup)` fails the run LOUDLY (step name, last call, app output tail), cleans up and exits 3 when
 * nothing has answered for `ms`. Every CDP call and host call also has its own timeout, so a frozen renderer or host fails the step
 * that called it, by name, instead of hanging the run.
 */
const progress = { step: 'start', last: 'nothing yet', at: Date.now() };
export const step = (name) => { progress.step = name; progress.at = Date.now(); };
const touch = (what) => { progress.last = what; progress.at = Date.now(); };
export function stallWatch(ms, cleanup = async () => {}) {
  const timer = setInterval(() => {
    const idle = Date.now() - progress.at;
    if (idle < ms) return;
    clearInterval(timer);
    console.error(`FAIL STUCK: no CDP/host answer for ${Math.round(idle / 1000)}s. step: "${progress.step}"; last call: ${progress.last}`);
    process.exitCode = 3;
    Promise.race([cleanup(), sleep(20000)]).catch(() => undefined).finally(() => process.exit(3));
  }, 5000);
  timer.unref();
  return () => clearInterval(timer);
}

/**
 * IDX-1433: a harness that aborts half way used to print "FAIL 5 of 23 checks" while 80 written checks never ran. At exit, `results()`
 * prints one coverage line for the calling script: checks run, failed, and the literal-named checks written in its source that never ran
 * (names built with `${}` cannot be matched and are only counted). Report only: the exit code stays the harness's own.
 */
export function notRunChecks(source, ranNames) {
  const ran = new Set(ranNames);
  const literal = new Set();
  let templated = 0;
  for (const m of source.matchAll(/(?<![.\w$])check\(\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1(\s*,\s*false\b)?/g)) {
    if (m[3]) continue; // `check(name, false, err)`: recorded only when the run crashes (a catch), never expected to run
    if (m[1] === '`' && m[2].includes('${')) { templated++; continue; }
    literal.add(m[2].replace(/\\(.)/g, '$1'));
  }
  return { written: literal.size, templated, notRun: [...literal].filter((n) => !ran.has(n)) };
}

function callerScript() {
  // The script node was started with is the suite (IDX-1433 review: a helper module calling results() must not be read instead).
  const main = process.argv[1];
  if (main && /\.mjs$/.test(main) && !main.endsWith('/scripts/live/lib.mjs')) return main;
  const lines = String(new Error().stack ?? '').split('\n').slice(1);
  for (const l of lines) {
    const m = /(file:\/\/[^\s)]+?\.mjs)(?::\d+){0,2}\)?\s*$/.exec(l.trim());
    if (m && !m[1].endsWith('/scripts/live/lib.mjs')) return fileURLToPath(m[1]);
  }
  return null;
}

let coverageHooked = false;
function hookCoverage(list) {
  if (coverageHooked) return;
  coverageHooked = true;
  const script = callerScript();
  process.on('exit', () => {
    if (!script || list.length === 0 && !existsSync(script)) return;
    let src = '';
    try { src = readFileSync(script, 'utf8'); } catch { return; }
    const { written, templated, notRun } = notRunChecks(src, list.map((r) => r.name));
    const failed = list.filter((r) => !r.ok).length;
    console.log(`coverage: ${list.length} checks ran, ${failed} failed; ${notRun.length} of ${written} named checks in ${basename(script)} never ran${templated ? ` (+${templated} built names not counted)` : ''}`);
    if (notRun.length > 0) console.log(`not run: ${notRun.slice(0, 40).map((n) => JSON.stringify(n)).join(', ')}${notRun.length > 40 ? ', …' : ''}`);
  });
}

export function results() {
  const list = [];
  hookCoverage(list);
  const check = function (name, ok, detail) {
    if (typeof name !== 'string' || arguments.length < 2 || typeof ok === 'string' || (ok && typeof ok.then === 'function')) {
      throw new Error(`check() needs a name and a real result (a string or a promise always passes): ${JSON.stringify(name)}`);
    }
    list.push({ name, ok: !!ok, ...(detail === undefined ? {} : { detail }) });
    touch(`check: ${name}`);
    log(ok ? 'PASS' : 'FAIL', name, detail === undefined ? '' : JSON.stringify(detail).slice(0, 300));
  };
  return { list, check };
}

export async function until(what, fn, ms = 20000, every = 250) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try { last = await fn(); if (last) return last; } catch (e) { if (e?.fatal) throw e; last = String(e); } // IDX-491: `fatal` = waiting longer cannot help
    await sleep(every);
  }
  throw new Error(`timeout waiting for ${what}: ${JSON.stringify(last)?.slice(0, 300)}`);
}

/**
 * Playwright's expect: poll until `fn` is truthy, then return `{ ok: true, value }`.
 * On timeout return `{ ok: false, value }` with the last look. It does not throw and it does not sleep a fixed gap first.
 * A check then records that value, so a miss says what was on screen.
 */
export async function see(what, fn, ms = 8000, every = 100) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return { ok: true, value: last };
    } catch (e) {
      if (e?.fatal) throw e;
      last = String(e);
    }
    const left = end - Date.now();
    if (left <= 0) break;
    await sleep(Math.min(every, left));
  }
  return { ok: false, value: last };
}

/**
 * Wait until what `fn` reads has not changed for `quietMs`, then return it. The condition is "it stopped moving"
 * (a window resize, a chat painting in, a file being written), where a fixed pause only guessed how long that takes.
 * Throws if it never goes quiet within `maxMs`.
 */
export async function quiet(what, fn, { quietMs = 400, every = 100, maxMs = 8000 } = {}) {
  const end = Date.now() + maxMs;
  let last; let since = Date.now(); let first = true;
  while (Date.now() < end) {
    let now;
    try { now = JSON.stringify(await fn()); } catch (e) { if (e?.fatal) throw e; now = `error:${String(e)}`; }
    if (first || now !== last) { last = now; since = Date.now(); first = false; }
    else if (Date.now() - since >= quietMs) return last === undefined ? undefined : (last.startsWith('error:') ? undefined : JSON.parse(last));
    await sleep(every);
  }
  throw new Error(`timeout waiting for ${what} to go quiet: ${String(last).slice(0, 300)}`);
}

/** The size of a directory tree: file count and newest mtime. Moves while the app is still writing into it. */
export function dirStamp(dir) {
  let files = 0; let newest = 0;
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) { try { walk(p); } catch { /* gone */ } continue; }
      try { files++; newest = Math.max(newest, statSync(p).mtimeMs); } catch { /* gone */ }
    }
  };
  try { walk(dir); } catch { /* not there yet */ }
  return { files, newest };
}

/** The first-run offer is not part of these checks. Wait until its button is there, then skip it. If it never comes, the click is a no-op. */
export async function skipIntro(page) {
  const there = `!![...document.querySelectorAll('[data-first-run] button, [role=dialog] button')].find((b) => /^Skip for now/.test(b.innerText || ''))`;
  await see('intro', () => page.eval(there), 2000);
  await page.eval(`[...document.querySelectorAll('[data-first-run] button, [role=dialog] button')].find((b) => /^Skip for now/.test(b.innerText || ''))?.click()`);
}

/** Returns as soon as the launched app has exited. Close already asked it to quit. If it is still up when the wait ends, the run fails. */
export async function settled(run, ms = 4000) {
  const app = run?.app;
  if (!app || app.exitCode !== null || app.signalCode !== null) return true;
  await until('app exited', () => (app.exitCode !== null || app.signalCode !== null) ? true : null, ms, 50).catch(() => {});
  const gone = app.exitCode !== null || app.signalCode !== null;
  if (!gone) {
    console.error('FAIL the app was still running when the quit wait ended');
    process.exitCode = 1;
  }
  return gone;
}

/**
 * Wait until `fn` is missing (null, false, 0, '').
 * `until` returns on the first truthy value, so `until(() => !node)` never finishes: false is not an answer.
 * Playwright and Cypress retry the assertion. This is the same idea for "it went away".
 */
export async function untilGone(what, fn, ms = 8000, every = 100) {
  return until(what, async () => {
    const value = await fn();
    return value ? null : true;
  }, ms, every);
}

/**
 * Stay true for the whole window. Returns false on the first miss, so a double send fails at once
 * instead of after a sleep that then reads the damage. The success path still waits `ms`: that wait is the assertion.
 */
/**
 * Watch while `fn` stays true. A miss before `minMs` fails at once (the thing never really started).
 * A miss after `minMs` ends the watch (the stream finished). The watch also ends at `maxMs`.
 * The gap between looks is `every`, never a fixed sleep of the whole window.
 */
export async function whileLive(what, fn, { minMs = 400, maxMs = 8000, every = 200 } = {}) {
  const end = Date.now() + maxMs;
  // The failing look's own time does not count. A slow first miss used to return true
  // because the clock had already passed minMs, so a stream that never started looked live.
  let sawTrueAt = null;
  while (Date.now() < end) {
    let ok = false;
    try { ok = !!(await fn()); } catch { ok = false; }
    if (!ok) return sawTrueAt != null && Date.now() - sawTrueAt >= minMs;
    if (sawTrueAt == null) sawTrueAt = Date.now();
    const left = end - Date.now();
    if (left <= 0) break;
    await sleep(Math.min(every, left));
  }
  return true;
}

/**
 * The stream has to start, then stay live for at least `minMs`. A swallowed timeout used to let the
 * next assertion run against a chat that never streamed. Throws instead.
 */
export async function watchUntilEnds(what, fn, { startMs = 15000, minMs = 400, maxMs = 8000, every = 200 } = {}) {
  let started = false;
  try { started = !!(await until(what, fn, startMs, every)); } catch { started = false; }
  if (!started) throw new Error(`${what}: it never started`);
  const lived = await whileLive(what, fn, { minMs, maxMs, every });
  if (!lived) throw new Error(`${what}: it ended before it had really started`);
  return true;
}

/** Teardown decision for the screen guard. No answer is a failure: an empty stand-in used to look like a clean screen. */
export function guardVerdict(guarded) {
  if (!guarded) return { answered: false, fail: true, quitAsked: 0 };
  const dialogs = Array.isArray(guarded.dialogs) ? guarded.dialogs : [];
  const visible = Array.isArray(guarded.visible) ? guarded.visible : [];
  const allDialogs = Array.isArray(guarded.allDialogs) ? guarded.allDialogs : [];
  const quitAsked = allDialogs.filter((d) => /still working/.test(String(d?.message ?? ''))).length;
  const activations = Array.isArray(guarded.activations) ? guarded.activations : [];
  return { answered: true, fail: dialogs.length > 0 || visible.length > 0 || activations.length > 0, quitAsked };
}

/**
 * Turn a screen-guard read into the object `guardVerdict` scores.
 * A failed or shapeless read is null (the guard did not answer). An empty dialog list is a real clean screen.
 */
export function screenGuardReport(raw, allow = []) {
  if (!raw || typeof raw !== 'object') return null;
  if (!Array.isArray(raw.dialogs) || !Array.isArray(raw.visible)) return null;
  const allowList = Array.isArray(allow) ? allow : [];
  const dialogs = raw.dialogs.filter((d) => !allowList.some((a) => String(d?.message ?? '').includes(a)));
  return { dialogs, visible: raw.visible, allDialogs: raw.dialogs, activations: Array.isArray(raw.activations) ? raw.activations : [] }; // IDX-1881: times the scratch app became the front app
}

export async function hold(what, fn, ms = 1500, every = 100) {
  const end = Date.now() + ms;
  let last = true;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (!last) return false;
    } catch (err) {
      last = err;
      return false;
    }
    const left = end - Date.now();
    if (left <= 0) break;
    await sleep(Math.min(every, left));
  }
  return last === true || last === undefined ? true : !!last;
}

const json = async (url) => (await fetch(url, { signal: AbortSignal.timeout(10000) })).json();

/** Parse one JSON-RPC frame. A bad frame is dropped; throwing inside the socket listener killed the run. */
export function readRpcMessage(data) {
  try { return JSON.parse(data); } catch { return null; }
}

/** Reject every in-flight call and drop it. `settle` is the waiter stored by `send` / `hostRpc`. */
export function settleWaits(wait, message) {
  for (const [id, settle] of wait) {
    wait.delete(id);
    try { settle({ error: { message } }); } catch { /* already settled */ }
  }
}

/** Resolve when `ws` opens. A socket that accepts and never completes used to wait forever. `fatal` so `until` stops. */
export function waitForOpen(ws, timeoutMs, label) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      try { ws.close(); } catch { /* not open */ }
      reject(Object.assign(new Error(`${label} timed out after ${timeoutMs} ms`), { fatal: true }));
    }, timeoutMs);
    ws.addEventListener('open', () => { clearTimeout(t); resolve(); });
    ws.addEventListener('error', (err) => { clearTimeout(t); reject(err); });
  });
}

export class Cdp {
  constructor(ws) {
    this.ws = ws; this.n = 0; this.wait = new Map(); this.timeoutMs = 60_000;
    ws.addEventListener('message', (m) => {
      const d = readRpcMessage(m.data);
      if (!d || !d.id || !this.wait.has(d.id)) return;
      const settle = this.wait.get(d.id);
      this.wait.delete(d.id);
      settle(d);
      touch('cdp answered');
    });
  }
  static async open(url, { timeoutMs = 60_000, WebSocketImpl = WebSocket } = {}) {
    const ws = new WebSocketImpl(url);
    await waitForOpen(ws, timeoutMs, 'cdp open');
    return new Cdp(ws);
  }
  send(method, params = {}) {
    const id = ++this.n;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((r, j) => {
      const t = setTimeout(() => {
        if (!this.wait.has(id)) return;
        this.wait.delete(id);
        j(new Error(`timeout ${method} (60 s, step "${progress.step}")`)); // a 4K page with hundreds of rows can take a while under load
      }, this.timeoutMs);
      this.wait.set(id, (d) => { clearTimeout(t); d.error ? j(new Error(`${method}: ${d.error.message}`)) : r(d.result); });
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`eval: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value;
  }
  async shot(path) {
    const r = await this.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path, Buffer.from(r.data, 'base64'));
    return path;
  }
  close() {
    settleWaits(this.wait, 'cdp closed');
    try { this.ws.close(); } catch { /* gone */ }
  }
}

/** Signal a child. False when it has already exited or kill throws (ESRCH between the check and the signal). */
export function signalChild(child, signal) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return false;
  try { child.kill(signal); return true; } catch { return false; }
}

/**
 * IDX-546: debug ports are never fixed numbers. `livePorts(['cdp', 'inspector'])` hands this run free ports by name
 * ({ cdp, inspector }), found by really binding them (127.0.0.1 and ::1) and CLAIMED in /private/tmp/idx-live-ports/<port>
 * (owner pid, so two runs starting at the same instant can never get the same one; a claim whose owner died is reused).
 * The ports stay the same for the whole run (a relaunch keeps its page origin); claims are released when the run exits.
 * Range 20000-29999 (below the OS ephemeral range). Needs no lock, so suites can run side by side.
 */
const PORT_CLAIMS = process.env.IDX_LIVE_PORT_CLAIMS_DIR ?? '/private/tmp/idx-live-ports'; // the env override is for tests only
const claimed = new Set();
const bindable = (port, host) => new Promise((r) => { const s = createNetServer(); s.once('error', () => r(false)); s.listen(port, host, () => s.close(() => r(true))); });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const releasePorts = () => { for (const p of claimed) rmSync(join(PORT_CLAIMS, String(p)), { recursive: true, force: true }); claimed.clear(); };
export async function livePorts(names = ['cdp', 'inspector'], { min = 20000, max = 29999 } = {}) {
  mkdirSync(PORT_CLAIMS, { recursive: true });
  if (claimed.size === 0) { for (const sig of ['exit']) process.once(sig, releasePorts); for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => { releasePorts(); process.exit(130); }); }
  const out = {};
  for (const name of names) {
    for (let tries = 0; tries < 200; tries++) {
      const port = min + Math.floor(Math.random() * (max - min + 1));
      const dir = join(PORT_CLAIMS, String(port));
      try { mkdirSync(dir); } catch {
        // IDX-491: another run has made the dir but not yet written its owner file (two runs starting in the same instant: live:switch died with ENOENT here).
        // A claim with no owner yet is taken; one that stays ownerless for 5 s was abandoned and is reused.
        let owner = 0;
        try { owner = Number(readFileSync(join(dir, 'owner'), 'utf8').trim()); } catch { if (Date.now() - (statSync(dir, { throwIfNoEntry: false })?.mtimeMs ?? 0) < 5000) continue; }
        if (owner && alive(owner)) continue;
        rmSync(dir, { recursive: true, force: true }); try { mkdirSync(dir); } catch { continue; }
      }
      writeFileSync(join(dir, 'owner'), String(process.pid));
      if ((await bindable(port, '127.0.0.1')) && (await bindable(port, '::1').then((ok) => ok, () => true))) { out[name] = port; claimed.add(port); break; }
      rmSync(dir, { recursive: true, force: true });
    }
    if (out[name] === undefined) throw new Error(`livePorts: no free port for ${name} in ${min}-${max}`);
  }
  return out;
}

/** IDX-1349: a script every page of the next launches runs first in <head> (the speed sweep's boot clock). */
let liveHeadScript = '';
export function setLiveHeadScript(src) { liveHeadScript = src ?? ''; }

/** Serves the built renderer (apps/renderer/dist) on 127.0.0.1; the unpackaged app loads it via IDX_RENDERER_URL. */
function serveRenderer(port = 0, firstRun = false, whatsNew = false) {
  // IDX-219: a fresh data dir is a first run, and the "Set up permissions" dialog (IDX-168) then sits over the window and eats
  // keystrokes. A live check is about something else, so the page starts with that offer already answered; only the permissions
  // check (firstRun) wants to see it. Seeded before the app runs, and only when the pref is still unset (a relaunch keeps its own).
  const seed = `<script>try{var k='idx.prefs',p=JSON.parse(localStorage.getItem(k)||'{}');if(p.permissionsIntroSeen===undefined){p.permissionsIntroSeen=true;if(p.editor===undefined)p.editor='default';}if(p.firstRunSeen===undefined)p.firstRunSeen=true;localStorage.setItem(k,JSON.stringify(p));}catch(e){}</script>`;
  // IDX-334: after IDX-331 a launch that has told nothing shows the What's new toast over the window, which the layout audits read as a
  // translucent card over text. A live check is about something else, so the version is already marked as told; only the What's new
  // check (IDX_LIVE_WHATS_NEW=1) wants the card. Seeded only while unset, so a relaunch keeps its own.
  const seenKey = 'idx.whatsnew.seen'; const appVersion = JSON.parse(readFileSync(join(ROOT, 'apps/desktop/package.json'), 'utf8')).version;
  const seedWhatsNew = whatsNew ? '' : `<script>try{if(localStorage.getItem('${seenKey}')===null)localStorage.setItem('${seenKey}','${appVersion}');}catch(e){}</script>`;
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json' };
  const server = createServer((req, res) => {
    const rel = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
    let file = join(DIST, rel === '/' ? 'index.html' : rel);
    if (!file.startsWith(DIST) || !existsSync(file)) file = join(DIST, 'index.html');
    res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' });
    const body = readFileSync(file);
    const head = liveHeadScript ? `<script>${liveHeadScript}</script>` : '';
    res.end(extname(file) === '.html' && (head || !firstRun) ? body.toString('utf8').replace('<head>', `<head>${head}${firstRun ? '' : seed + seedWhatsNew}`) : body);
  });
  return new Promise((r) => server.listen(port, '127.0.0.1', () => r(server)));
}

/**
 * Starts a hidden IDX Dev on `dir` (data in dir/data, HOME in dir/home: the login shell reads no user rc files).
 * `ports`: { cdp, inspector }. Returns { app, main (inspector Cdp), close() }.
 */
/** Follow the path that exists, including a symlink, and keep the missing tail. */
function canonical(dir) {
  const abs = resolve(dir);
  const missing = [];
  let cur = abs;
  while (!existsSync(cur)) {
    const parent = dirname(cur);
    if (parent === cur) break;
    missing.push(basename(cur));
    cur = parent;
  }
  let real = cur;
  try { real = realpathSync(cur); } catch { /* the root is not there */ }
  return missing.length ? join(real, ...missing.reverse()) : real;
}

/** A live run that points at the installed app's data, or the dev app's data, is refused. Scratch dirs only. A symlink into either is the same directory. */
export function assertScratchDir(dir) {
  const abs = resolve(dir);
  const paths = new Set([canonical(abs)]);
  let cur = abs;
  while (true) {
    try {
      if (lstatSync(cur).isSymbolicLink()) paths.add(canonical(resolve(dirname(cur), readlinkSync(cur))));
    } catch { /* this piece is not on disk yet */ }
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  const home = homedir();
  const banned = ['IDX', 'IDX-dev'].map((name) => canonical(join(home, 'Library', 'Application Support', name)));
  for (const real of paths) {
    for (const b of banned) {
      if (real === b || real.startsWith(b + '/')) throw new Error(`refusing a real IDX directory: ${real}`);
    }
  }
}

/** IDX-1334: the debug ports each scratch folder's app was launched with (hostRpc reads the host token from that app's window). */
const launchedPorts = new Map();
export async function launch(dir, ports, extraEnv = {}) {
  assertScratchDir(dir);
  launchedPorts.set(dir, ports);
  if (!existsSync(join(DIST, 'index.html')) || !existsSync(join(DESKTOP, 'out/main/index.js'))) throw new Error('build first: pnpm build');
  const exec = execFileSync(process.execPath, ['scripts/dev-app.ts'], { cwd: DESKTOP, encoding: 'utf8' }).trim().split('\n').at(-1);
  const server = await serveRenderer(ports.renderer ?? 0, extraEnv.IDX_LIVE_FIRST_RUN === '1', extraEnv.IDX_LIVE_WHATS_NEW === '1'); // a fixed port keeps the page origin (so localStorage) across a relaunch
  for (const d of ['data', 'home']) mkdirSync(join(dir, d), { recursive: true });
  const env = {
    HOME: join(dir, 'home'), USER: process.env.USER ?? 'idx', SHELL: '/bin/zsh', TMPDIR: process.env.TMPDIR ?? '/tmp',
    PATH: '/usr/bin:/bin:/usr/sbin:/sbin', // a Dock launch: the host's login-shell import supplies the rest
    IDX_BUILD_FLAVOR: 'dev', IDX_DEV_MARKER: '0', IDX_PHONE_DEFAULT_OFF: '1', IDX_DATA_DIR: join(dir, 'data'), IDX_HIDE_WINDOWS: '1', IDX_TEST_WINDOWS_HOOK: '1',
    IDX_CLAUDE_CHROME_DEFAULT: '0', // IDX-1566: scratch runs start Claude without --chrome (the fake CLIs and launch-line checks expect the plain line)
    IDX_AUTONOMOUS_DEFAULT: '0', // IDX-742: scratch runs start on the old defaults; the approvals check opts in
    IDX_SIGNALS: '0', // ticket 1583: a live run never sends the anonymous counts
    IDX_FAKE_DRIVER: '1', IDX_INSECURE_SECRETS: '1', IDX_RENDERER_URL: `http://127.0.0.1:${server.address().port}/`,
    NODE_OPTIONS: `--require ${JSON.stringify(join(ROOT, 'scripts/live/stealth.cjs'))}`, // quoted: the path may have spaces
    ...extraEnv,
  };
  assertScratchDir(env.IDX_DATA_DIR);
  if (resolve(env.HOME) === resolve(homedir())) throw new Error('refusing to launch with the real home directory');
  // IDX-774: V8 coverage of the main process and the host it spawns (the host inherits this env). The renderer is CDP, below.
  let stopCoverage = null;
  if (process.env.IDX_COVERAGE_DIR) {
    mkdirSync(process.env.IDX_COVERAGE_DIR, { recursive: true });
    env.NODE_V8_COVERAGE = process.env.IDX_COVERAGE_DIR;
  }
  // IDX-435: the app carries this run's marker and is reaped by exact pid, and its marked children by the exit sweep, even when the harness throws. Not `detached` (IDX-569): a setsid'd app could not spawn its terminals (posix_spawnp failed in live:terminals).
  const guard = runGuard(dir);
  env[MARKER_ENV] = guard.runId;
  if (process.env[TAG_ENV]) env[TAG_ENV] = process.env[TAG_ENV]; // IDX-491: the lock's tag follows the app (the env above is built, not inherited)
  const t0 = Date.now();
  const app = guard.track(spawn(exec, ['.', '--use-mock-keychain', `--remote-debugging-port=${ports.cdp}`, `--inspect=${ports.inspector}`], { cwd: DESKTOP, env, stdio: ['ignore', 'pipe', 'pipe'] }), { detached: false });
  if (process.env.IDX_COVERAGE_DIR) stopCoverage = trackRendererCoverage(ports, process.env.IDX_COVERAGE_DIR);
  let out = '';
  app.stdout.on('data', (b) => { out += b; });
  app.stderr.on('data', (b) => { out += b; });
  // IDX-491: wait on the condition (the inspector answers) for as long as a loaded Mac needs, but stop at once if the app has already exited: a dead app never answers.
  const exited = () => app.exitCode !== null || app.signalCode !== null;
  const target = await until('main inspector', async () => { if (exited()) throw Object.assign(new Error(`the app exited before its inspector answered (code ${app.exitCode}, signal ${app.signalCode})`), { fatal: true }); return (await json(`http://127.0.0.1:${ports.inspector}/json/list`))[0]; }, LAUNCH_MS)
    .catch((err) => { guard.reap(app); server.close(); throw new Error(`${err.message}\napp output: ${out.slice(-1500)}`); });
  const main = await Cdp.open(target.webSocketDebuggerUrl);
  await until('windows hook', () => main.eval('typeof globalThis.__idxWindows === "object"'), LAUNCH_MS)
    .catch((err) => { guard.reap(app); server.close(); throw new Error(`${err.message}\napp output: ${out.slice(-2000)}`); });

  /**
   * ticket 222: nothing of a scratch run may reach the user's screen. Native dialogs are stubbed (stealth.cjs) and recorded;
   * `screenGuard()` returns what leaked: any native dialog not listed in `allow` (a substring of its message), and any window
   * that is visible and not transparent. Every harness reads it at teardown (close()), which fails the run (exit code 1).
   */
  const screenGuard = async (allow = []) => {
    const r = await main.eval(`(() => { const { BrowserWindow } = process.mainModule.require('electron'); return { dialogs: globalThis.__idxNativeDialogs ?? [], activations: globalThis.__idxActivations ?? [], visible: BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && w.isVisible() && w.getOpacity() > 0).map((w) => w.getTitle()) }; })()`).catch(() => null);
    return screenGuardReport(r, allow);
  };
  const close = async ({ budgetMs = 20000 } = {}) => {
    // Teardown never needs the quit-while-working confirm: stop every working chat (and, IDX-419, every chat waiting on an answer, which the quit guard also lists) first, then check nothing leaked.
    // A wedged inspector used to sit on the 60 s CDP timeout after the pictures were already written. Every step below stops at the budget.
    // IDX-1143: a blocked event loop (or a promise waited outside the race) ignores that budget. chatstream sat in close() for 30 minutes;
    // stallWatch is not armed by every harness, and watchdog.mjs only reaps after the harness is already dead. A separate process SIGKILLs this one.
    const alarm = spawn(process.execPath, ['-e', `setTimeout(() => { try { process.kill(${process.pid}, 'SIGKILL'); } catch { /* gone */ } }, ${budgetMs + 8000})`], { detached: true, stdio: 'ignore' });
    alarm.unref();
    const disarm = () => { try { alarm.kill('SIGKILL'); } catch { /* gone */ } };
    const deadline = Date.now() + budgetMs;
    const left = () => Math.max(0, deadline - Date.now());
    const within = (p, ms) => Promise.race([p, sleep(ms).then(() => undefined)]);
    try {
      await within((async () => {
        const host = await hostRpc(dir);
        const all = await host.call('session.list', {}).catch(() => []);
        for (const sess of Array.isArray(all) ? all : []) if (sess?.status === 'working' || sess?.status === 'needs_you') await host.call('session.interrupt', { id: sess.id }).catch(() => null);
        host.close();
      })(), Math.min(15000, left()));
    } catch { /* host not up */ }
    const guarded = await within(screenGuard(extraEnv.IDX_LIVE_ALLOW_DIALOGS ? extraEnv.IDX_LIVE_ALLOW_DIALOGS.split('|') : [app.__allowDialogs ?? ''].filter(Boolean)), left());
    const verdict = guardVerdict(guarded);
    if (!verdict.answered) console.error('note: the screen guard did not answer before the teardown budget');
    if (verdict.fail) {
      console.error('FAIL screen guard: a scratch run tried to show something on the real screen or took the keyboard, or the guard never answered', JSON.stringify(guarded ?? { dialogs: [], visible: [] }));
      process.exitCode = 1;
    } else if (verdict.quitAsked > 0) console.error('note: quit confirm was auto-answered (cancel)');
    if (stopCoverage && left() > 0) { const stop = await within(stopCoverage, left()); if (stop) await within(stop().catch(() => {}), left()); stopCoverage = null; }
    if (left() > 0) { try { await within(main.eval(`(() => { const v8 = process.getBuiltinModule('v8'); v8.takeCoverage(); return true; })()`), left()); } catch { /* coverage not on */ } }
    if (left() > 0) { try { await within(main.send('Runtime.evaluate', { expression: '__idxWindows.quit()' }), Math.min(3000, left())); } catch { /* quitting */ } }
    main.close();
    const gone = () => app.exitCode !== null || app.signalCode !== null;
    try {
      if (!gone() && left() > 0) await until('app exit', () => (gone() ? true : null), left(), 100).catch(() => {});
      if (!gone()) signalChild(app, 'SIGTERM');
      if (!gone() && left() > 0) await until('app exit after term', () => (gone() ? true : null), Math.min(2000, left()), 100).catch(() => {});
      if (!gone()) signalChild(app, 'SIGKILL');
    } finally {
      // kill() throws ESRCH when the app exits in the gap after gone() was false. That used to skip
      // disarm and leave the alarm process, which then SIGKILLed the harness.
      disarm();
      try { server.close(); } catch { /* gone */ }
    }
    // IDX-567: no group reap here. The host outlives its app on purpose (the next launch adopts it: relaunch and restart checks depend on that), so killing the
    // group now broke every close-then-boot harness (stale host.json). Whatever the app left in its group is reaped at harness exit (reapAll + final check).
  };
  /** ticket 199: after the app is SIGKILLed on purpose (a crash test), free the page server and the inspector socket without close()'s graceful quit. */
  const dropAfterCrash = () => { if (stopCoverage) void Promise.resolve(stopCoverage).then((stop) => stop()).catch(() => {}); main.close(); server.close(); }; // IDX-567: the group is reaped at harness exit; a surviving host is what the relaunch adopts
  return { app, main, t0, output: () => out, close, ports, screenGuard, dropAfterCrash };
}

/**
 * IDX-774: CDP Profiler precise coverage for every renderer page. Started when IDX_COVERAGE_DIR is set.
 * Returns a function that writes one JSON file per page and stops the poller.
 */
async function trackRendererCoverage(ports, dir) {
  mkdirSync(dir, { recursive: true });
  const clients = [];
  const seen = new Set();
  const attach = async () => {
    let targets = [];
    try { targets = await json(`http://127.0.0.1:${ports.cdp}/json/list`); } catch { return; }
    for (const t of targets) {
      if (t.type !== 'page' || String(t.url ?? '').startsWith('devtools') || seen.has(t.id)) continue;
      seen.add(t.id);
      try {
        const c = await Cdp.open(t.webSocketDebuggerUrl);
        await c.send('Profiler.enable');
        await c.send('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
        clients.push({ c, id: t.id });
      } catch { /* page went away */ }
    }
  };
  await attach();
  const timer = setInterval(() => { attach().catch(() => {}); }, 200);
  return async () => {
    clearInterval(timer);
    await attach();
    for (const { c, id } of clients) {
      try {
        const result = await c.send('Profiler.takePreciseCoverage');
        writeFileSync(join(dir, `renderer-${id}-${Date.now()}.json`), JSON.stringify(result));
      } catch { /* page already closed */ }
      c.close();
    }
    clients.length = 0;
  };
}

/** The renderer page of IDX window `windowId` (its `window.idx.windowId`). */
export async function rendererFor(ports, windowId, ms = 15000) {
  return until(`renderer of ${windowId}`, async () => {
    const targets = (await json(`http://127.0.0.1:${ports.cdp}/json/list`)).filter((t) => t.type === 'page' && !t.url.startsWith('devtools'));
    for (const t of targets) {
      const c = await Cdp.open(t.webSocketDebuggerUrl);
      const id = await c.eval('window.idx?.windowId ?? null').catch(() => null);
      if (id === windowId) return c;
      c.close();
    }
    return null;
  }, ms);
}

/**
 * IDX-1334: the host's full token is no longer in host.json (an agent could read it there). A check drives the host the way the app's own
 * window does: it asks the scratch app's renderer (the endpoint desktop main hands it over IPC: `window.idx.onHost`) over the debug port. A host a check
 * started itself is given its token on stdin (`spawnHostToken`). An older lockfile that still has a token is used as is.
 */
export async function hostTokenOf(dir, lock, ms = 30_000) {
  if (typeof lock?.token === 'string' && lock.token !== '' && lock.token !== lock.bridgeToken) return lock.token; // an older host's full token
  const ports = launchedPorts.get(dir) ?? [...launchedPorts.values()].at(-1);
  if (!ports?.cdp) throw new Error('hostTokenOf: no app launched for this folder (and the lockfile has no token)');
  return until('host token from the app window', async () => {
    const targets = (await json(`http://127.0.0.1:${ports.cdp}/json/list`)).filter((t) => t.type === 'page' && !t.url.startsWith('devtools'));
    for (const t of targets) {
      const c = await Cdp.open(t.webSocketDebuggerUrl).catch(() => null);
      if (!c) continue;
      // The latest endpoint main sent this window (a window opened before the host was up has an empty boot token).
      const tok = await c.eval(`new Promise((r) => { const w = window.idx; if (!w) return r(null); let un = () => {}; const t = setTimeout(() => { un(); r(w.hostToken || null); }, 1500); un = w.onHost((h) => { clearTimeout(t); r(h?.remote ? null : h?.token || w.hostToken || null); }) || un; })`).catch(() => null);
      c.close();
      if (typeof tok === 'string' && tok !== '') return tok;
    }
    return null;
  }, ms);
}

/** IDX-1334: a token and the env/stdin that hand it to a host a check spawns itself (`node apps/host/dist/main.js`). */
export function spawnHostToken() {
  const token = randomBytes(32).toString('hex');
  return { token, env: { IDX_HOST_TOKEN_STDIN: '1' }, stdin: `${token}\n` };
}

/** Host JSON-RPC over its WebSocket (port from the scratch lockfile, token from the app: see hostTokenOf). */
export async function hostRpc(dir) {
  const liveLock = () => {
    try {
      const l = JSON.parse(readFileSync(join(dir, 'data', 'host.json'), 'utf8'));
      // IDX-569: after the app is SIGKILLed on purpose the old host.json stays on disk until the new host rewrites it; a lockfile whose host is dead is not an answer yet.
      try { process.kill(l.pid, 0); } catch (e) { if (e?.code === 'ESRCH') return null; }
      return l;
    } catch { return null; }
  };
  await until('host lockfile', liveLock);
  // IDX-1334: the lockfile and the app's token are read together and the socket must open with them. Right after a relaunch the lockfile can
  // still name a host that is being stopped (its token is not this app's), so a refused socket is retried with a fresh read, not trusted.
  const ws = await until('host socket', async () => {
    const lock = liveLock();
    if (!lock) return null;
    const token = await hostTokenOf(dir, lock, 10_000).catch(() => null);
    if (!token) return null;
    const sock = new WebSocket(`ws://127.0.0.1:${lock.port}/?token=${encodeURIComponent(token)}`);
    try { await waitForOpen(sock, 10_000, 'host socket'); return sock; } catch { try { sock.close(); } catch { /* gone */ } return null; }
  }, 60_000, 500);
  let n = 0;
  const wait = new Map();
  const listeners = new Map();
  ws.addEventListener('message', (m) => {
    const d = readRpcMessage(m.data);
    // IDX-1446: host broadcasts (no id) go to `on(event, cb)` listeners.
    if (d && !d.id && typeof d.method === 'string') { for (const cb of [...(listeners.get(d.method) ?? []), ...(listeners.get('*') ?? [])]) { try { cb(d.params); } catch { /* a listener's bug is its own */ } } return; }
    if (!d || !d.id || !wait.has(d.id)) return;
    const settle = wait.get(d.id);
    wait.delete(d.id);
    settle(d);
  });
  const call = (method, params = {}) => new Promise((r, j) => {
    const id = ++n;
    const t = setTimeout(() => { wait.delete(id); j(new Error(`host call ${method} timed out after 90 s (step "${progress.step}")`)); }, 90000);
    wait.set(id, (d) => { clearTimeout(t); touch(`host ${method}`); d.error ? j(new Error(`${method}: ${d.error.message}`)) : r(d.result); });
    ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
  });
  return {
    call,
    /** IDX-1446: listen to a host broadcast (`memory.low`, `session.event`, ...; `'*'` = every one, called with the params); returns the unsubscribe. */
    on: (method, cb) => { const set = listeners.get(method) ?? new Set(); set.add(cb); listeners.set(method, set); return () => set.delete(cb); },
    close: () => {
      settleWaits(wait, 'host closed');
      try { ws.close(); } catch { /* gone */ }
    },
  };
}

/**
 * ticket 1191: hover text is the kit tooltip, not a browser `title`. In-page source (splice it into an eval) that defines
 * `__tipOf(el)`: it hovers `el` the way React hears a pointer (pointerover/pointerout bubble; React derives enter/leave from them),
 * waits for the `[role=tooltip]` the element (or the anchor around it) is described by, reads its words, and un-hovers.
 * Resolves '' when no tooltip opens within `ms` (a line that fits owes none). Falls back to a native `title` (the few left).
 */
export const TIP_OF = `const __tipOf = (el, ms = 1500) => new Promise((done) => {
  if (!el) return done('');
  const native = el.closest('[title]')?.getAttribute('title') || '';
  const opts = { bubbles: true, composed: true, pointerType: 'mouse' };
  el.dispatchEvent(new PointerEvent('pointerover', { ...opts, relatedTarget: null }));
  el.dispatchEvent(new PointerEvent('pointerenter', { ...opts, bubbles: false }));
  const t0 = Date.now();
  const find = () => {
    for (let n = el; n && n !== document.body; n = n.parentElement) {
      const id = (n.getAttribute('aria-describedby') || '').split(' ').find((x) => document.getElementById(x)?.getAttribute('role') === 'tooltip');
      if (id) return document.getElementById(id);
    }
    return null;
  };
  const tick = () => {
    const tip = find();
    if (tip || Date.now() - t0 > ms) {
      const text = (tip?.textContent || '').trim();
      el.dispatchEvent(new PointerEvent('pointerout', { ...opts, relatedTarget: document.body }));
      el.dispatchEvent(new PointerEvent('pointerleave', { ...opts, bubbles: false }));
      return setTimeout(() => done(text || native), 30);
    }
    setTimeout(tick, 50);
  };
  tick();
});`;

/** What a window shows: pop-out (view) window? Home? the "open in its own window" stub? a composer? */
export const STATE = `(() => ({
  view: !!document.querySelector('[data-testid=view-window]'),
  viewKind: document.querySelector('[data-testid=view-window]')?.getAttribute('data-view-kind') ?? null,
  home: !!document.querySelector('[data-new-chat-page], [data-projects-page], [data-home-page]'), // ticket 456 / IDX-727: true on the New chat page, the Projects page or Home
  stub: /open in its own window/i.test(document.body.innerText),
  quickHome: !!document.querySelector('[data-new-chat-page]') || !!document.querySelector('[data-projects-page]') || !!document.querySelector('[data-home-page]'),
  composer: !!document.querySelector('[data-testid=composer-slot] textarea, [data-testid=composer-slot] [contenteditable]'),
  starting: !!document.querySelector('[aria-label^="Starting"]'),
  text: document.body.innerText.slice(0, 200).replace(/\\s+/g, ' '),
  // IDX-273: the chat pane alone. The sidebar lists every expanded project and its chats first, so a chat further down
  // (a quick chat, under Projects) is past the first 200 characters of the body even when it is the one on screen.
  main: (document.querySelector('main') ?? document.body).innerText.slice(0, 300).replace(/\\s+/g, ' '),
}))()`;

/** Clicks the first button whose label or text matches `re` (a RegExp source string). */
export const clickButton = (c, re) => c.eval(`(() => { const b = [...document.querySelectorAll('button')].find((b) => new RegExp(${JSON.stringify(re)}).test((b.getAttribute('aria-label') || b.innerText || '').trim())); if (b) b.click(); return !!b; })()`);

/**
 * IDX-790: the "No chats yet" row is only while the project has no chats. With chats, the row "+"
 * (`data-row-new-chat`) is the same New chat.
 */
export const clickProjectNewChat = (c, id) => c.eval(`(() => {
  const id = ${JSON.stringify(id)};
  const b = document.querySelector('[data-new-chat-in="' + id + '"]')
    || document.querySelector('[data-project-row="' + id + '"] [data-row-new-chat]')
    // IDX-1734: the project-in-front header has its + again, and the sidebar's top New chat starts a chat with no project, so it is never a fallback here.
    || document.querySelector('[data-this-project="' + id + '"] [data-this-project-row] [data-row-new-chat]');
  if (b) { b.click(); return true; }
  // IDX-1207: an Other projects row with chats has no + of its own (#1137): the sidebar's "New chat in <project>" action, never the + of the
  // project in front (that started the chat in the wrong project).
  const a = window.__idxTest?.actions;
  if (a?.newChatInProject) { void a.newChatInProject(id); return true; }
  return false;
})()`);

/** IDX-790: "Start in the Claude terminal instead" is a menu item under Empty chat actions, not its own button. */
export const clickClaudeTerminalStart = (c) => c.eval(`(() => {
  const item = [...document.querySelectorAll('[role=menuitem]')].find((e) => /^Start in the Claude terminal instead$/.test((e.innerText || '').trim().split('\\n')[0]));
  if (item) { item.click(); return true; }
  const b = document.querySelector('[data-testid=empty-chat-menu]') || [...document.querySelectorAll('button')].find((x) => (x.getAttribute('aria-label') || '').trim() === 'Empty chat actions');
  if (b && b.getAttribute('aria-expanded') !== 'true') b.click();
  return false;
})()`);

/**
 * IDX-158: processes a live run left behind: anything whose command line names the scratch `dir`, and node-pty
 * spawn-helpers of this checkout (a helper whose parent exits before its exec blocks forever opening the pty, ppid 1:
 * that is how helpers outlived deleted worktrees). Each one found is SIGKILLed (with its group) and returned, so a run
 * can fail on it. Never touches processes outside this checkout and scratch dir.
 */
// IDX-536: IDX_LIVE_SHARDED=1 (display shards run side by side): only this run's own scratch dir matches, never a sibling shard's terminal helpers.
/**
 * True when `command` names `dir` itself. `/tmp/idx-run` must not match `/tmp/idx-run-2`, and
 * `/tmp/…` matches `/private/tmp/…` (macOS resolves `/tmp` to `/private/tmp`).
 */
export function commandNamesDir(command, dir) {
  const text = String(command ?? '');
  const raw = String(dir ?? '');
  if (raw === '') return false;
  const forms = [raw];
  if (raw.startsWith('/private/tmp/')) forms.push(`/tmp/${raw.slice('/private/tmp/'.length)}`);
  else if (raw.startsWith('/tmp/')) forms.push(`/private/tmp/${raw.slice('/tmp/'.length)}`);
  for (const form of forms) {
    let from = 0;
    while (from <= text.length) {
      const i = text.indexOf(form, from);
      if (i < 0) break;
      const next = text[i + form.length];
      if (next === undefined || /[\s/'"`=]/.test(next)) return true;
      from = i + form.length;
    }
  }
  return false;
}

export function listLeftovers(dir) {
  return execFileSync('ps', ['-axo', 'pid=,pgid=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\n').map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter(Boolean)
    .map((m) => ({ pid: Number(m[1]), pgid: Number(m[2]), command: m[3] }))
    .filter((r) => r.pid !== process.pid && (commandNamesDir(r.command, dir) || (r.command.includes('spawn-helper') && r.command.includes(ROOT) && !process.env.IDX_LIVE_SHARDED)));
}

export function killLeftovers(dir) {
  const rows = listLeftovers(dir);
  // IDX-422: never signal the harness's own process group (a run started from a background shell shares it with the app it launched).
  const ownPgid = Number(execFileSync('ps', ['-o', 'pgid=', '-p', String(process.pid)], { encoding: 'utf8' }).trim());
  for (const r of rows) {
    try { if (r.pgid !== process.pid && r.pgid !== ownPgid && r.pgid > 1) process.kill(-r.pgid, 'SIGKILL'); } catch { /* gone */ }
    try { process.kill(r.pid, 'SIGKILL'); } catch { /* gone */ }
  }
  // Electron's crashpad-handler exits on its own a moment after its app; it is not a leak of ours (IDX-195): killed above, not reported.
  return rows.filter((r) => !/crashpad-handler/.test(r.command));
}

/**
 * IDX-415: the sidebar lists only the projects open as tabs. A check that seeded projects straight into the database and then reads
 * their sidebar rows opens them first (every listed, non-archived project, as tabs in this window). Waits for the projects to load.
 */
export async function openAllProjects(c) {
  await until('projects loaded', () => c.eval(`!!window.__idxTest && Object.keys(window.__idxTest.getState().projects).length > 0`), 30000);
  await c.eval(`(() => { const s = window.__idxTest; const st = s.getState(); const ids = Object.values(st.projects).filter((p) => !p.archived && !(p.kind === 'sandbox' && p.quick !== false)).map((p) => p.id);
    s.setState({ windowProjectIds: [...new Set([...st.windowProjectIds, ...ids])] }); })()`);
}

/**
 * IDX-417: a project made straight through the host RPC is not a tab; open it (once the window has loaded it) so the sidebar lists it.
 * Ticket 1160: the project tab strip is drawn only when two or more projects are open, so putting the id in `windowProjectIds`
 * no longer focuses it. The project in front is `activeProjectId` (the sidebar's "This project"). View is left as it is.
 */
export async function openProject(c, id) {
  await until(`project ${id} loaded`, () => c.eval(`!!window.__idxTest && !!window.__idxTest.getState().projects[${JSON.stringify(id)}]`), 30000);
  await c.eval(`(() => { const s = window.__idxTest; const st = s.getState(); s.setState({ activeProjectId: ${JSON.stringify(id)}, windowProjectIds: [...new Set([...st.windowProjectIds, ${JSON.stringify(id)}])] }); })()`);
}

/**
 * The chat list shows a cap, then a "Show all N" row (`data-show-all-chats`), which used to read "See N more".
 * Expands a collapsed project and that fold, then clicks the row's own button (the kit row's control, inside `[data-chat-row]`).
 */
export async function revealChatRow(c, id) {
  const present = () => c.eval(`!!document.querySelector('[data-chat-row="${id}"] button')`);
  // Each "Show more" press lists one more page, so keep pressing until the row is there (a folded project is opened first).
  for (let i = 0; i < 4 && !(await present()); i++) {
    await c.eval(`[...document.querySelectorAll('[data-project-open][aria-expanded=false]')].forEach((b) => b.click())`);
    await c.eval(`[...document.querySelectorAll('[data-show-all-chats]')].forEach((b) => b.click())`);
    await until('chat row', present, 1200).catch(() => undefined);
  }
  // A project lists its newest chatListPerProject chats and the rest sit behind "All chats". A chat that is not in the sidebar list is opened the way the
  // list row does it (the store's openChat), so a long run of earlier chats cannot hide the one a section just created.
  if (await present()) { await c.eval(`document.querySelector('[data-chat-row="${id}"] button').click()`); return; }
  const opened = await c.eval(`(() => { const t = window.__idxTest; const s = t?.getState().sessions?.[${JSON.stringify(id)}]; if (!s) return false; void t.actions.openChat(s.projectId, ${JSON.stringify(id)}); return true; })()`);
  if (!opened) throw new Error(`chat ${id} is not in the store`);
  await until('chat open', () => c.eval(`window.__idxTest.getState().view === 'chat' && !!document.querySelector('form[aria-label=Composer]')`), 5000).catch(() => undefined);
}

/**
 * IDX-977: wait until the target stops moving (same box for ~150 ms, at most ~2 s) before a real mouse press, so a late layout shift under load
 * cannot make the press miss it. Scrolls it into view first; resolves either way, the caller's own checks decide what a miss means.
 */
export const settleTarget = (c, sel, i = 0, { stillMs = 150, capMs = 2000 } = {}) => c.eval(`new Promise((done) => {
  const find = () => [...document.querySelectorAll(${JSON.stringify(sel)})][${i}];
  const e0 = find(); if (!e0) return done(false);
  e0.scrollIntoView({ block: 'center' });
  const box = () => { const e = find(); if (!e) return ''; const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((n) => Math.round(n)).join(','); };
  const t0 = performance.now(); let last = box(), since = t0;
  const tick = () => { const now = performance.now(), b = box(); if (b !== last) { last = b; since = now; } if (now - since >= ${stillMs} || now - t0 >= ${capMs}) return done(now - t0 < ${capMs}); setTimeout(tick, 30); };
  tick();
})`);
