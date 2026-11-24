#!/usr/bin/env node
// Phone remote live check (IDX-624): run before a release that touches the phone gateway, Settings > Phone or apps/phone.
//
//   pnpm build && scripts/live/live-lock.sh phone pnpm live:phone [outDir]
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME) plus a HEADLESS Chrome (scratch profile) emulating an iPhone
// (390x844, touch, mobile Safari user agent). Nothing reaches the screen, no real CLI, no Tailscale, no network: the gateway
// listens on 127.0.0.1 only and the test-only IDX_PHONE_LOOPBACK_PAIRING hands out a loopback pairing address.
// Drives the real phone app: pairing by the QR address (code in the fragment), Home (Needs you, Projects), a project's chats,
// New chat (agent, mode incl. Bypass with its confirmation, first message), switching a chat to Bypass, an approval answered from the phone, Stop, New project from a folder and New sandbox,
// Remove on the Mac (the phone shows "not paired"), the off switch, and a layout audit at 375, 390 and 430 wide.
// S2 (alerts, unread, wake-up): the service worker registers; Turn on alerts subscribes (PushManager is stubbed in the page, so no
// real push service is ever called) and alerts go to a LOCAL FAKE push service (fake-push.mjs: checks the VAPID JWT, decrypts the
// aes128gcm body, refuses wrong shapes); test alert; approval / finished / stopped alerts carry only project, chat name and state;
// per-kind switch off; a push delivered through the real service worker shows a notification; a tap (the worker's open path,
// reached over CDP) opens that chat; New reply marks on Home and the project, cleared by reading the chat; the phone asleep
// (page frozen) while the gateway restarts reconnects on wake and shows what it missed; Remove deletes the subscription.
// IDX-674 P0 (results, quiet): a finished answer's result card (spoken-length summary, files) and its read-only changes view; the
// Done today on the Inbox; alerts held while you are at the Mac (desktop presence overridden through IDX_TEST_POWER_HOOK, so the
// real idle time of this Mac never decides a check) and sent when you step away, only if they still apply.
// Screenshots (PNG, 3x) go to outDir. Exit 0 only when every check passes.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DANGER_DIALOGS, GLOSSARY, PHONE_REMOTE } from '../../packages/protocol/src/config.ts';
import { Cdp, hold, hostRpc, killLeftovers, launch, livePorts, log, rendererFor, results, sleep, until } from './lib.mjs';
import { makeReceiver, startFakePush } from './fake-push.mjs';

const DIR = mkdtempSync(join(tmpdir(), 'idx-phone-scratch-'));
const OUT = process.argv[2] ?? join(DIR, 'shots');
mkdirSync(OUT, { recursive: true });
const PORTS = await livePorts(['cdp', 'inspector', 'phone', 'chrome']);
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
const { list, check } = results();
let run;
let chrome;
let P;
let pushSvc;
const consoleLines = [];
const receiver = makeReceiver();

const shot = async (name) => {
  const r = await P.send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(OUT, `phone-${name}.png`), Buffer.from(r.data, 'base64'));
};
const text = () => P.eval('document.body.innerText');
/** A raw request with any Host header (fetch cannot forge Host): what a DNS-rebinding page would send. */
const raw = (port, method, path, headers = {}, body) => new Promise((ok, fail) => {
  const r = request({ host: '127.0.0.1', port, method, path, headers }, (res) => { res.resume(); res.on('end', () => ok(res.statusCode)); });
  r.on('error', fail); if (body !== undefined) r.write(body); r.end();
});
const has = (sel) => P.eval(`!!document.querySelector(${JSON.stringify(sel)})`);
const tap = (sel) => P.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (e) e.click(); return !!e; })()`);
const tapText = (sel, re) => P.eval(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => new RegExp(${JSON.stringify(re)}).test((x.getAttribute('aria-label') || x.innerText || '').trim())); if (e) e.click(); return !!e; })()`);
const type = (sel, value) => P.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false;
  const proto = e.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(e, ${JSON.stringify(value)}); e.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const viewport = (width, height) => P.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 3, mobile: true });
/** IDX-172-style audit for a phone: no sideways page scroll, nothing wider than the screen, buttons at least 36 px tall. */
const audit = () => P.eval(`(() => {
  const w = window.innerWidth; const out = { pageScroll: document.scrollingElement.scrollWidth > w + 1, wide: [], small: [] };
  for (const e of document.querySelectorAll('body *')) {
    const r = e.getBoundingClientRect(); if (r.width === 0 || r.height === 0) continue;
    if (r.right > w + 1 && getComputedStyle(e).position !== 'fixed' && !e.closest('pre, .thread pre')) out.wide.push((e.className || e.tagName) + ':' + Math.round(r.right));
  }
  for (const b of document.querySelectorAll('button, a.row, a.btn')) { const r = b.getBoundingClientRect(); if (r.height > 0 && r.height < 36) out.small.push((b.innerText || b.getAttribute('aria-label') || '').trim().slice(0, 20) + ':' + Math.round(r.height)); }
  out.wide = out.wide.slice(0, 5); out.small = out.small.slice(0, 5); return out; })()`);

try {
  if (!existsSync(join(process.cwd(), 'apps/phone/dist/index.html')) && !existsSync(new URL('../../apps/phone/dist/index.html', import.meta.url))) throw new Error('build first: pnpm build (apps/phone/dist missing)');
  if (!existsSync(CHROME)) throw new Error(`needs Google Chrome at ${CHROME} (run headless; never shown)`);
  pushSvc = await startFakePush(receiver);
  run = await launch(DIR, PORTS, { IDX_PHONE_LOOPBACK_PAIRING: '1', IDX_PHONE_PUSH_TEST_ORIGIN: pushSvc.origin, IDX_TEST_POWER_HOOK: '1' });
  const host = await hostRpc(DIR);
  // IDX-674 P0: alerts stay quiet while someone is at the Mac. This scratch app would report the REAL idle time of this Mac, so the
  // presence is pinned to "away" (an hour idle) for every alert check, and set to "at the Mac" only for the quiet check below.
  await until('presence hook', () => run.main.eval('typeof globalThis.__idxPresence === "object"'), 10000);
  const presence = (o) => run.main.eval(`__idxPresence.override(${JSON.stringify(o)})`);
  const AWAY = { idleMs: 60 * 60_000, locked: false, asleep: false };
  await presence(AWAY);

  // Projects: alpha is a project; beta and gamma sit next to it (the phone may add them).
  const code = join(DIR, 'home', 'code');
  for (const d of ['alpha', 'beta', 'gamma']) mkdirSync(join(code, d), { recursive: true });
  mkdirSync(join(code, 'beta', '.git'));
  const alpha = await host.call('project.create', { path: join(code, 'alpha') });

  // 1. Off by default; on = 127.0.0.1 only.
  const off = await host.call('phone.status', {});
  check('phone access is off by default and nothing listens', off.enabled === false && off.listening === 'off', { enabled: off.enabled, listening: off.listening });
  const on = await host.call('phone.configure', { enabled: true, port: PORTS.phone });
  check('turning it on listens on this Mac only (127.0.0.1)', on.listening === 'loopback' && on.lanUrls.length === 0, { listening: on.listening });
  const lsof = execFileSync('lsof', ['-nP', `-iTCP:${PORTS.phone}`, '-sTCP:LISTEN'], { encoding: 'utf8' });
  check('the socket is bound to 127.0.0.1, not every network', /127\.0\.0\.1:\d+ \(LISTEN\)/.test(lsof) && !/\*:\d+ \(LISTEN\)/.test(lsof), lsof.split('\n').slice(1, 3));
  const base = `http://127.0.0.1:${PORTS.phone}`;
  const unauth = await fetch(`${base}/`);
  const unauthBody = await unauth.text();
  check('an unpaired request gets only the pairing page (401)', unauth.status === 401 && /Pair this phone/.test(unauthBody) && !/assets\//.test(unauthBody), unauth.status);
  check('the app files are refused before pairing', (await fetch(`${base}/assets/x.js`)).status === 401);
  // Security review (27 Oct): DNS rebinding, lockout, 404.
  const evil = `evil.example:${PORTS.phone}`;
  const probe = await host.call('phone.startPairing', { via: 'tailscale' });
  const rebind = await raw(PORTS.phone, 'POST', '/api/pair', { host: evil, origin: `http://${evil}`, 'content-type': 'application/json' }, JSON.stringify({ code: probe.code }));
  check('a DNS-rebinding page (Host evil.example) gets 421 and cannot pair', rebind === 421 && (await raw(PORTS.phone, 'GET', '/', { host: evil })) === 421, rebind);
  check('an unpaired request for any other file gets the pairing page (401)', (await fetch(`${base}/missing.png`)).status === 401);
  check('the Home Screen icon loads without pairing', (await fetch(`${base}/icon.png`)).status === 200);
  for (let i = 0; i < 6; i += 1) await fetch(`${base}/api/pair`, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ code: 'WRONG234' }) });
  check('too many wrong codes lock pairing, and Settings says so', (await host.call('phone.status', {})).pairingLocked === true);

  // 2. A headless iPhone-sized Chrome pairs through the QR address.
  chrome = spawn(CHROME, ['--headless=new', '--use-mock-keychain', '--password-store=basic', `--remote-debugging-port=${PORTS.chrome}`, `--user-data-dir=${join(DIR, 'chrome')}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', 'about:blank'], { stdio: 'ignore', detached: true });
  const target = await until('chrome page', async () => (await (await fetch(`http://127.0.0.1:${PORTS.chrome}/json/list`)).json()).find((t) => t.type === 'page'), 30000);
  P = await Cdp.open(target.webSocketDebuggerUrl);
  P.ws.addEventListener('message', (m) => {
    const d = JSON.parse(m.data);
    if (d.method === 'Runtime.exceptionThrown') consoleLines.push(`exception: ${d.params.exceptionDetails?.exception?.description ?? d.params.exceptionDetails?.text}`);
    if (d.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(d.params.type)) consoleLines.push(`${d.params.type}: ${d.params.args.map((x) => x.value ?? x.description).join(' ')}`);
    if (d.method === 'Log.entryAdded' && ['error', 'warning'].includes(d.params.entry.level)) consoleLines.push(`log ${d.params.entry.level}: ${d.params.entry.text} ${d.params.entry.url ?? ''}`);
  });
  await P.send('Page.enable');
  await P.send('Runtime.enable');
  await P.send('Log.enable');
  await viewport(390, 844);
  await P.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await P.send('Network.enable');
  await P.send('Network.setUserAgentOverride', { userAgent: IPHONE_UA, platform: 'iPhone' });
  await P.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  // S2: alerts may be shown (scratch profile), and the page's PushManager hands back a subscription to the LOCAL fake push service.
  await P.send('Browser.grantPermissions', { origin: base, permissions: ['notifications'] });
  const fakeSub = { endpoint: pushSvc.endpoint('phone-1'), keys: { p256dh: receiver.p256dh, auth: receiver.auth } };
  await P.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const SUB = ${JSON.stringify(fakeSub)}; let current = null;
    const make = () => ({ endpoint: SUB.endpoint, expirationTime: null, options: { applicationServerKey: null },
      toJSON: () => ({ endpoint: SUB.endpoint, expirationTime: null, keys: SUB.keys }), unsubscribe: async () => { current = null; return true; } });
    if (window.PushManager) {
      PushManager.prototype.subscribe = async function (o) {
        if (!o || o.userVisibleOnly !== true || !o.applicationServerKey || new Uint8Array(o.applicationServerKey).length !== 65) throw new Error('bad subscribe options');
        current = make(); return current;
      };
      PushManager.prototype.getSubscription = async function () { return current; };
    }
    if (window.Notification) Notification.requestPermission = async () => 'granted';
  })();` });

  await P.send('Page.navigate', { url: `${base}/pair` });
  await until('pair page', () => has('#code'), 15000);
  await shot('0-pair-page');
  const pairing = await host.call('phone.startPairing', { via: 'tailscale' });
  check('a new code clears the pairing lockout', (await host.call('phone.status', {})).pairingLocked === undefined);
  check('pairing hands out the loopback address and a QR', pairing.url === `${base}/pair` && pairing.qr.length > 20, pairing.url);
  await P.send('Page.navigate', { url: 'about:blank' }); // a scanned QR opens a fresh page
  await P.send('Page.navigate', { url: `${pairing.url}#${pairing.code}` });
  await until('paired and on Home', async () => (await P.eval('location.pathname')) === '/' && /Needs you/i.test(await text()), 20000);
  check('scanning the QR pairs the phone and opens Home', (await P.eval('location.pathname')) === '/' && /Needs you/i.test(await text()));
  const st = await until('device listed', async () => { const s = await host.call('phone.status', {}); return s.devices.length === 1 && s.devices[0].connected > 0 ? s : null; }, 10000).catch(() => null);
  check('the Mac lists the phone as connected', !!st, st?.devices);
  // IDX-746: a phone of this version is compatible, so Settings ▸ Phone shows no update notice for it.
  check('no update notice for a current phone', !!st && st.devices.every((d) => d.compat === undefined), st?.devices);
  // IDX-922: projects live on their own tab.
  await P.send('Page.navigate', { url: `${base}/#/projects` });
  await until('project listed', () => P.eval(`document.body.innerText.includes('alpha')`), 10000);
  await shot('1-home');
  check('paired: a missing file is 404, never the app page', (await P.eval(`fetch('/missing.png', { cache: 'no-store' }).then((r) => r.status)`)) === 404);

  // 3. A project's chats -> New chat -> an approval answered on the phone.
  await tapText('a.row', '^alpha');
  await until('project screen', () => has('[data-testid=new-chat]'), 10000);
  await tap('[data-testid=new-chat]');
  await until('new chat', () => has('[data-testid=first-message]'), 10000);
  await P.eval(`document.querySelector('details.fold')?.setAttribute('open', '')`);
  check('New chat offers the agent and the phone modes (Bypass included, Auto and Don\'t ask stay on the Mac)', await P.eval(`(() => { const t = document.body.innerText; return /Claude/.test(t) && /Ask first/.test(t) && /Accept edits/.test(t) && /Plan only/.test(t) && t.includes(${JSON.stringify(GLOSSARY.bypass)}) && !document.querySelector('[data-testid=mode-auto], [data-testid=mode-dont-ask]'); })()`));
  // IDX-679: Bypass asks first (the desktop's wording); Cancel keeps the mode.
  await tap('[data-testid=mode-bypass]');
  await until('bypass confirmation', () => has('[data-testid=bypass-confirm]'), 5000);
  check('choosing Bypass shows the confirmation in the desktop wording', (await text()).includes(DANGER_DIALOGS.bypass.title(DANGER_DIALOGS.bypass.scope.thisProject)) && (await text()).includes('nothing can be stopped before it happens'));
  await shot('2a-bypass-confirm');
  await tap('[data-testid=bypass-cancel]');
  check('Cancel leaves the mode on Ask first', await P.eval(`document.querySelector('[data-testid=mode-ask]').getAttribute('aria-pressed') === 'true'`));
  // The fake agent asks to run an ordinary test script (Low risk since #1068's classifier): the check is about answering from the phone, not about risk.
  await type('[data-testid=first-message]', '!permission pnpm test');
  await shot('2-new-chat');
  await tap('[data-testid=start-chat]');
  await until('chat with approval', () => has('[data-testid=permission]'), 20000);
  check('the chat opens with the message and the approval card', /pnpm test/.test(await text()));
  await shot('3-approval');
  const chatHash = await P.eval('location.hash');

  // Needs you on Home lists the waiting chat; its row opens it.
  await P.send('Page.navigate', { url: `${base}/#/` });
  await until('needs you row', () => has('[data-testid=needs-you] a'), 10000);
  // IDX-955: IDX-922 (#744) Needs you rows are cards (title link to the chat, the ask, Allow/Deny); there is no "Waiting for you" text any more.
  check('Needs you lists the waiting chat', await P.eval(`(() => { const c = document.querySelector('[data-testid=needs-you] [data-testid=needs-card]'); const a = c?.querySelector('a.needs-link, a.needs-title'); return !!c && a?.getAttribute('href') === ${JSON.stringify(chatHash)} && /Allow|Review|Deny/.test(c.innerText); })()`));
  await shot('4-needs-you');
  await tap('[data-testid=needs-you] a');
  await until('back in chat', () => has('[data-testid=allow]'), 10000);
  // Always allow from the phone: allowed, and the approvals log says it came from the phone.
  const permId = await P.eval(`location.hash`).then(() => host.call('session.list', {})).then(async (all) => {
    const sess = all.find((x) => x.status === 'needs_you');
    const m = sess ? await host.call('session.messages', { id: sess.id }) : null;
    return m?.pendingPermissions?.[0]?.id ?? null;
  });
  const alwaysBtn = await tapText('button', '^Always allow$');
  if (!alwaysBtn) await tap('[data-testid=allow]');
  // IDX-922: anything above low risk asks once more in a sheet that shows the whole command.
  if (await until('confirm sheet', () => has('[data-testid=allow-confirm-send]'), 3000).catch(() => false)) await tap('[data-testid=allow-confirm-send]');
  await until('approval gone, answer in', async () => !(await has('[data-testid=permission]')) && (await P.eval(`document.querySelectorAll('[data-testid=msg-agent]').length`)) > 0, 20000);
  check('Allow on the phone answers the request and the reply arrives live', !(await has('[data-testid=permission]')) && (await P.eval(`document.querySelectorAll('[data-testid=msg-agent]').length`)) > 0);
  check('chat markdown styles are on the page (code block, sticky table column)', await P.eval(`!![...document.styleSheets].some((s) => { try { return [...s.cssRules].some((r) => (r.selectorText || '').includes('.md-code') && [...s.cssRules].some((q) => (q.selectorText || '').includes('.md-sticky'))); } catch { return false; } })`));
  const logged = await until('approvals log', async () => (await host.call('approvals.log', {})).entries.find((e) => e.id === permId && e.outcome === 'you-allowed') ?? null, 10000).catch(() => null);
  check('the approvals log records the answer as from the phone', !!logged && logged.via === 'phone', logged);
  await shot('5-chat');

  // 4. Send a long turn, then Stop it from the phone.
  await type('[data-testid=composer]', '!hold keep working');
  await tap('[data-testid=send]');
  await until('stop shown', () => has('[data-testid=stop]'), 15000);
  await shot('6-working');
  await tap('[data-testid=stop]');
  const sid = decodeURIComponent(chatHash.split('/').pop());
  const stopped = await until('stopped', async () => { const all = await host.call('session.list', {}); return all.find((x) => x.id === sid)?.status !== 'working'; }, 20000).catch(() => false);
  check('Stop on the phone stops the turn', !!stopped);

  // IDX-679: switch this chat to Bypass from the phone: the confirmation, then the host runs the chat in Bypass and the badge shows.
  await tap('[data-testid=mode-button]');
  await until('mode picker', () => has('[data-testid=mode-picker]'), 5000);
  await tap('[data-testid=mode-bypass]');
  await until('bypass confirmation (chat)', () => has('[data-testid=bypass-confirm]'), 5000);
  await tap('[data-testid=bypass-ok]');
  // IDX-1113: after the phone's own confirmation the host runs the chat in Bypass, records the project and writes one line naming the phone.
  const modeNow = await until('chat in Bypass', async () => { const m = (await host.call('session.list', {})).find((x) => x.id === sid)?.permissionMode; return m === 'bypass' ? m : null; }, 8000).catch(() => null);
  check('switching to Bypass from the phone, after its confirmation, runs the chat in Bypass', modeNow === 'bypass', { modeNow });
  check('the phone confirmation is recorded for the project', Object.keys((await host.call('safety.get', {})).bypassConfirmed).length === 1);
  const lines = (await host.call('session.messages', { id: sid })).messages.flatMap((m) => m.parts.filter((p) => p.type === 'notice').map((p) => p.title ?? ''));
  check('the chat says which phone turned Run without asking on', lines.some((t) => t.startsWith('Run without asking turned on from ')), { lines });
  await shot('6a-bypass-chat');

  // S2. Alerts: the service worker, Turn on alerts, a test alert, chat alerts (names and state only), switches, a tap.
  // IDX-922: Alerts open from Settings (a tab).
  await P.send('Page.navigate', { url: `${base}/#/settings` });
  await until('alerts link', () => has('[data-testid=settings-alerts]'), 10000);
  await tap('[data-testid=settings-alerts]');
  await until('alerts screen', () => has('[data-testid=alerts-on]'), 15000);
  const swOk = await until('service worker active', () => P.eval(`navigator.serviceWorker.getRegistration('/').then((r) => !!r?.active)`), 15000).catch(() => false);
  check('S2: the service worker registers at /sw.js (scope /)', !!swOk, swOk ? undefined : await P.eval(`navigator.serviceWorker.register('/sw.js', { scope: '/' }).then(() => 'registered now', (e) => String(e)).then((r) => r + ' | secure=' + isSecureContext + ' | ' + typeof PushManager)`).catch((e) => String(e)));
  await shot('s2-1-alerts-off');
  await tap('[data-testid=alerts-on]');
  const devAlerts = await until('subscribed on the Mac', async () => { const d = (await host.call('phone.status', {})).devices[0]; return d?.alerts?.subscribed ? d.alerts : null; }, 15000).catch(() => null);
  check('S2: Turn on alerts subscribes this phone on the Mac (defaults: on, every kind)', !!devAlerts && devAlerts.enabled && Object.values(devAlerts.kinds).every(Boolean) && !devAlerts.custom, devAlerts);
  await until('test button', () => has('[data-testid=alerts-test]'), 10000);
  await shot('s2-2-alerts-on');
  await tap('[data-testid=alerts-test]');
  const testPush = await until('test alert at the fake push service', () => pushSvc.pushes.find((x) => x.payload.kind === 'test'), 15000).catch(() => null);
  check('S2: Send a test alert reaches the (fake) push service, signed (VAPID) and encrypted (aes128gcm)', !!testPush && testPush.claims.aud === pushSvc.origin && testPush.claims.sub === base && testPush.headers['content-encoding'] === 'aes128gcm', testPush?.claims);
  check('S2: the fake push service refused nothing', pushSvc.refused.length === 0, pushSvc.refused);

  // An approval in a chat the phone is not looking at: an alert with the project, the chat name and the state, never the message.
  const secret = 'ZEBRA-7734-secret';
  const sA = await host.call('session.create', { projectId: alpha.id, kind: 'claude', title: 'Deploy check' });
  await host.call('session.send', { id: sA.id, input: { text: `!permission echo ${secret}` } });
  const appr = await until('approval alert', () => pushSvc.pushes.find((x) => x.payload.kind === 'approval' && x.payload.sessionId === sA.id), 15000).catch(() => null);
  check('S2: a chat waiting for approval alerts the phone: "alpha" / "<chat> · Needs you"', !!appr && appr.payload.title === 'alpha' && /Needs you$/.test(appr.payload.body) && appr.headers.urgency === 'high', appr?.payload);
  check('S2: no alert holds message text', !JSON.stringify(pushSvc.pushes).includes(secret) && !JSON.stringify(pushSvc.pushes).includes('pnpm test'));
  // Answer it on the Mac: the turn finishes -> "Finished".
  const pendA = (await host.call('session.messages', { id: sA.id })).pendingPermissions[0];
  if (pendA) await host.call('session.answerPermission', { id: sA.id, permissionId: pendA.id, decision: 'allow' });
  const fin = await until('finished alert', () => pushSvc.pushes.find((x) => x.payload.kind === 'finished' && x.payload.sessionId === sA.id), 15000).catch(() => null);
  check('S2: a finished chat alerts the phone ("Finished")', !!fin && /Finished$/.test(fin.payload.body), fin?.payload);

  // A real push through the service worker shows a notification (what iOS requires of every push).
  await P.send('ServiceWorker.enable');
  const regs = await until('sw registration id', async () => (await (await fetch(`http://127.0.0.1:${PORTS.chrome}/json/list`)).json()).find((t) => t.type === 'service_worker' && t.url === `${base}/sw.js`), 10000).catch(() => null);
  let swCdp = null;
  if (regs) swCdp = await Cdp.open(regs.webSocketDebuggerUrl);
  if (swCdp) {
    await swCdp.send('Runtime.enable').catch(() => undefined);
    // Warm-up: the worker can show a notification at all (then it is closed, so it cannot stand in for the real one below).
    log('sw warm-up:', await swCdp.eval(`self.registration.showNotification('probe', { tag: 'probe' }).then(() => self.registration.getNotifications({ tag: 'probe' })).then((n) => { n.forEach((x) => x.close()); return 'ok'; }, (e) => String(e))`).catch((e) => String(e)));
    // The worker's own push handler, with a decrypted payload like the host's.
    await swCdp.eval(`self.dispatchEvent(Object.assign(new Event('push'), { data: { json: () => (${JSON.stringify(fin?.payload ?? { title: 'alpha', body: 'x', url: '/', tag: 't' })}) }, waitUntil: (p) => p }))`).catch((e) => consoleLines.push(`sw push: ${e.message}`));
    const shown = await until('notification shown', () => P.eval(`navigator.serviceWorker.getRegistration('/').then((r) => r.getNotifications()).then((n) => n.map((x) => x.title + ' | ' + x.body))`).then((n) => (n.length ? n : null)), 10000).catch((e) => { log('notifications:', String(e)); return null; });
    check('S2: a push makes the service worker show a notification (title = project, body = chat · state)', !!shown && shown.some((t) => t.startsWith('alpha | ')), shown);
    // A tap: the worker focuses the app and tells it which chat (headless Chrome cannot click a notification; this is the same path).
    await P.send('Page.navigate', { url: `${base}/#/` });
    await until('home again', () => has('[data-testid=tabbar]'), 10000);
    await swCdp.eval(`__idxOpen(${JSON.stringify(`/#/c/${encodeURIComponent(sA.id)}`)})`);
    const opened = await until('chat from tap', async () => (await P.eval('location.hash')) === `#/c/${encodeURIComponent(sA.id)}`, 10000).catch(() => false);
    check('S2: tapping an alert opens that chat', !!opened, await P.eval('location.hash'));
    swCdp.close();
  } else check('S2: the service worker is reachable over CDP', false);

  // Per-kind switch on the phone: "finished" off -> no finished alert; Reset puts it back.
  await P.send('Page.navigate', { url: `${base}/#/alerts` });
  await until('kind switch', () => has('[data-testid=alerts-kind-finished]'), 10000);
  await tap('[data-testid=alerts-kind-finished]');
  await until('finished off on the Mac', async () => (await host.call('phone.status', {})).devices[0]?.alerts?.kinds.finished === false, 10000);
  await until('reset shown', () => has('[data-testid=alerts-reset]'), 10000);
  check('S2: a switched-off kind shows Reset', await has('[data-testid=alerts-reset]'));
  const before2 = pushSvc.pushes.length;
  const sB = await host.call('session.create', { projectId: alpha.id, kind: 'claude', title: 'Quiet one' });
  await host.call('session.send', { id: sB.id, input: { text: 'hello' } });
  await until('B done', async () => (await host.call('session.list', {})).find((x) => x.id === sB.id)?.status === 'done', 15000);
  check('S2: with "A chat finished" off, a finished chat sends no alert', await hold('no finished alert', () => pushSvc.pushes.slice(before2).every((x) => x.payload.kind !== 'finished'), 800), pushSvc.pushes.slice(before2).map((x) => x.payload.kind));
  await tap('[data-testid=alerts-reset]');
  await until('reset on the Mac', async () => (await host.call('phone.status', {})).devices[0]?.alerts?.custom === false, 10000);

  // Stopped on the Mac -> "Stopped".
  await host.call('session.send', { id: sB.id, input: { text: '!hold long job' } });
  await until('B working', async () => (await host.call('session.list', {})).find((x) => x.id === sB.id)?.status === 'working', 15000);
  await host.call('session.interrupt', { id: sB.id });
  const stopA = await until('stopped alert', () => pushSvc.pushes.find((x) => x.payload.kind === 'stopped' && x.payload.sessionId === sB.id), 15000).catch(() => null);
  check('S2: a chat stopped on the Mac alerts the phone ("Stopped")', !!stopA && /Stopped$/.test(stopA.payload.body), stopA?.payload);

  // Unread: B finished while nobody read it -> New reply on the project row and the chat row; reading it clears it everywhere.
  await host.call('session.send', { id: sB.id, input: { text: 'one more' } });
  await until('B done again', async () => (await host.call('attention.list', {})).some((a) => a.sessionId === sB.id && a.kind === 'done'), 15000);
  await P.send('Page.navigate', { url: `${base}/#/projects` });
  const projUnread = await until('project unread', () => P.eval(`document.querySelector('[data-testid=project-unread]')?.innerText ?? null`), 10000).catch(() => null);
  check('S2: Home shows the project has a new reply', !!projUnread && /new/.test(projUnread), projUnread);
  await shot('s2-3-home-unread');
  await P.send('Page.navigate', { url: `${base}/#/p/${encodeURIComponent(alpha.id)}` });
  const chatUnread = await until('chat unread', () => has('[data-testid=chat-unread]'), 10000).catch(() => false);
  check('S2: the chat row says New reply', !!chatUnread);
  await shot('s2-4-project-unread');
  await P.send('Page.navigate', { url: `${base}/#/c/${encodeURIComponent(sB.id)}` });
  const cleared = await until('read clears', async () => !(await host.call('attention.list', {})).some((a) => a.sessionId === sB.id && a.kind === 'done'), 10000).catch(() => false);
  check('S2: opening the chat on the phone marks it read on the Mac too', !!cleared);

  // Asleep: the page is frozen while the gateway restarts (every socket dropped) and a reply lands; on wake it reconnects and shows it.
  await until('chat loaded', () => has('[data-testid=thread]'), 10000);
  await P.send('Page.setWebLifecycleState', { state: 'frozen' });
  await host.call('phone.configure', { enabled: false });
  await host.call('phone.configure', { enabled: true, port: PORTS.phone });
  const beforeReplies = ((await host.call('session.messages', { id: sB.id })).messages ?? []).filter((m) => m.role === 'assistant').length;
  await host.call('session.send', { id: sB.id, input: { text: 'while you slept' } });
  await until('the assistant reply landed while the page stayed frozen', async () => {
    const msgs = (await host.call('session.messages', { id: sB.id })).messages ?? [];
    const replies = msgs.filter((m) => m.role === 'assistant');
    return replies.length > beforeReplies ? true : null;
  }, 15000);
  await P.send('Page.setWebLifecycleState', { state: 'active' });
  await P.eval(`document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('pageshow')); true`);
  const woke = await until('reconnected with the missed reply', () => P.eval(`!document.querySelector('[data-testid=phone-offline]') && document.body.innerText.includes('while you slept')`), 20000).catch(() => false);
  check('S2: after the phone sleeps through a dropped connection, it reconnects on wake and shows what it missed', !!woke);
  await shot('s2-5-after-wake');
  const devNow = (await host.call('phone.status', {})).devices[0];
  check('S2: the reconnected phone is listed as connected again', devNow?.connected > 0, devNow?.connected);

  // IDX-674 P0: the result. Phone screens v2 is on, so the chat shows the detailed result. The spoken summary is still on that screen.
  await P.eval('location.reload()');
  await sleep(800);
  const sR = await host.call('session.create', { projectId: alpha.id, kind: 'claude', title: 'Notes edit' });
  await host.call('session.send', { id: sR.id, input: { text: 'edit notes.md' } });
  const resR = await until('result on the Mac', async () => { const r = await host.call('session.result', { id: sR.id }); return r?.files.count > 0 && r.files.diff ? r : null; }, 15000).catch(() => null);
  check('P0: a finished answer has a spoken-length summary and its files on the Mac (session.result)', !!resR && typeof resR.spokenSummary === 'string' && resR.spokenSummary.length > 0 && resR.spokenSummary.length <= 240 && resR.files.count === 1, resR);
  await P.send('Page.navigate', { url: `${base}/#/c/${encodeURIComponent(sR.id)}` });
  const card = await until('result card', () => P.eval(`(() => { const t = document.querySelector('[data-testid=turn-end-card]')?.innerText ?? ''; return t || null; })()`), 10000).catch(() => null);
  // IDX-1227 (landed) named the card's action from the shared word list ("See changes"), so read it from there.
  check('P0: the chat shows the result card for that change (the file, the counts, See changes)', typeof card === 'string' && /notes\.md/.test(card) && /\+\d/.test(card) && card.includes(PHONE_REMOTE.v2.result.actionReview), card);
  await shot('p0-1-result');
  await tap('[data-testid=see-changes]');
  const diffShown = await until('changes view', () => P.eval(`(() => { const f = document.querySelector('[data-testid=diff-file]'); if (!f) return null; f.open = true; return f.innerText; })()`), 10000).catch(() => null);
  check('P0: See changes opens the read-only changes view with the edited file and its added line', !!diffShown && /notes\.md/.test(diffShown) && /fake edit/.test(diffShown) && (await P.eval(`document.querySelector('[data-testid=diff-file] .diff-add, [data-testid=diff-file] [data-kind=add]') !== null || /\\n\\+\\n/.test(document.querySelector('[data-testid=diff-file]')?.innerText ?? '')`)), diffShown?.slice(0, 200));
  check('P0: the changes view offers no revert or undo', await P.eval(`![...document.querySelectorAll('button')].some((b) => /revert|undo/i.test(b.innerText))`));
  await shot('p0-2-changes');

  // IDX-674 P0 / IDX-922: what finished shows in the Inbox's Done today, with the answer's own summary.
  await P.send('Page.navigate', { url: `${base}/#/` });
  const caught = await until('done today with the new answer', () => P.eval(`(() => { const t = document.querySelector('[data-testid=done]')?.innerText ?? ''; return t.includes('Notes edit') ? t : null; })()`), 10000)
    .catch(() => P.eval(`document.querySelector('[data-testid=done]')?.innerText ?? null`));
  check('P0: the Inbox lists what finished today, with its summary', !!caught && caught.includes('Notes edit') && (caught.includes(resR?.spokenSummary ?? '\u0000') || caught.includes('Finished without a written answer') || caught.includes('Done. No message from the agent.')), caught?.slice(0, 200)); // IDX-955: IDX-922 (#744) a done row shows the answer's first sentence, or says it finished without a written answer
  await shot('p0-3-catch-up');

  // IDX-674 P0: quiet while you are at the Mac; the held alert goes when you step away (still waiting), and one answered meanwhile never does.
  await presence({ idleMs: 0, locked: false, asleep: false });
  const quietFrom = pushSvc.pushes.length;
  // A fresh project: alpha has Bypass confirmed and an "Always allow" for Bash from the checks above, so nothing would ask there.
  mkdirSync(join(code, 'quiet'), { recursive: true });
  const quietProject = await host.call('project.create', { path: join(code, 'quiet') });
  const sD = await host.call('session.create', { projectId: quietProject.id, kind: 'claude', title: 'Quiet while here', permissionMode: 'ask' });
  const sE = await host.call('session.create', { projectId: quietProject.id, kind: 'claude', title: 'Answered on the Mac', permissionMode: 'ask' });
  await host.call('session.send', { id: sD.id, input: { text: '!permission sudo ls' } }); // SERIOUS (sudo): the smart approvals never answer it
  await host.call('session.send', { id: sE.id, input: { text: '!permission sudo true' } });
  const bothWaiting = await until('both waiting', async () => (await host.call('attention.list', {})).filter((a) => (a.sessionId === sD.id || a.sessionId === sE.id) && a.kind === 'permission').length === 2, 15000).catch(() => false);
  if (!bothWaiting) {
    const all = await host.call('session.list', {});
    log('quiet setup:', JSON.stringify({ attention: (await host.call('attention.list', {})).filter((a) => a.sessionId === sD.id || a.sessionId === sE.id), sessions: all.filter((x) => x.id === sD.id || x.id === sE.id).map((x) => ({ status: x.status, mode: x.permissionMode })), pend: (await host.call('session.messages', { id: sD.id })).pendingPermissions, msgs: (await host.call('session.messages', { id: sD.id })).messages.map((m) => `${m.role}:${JSON.stringify(m.parts).slice(0, 160)}`), log: (await host.call('approvals.log', {})).entries.filter((e) => e.sessionId === sD.id) }));
  }
  check('P0: two chats wait for an approval while you are at the Mac', !!bothWaiting);
  check('P0: while you are at the Mac a waiting chat sends no phone alert', await hold('no phone alert at the desk', () => pushSvc.pushes.slice(quietFrom).every((x) => x.payload.sessionId !== sD.id && x.payload.sessionId !== sE.id), 1500), pushSvc.pushes.slice(quietFrom).map((x) => x.payload.kind));
  const pendQE = (await host.call('session.messages', { id: sE.id })).pendingPermissions[0];
  if (pendQE) await host.call('session.answerPermission', { id: sE.id, permissionId: pendQE.id, decision: 'allow' });
  await until('E answered', async () => !(await host.call('attention.list', {})).some((a) => a.sessionId === sE.id && a.kind === 'permission'), 10000);
  await presence(AWAY);
  const late = await until('held alert after stepping away', () => pushSvc.pushes.slice(quietFrom).find((x) => x.payload.kind === 'approval' && x.payload.sessionId === sD.id), 15000).catch(() => null);
  check('P0: stepping away sends the held alert for the chat still waiting', !!late && /Needs you$/.test(late.payload.body), late?.payload ?? {
    pushes: pushSvc.pushes.slice(quietFrom).map((x) => `${x.payload.kind}:${x.payload.sessionId === sD.id ? 'D' : x.payload.sessionId === sE.id ? 'E' : 'other'}`),
    attention: (await host.call('attention.list', {})).filter((x) => x.sessionId === sD.id).map((x) => x.kind), sample: await run.main.eval('__idxPresence.sample()'),
  });
  check('P0: the approval answered on the Mac meanwhile is never alerted', await hold('answered chat stays quiet', () => pushSvc.pushes.slice(quietFrom).every((x) => !(x.payload.sessionId === sE.id && x.payload.kind === 'approval')), 800), pushSvc.pushes.slice(quietFrom).map((x) => `${x.payload.kind}:${x.payload.sessionId === sE.id ? 'E' : 'other'}`));
  const pendQD = (await host.call('session.messages', { id: sD.id })).pendingPermissions[0];
  if (pendQD) await host.call('session.answerPermission', { id: sD.id, permissionId: pendQD.id, decision: 'deny' });

  // 5. New project from a folder next to alpha, and a new sandbox.
  await P.send('Page.navigate', { url: `${base}/#/new-project` });
  await until('folders', () => P.eval(`document.querySelectorAll('[data-testid=folders] button').length >= 2`), 15000);
  check('only the folders next to existing projects are offered (beta, gamma; not alpha)', await P.eval(`(() => { const t = document.querySelector('[data-testid=folders]').innerText; return /beta/.test(t) && /gamma/.test(t) && !/alpha/.test(t); })()`));
  await shot('7-new-project');
  await tapText('[data-testid=folders] button', '^beta');
  await until('beta project screen', () => P.eval(`location.hash.startsWith('#/p/') && document.body.innerText.includes('beta')`), 15000);
  const projects = await host.call('project.list', {});
  check('the folder became a project on the Mac', projects.some((p) => p.path === join(code, 'beta')));
  await P.send('Page.navigate', { url: `${base}/#/new-project` });
  await until('sandbox button', () => has('[data-testid=new-sandbox]'), 10000);
  const before = (await host.call('project.list', {})).length;
  await tap('[data-testid=new-sandbox]');
  await until('sandbox made', async () => (await host.call('project.list', {})).length === before + 1, 15000);
  check('New sandbox makes a project', (await host.call('project.list', {})).length === before + 1);

  // 6. Layout at three iPhone widths.
  for (const [w, h] of [[375, 667], [390, 844], [430, 932]]) {
    await viewport(w, h);
    for (const [name, hash] of [['home', '#/'], ['chat', chatHash], ['new-chat', `#/new-chat/${alpha.id}`], ['new-project', '#/new-project']]) {
      await P.send('Page.navigate', { url: `${base}/${hash}` });
      await sleep(700);
      const a = await audit();
      check(`${w}px ${name}: no sideways scroll, nothing off screen, no tiny buttons`, !a.pageScroll && a.wide.length === 0 && a.small.length === 0, a);
    }
  }
  await viewport(390, 844);
  await P.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await P.send('Page.navigate', { url: `${base}/${chatHash}` });
  await sleep(900);
  await shot('8-chat-dark');
  // IDX-801: answer tables at phone width, light and dark. The probe is the built stylesheet (a sample table, removed after).
  for (const scheme of ['dark', 'light']) {
    await P.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    await sleep(300);
    const probe = await P.eval(`(() => {
      const host = document.createElement('div');
      host.className = 'rich';
      host.style.cssText = 'width:320px;max-width:100%';
      host.innerHTML = '<div class="md-table" role="region"><table><tbody><tr><td>alpha</td><td>${'w'.repeat(80)}</td></tr><tr><td>beta</td><td>b</td></tr></tbody></table></div><div class="md-code"><pre><code>${'const '.repeat(40)}</code></pre></div>';
      document.body.appendChild(host);
      const wrap = host.querySelector('.md-table');
      const cell = host.querySelector('td');
      const odd = host.querySelector('tr:nth-child(odd) td');
      const even = host.querySelector('tr:nth-child(even) td');
      const pre = host.querySelector('pre');
      const out = {
        width: innerWidth,
        scroll: getComputedStyle(wrap).overflowX,
        sticky: getComputedStyle(cell).position,
        zebra: getComputedStyle(odd).backgroundColor !== getComputedStyle(even).backgroundColor,
        pre: getComputedStyle(pre).whiteSpace,
        fits: host.scrollWidth <= document.documentElement.clientWidth + 2,
      };
      host.remove();
      return out;
    })()`);
    // IDX-955: IDX-922 (#744/#749) removed the row stripes and made code wrap (pre-wrap), so those two expectations changed.
    check(`IDX-801 phone answer styling @ ${probe.width} ${scheme}`, probe.width === 390 && probe.scroll === 'auto' && probe.sticky === 'sticky' && probe.pre === 'pre-wrap' && probe.fits, probe);
  }
  await P.send('Page.navigate', { url: `${base}/#/` });
  await sleep(700);
  await shot('9-home-dark');
  await P.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });

  // 7. Settings > Phone on the Mac (hidden window), then Remove: the phone says it is not paired.
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  // IDX-746: phone.new-screens is finished. labs.get omits it, and that omission means On, so Home shows the v2 links.
  await P.eval(`location.hash = '#/'; location.reload()`);
  // IDX-1037: Usage left the tab bar. Home is Inbox and Projects. Usage opens from Settings.
  await until('p7 v2 home', () => has('[data-testid=tab-home]'), 20000);
  check('P7: Home shows New chat and Settings, and not a Usage tab', (await has('[data-testid=v2-new-chat]')) && !(await has('[data-testid=tab-usage]')) && (await has('[data-testid=open-settings]')));
  await P.eval(`document.querySelector('[data-testid=open-settings]')?.click()`);
  await until('settings for usage', () => has('[data-testid=settings-usage]'), 8000);
  await P.eval(`document.querySelector('[data-testid=settings-usage]')?.click()`);
  check('Usage opens from Settings', await until('usage screen', () => has('[data-testid=usage-screen]'), 8000).catch(() => false));
  await P.eval(`history.back()`);
  await P.eval(`document.querySelector('[data-testid=open-settings]')?.click()`);
  check('Settings opens from Home', await until('settings screen', () => has('[data-testid=settings-screen]'), 8000).catch(() => false));
  await P.eval(`location.hash = '#/'`);
  await shot('p7-v2-home');
  await P.send('Page.navigate', { url: `${base}/#/settings` });
  await until('phone settings', () => has('[data-testid=settings-screen]'), 15000);
  // IDX-955: IDX-922 (#744) short theme words (System, not System default)
  check('phone Settings shows this Mac, alerts and appearance', await P.eval(`(() => { const t = document.querySelector('[data-testid=settings-screen]')?.innerText ?? ''; return t.includes('This Mac') && t.includes('Alerts') && t.includes('Appearance') && t.includes('System'); })()`));
  await shot('p7-settings');

  const C = await rendererFor(PORTS, first.id);
  await C.eval(`window.__idxTest?.actions.openSettings('phone')`);
  await until('settings phone', () => C.eval(`!!document.querySelector('[data-settings-dialog] [data-testid=phone-settings]')`), 10000).catch(() => null);
  const deskShot = await C.send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(OUT, 'desktop-settings-phone.png'), Buffer.from(deskShot.data, 'base64'));
  check('Settings > Phone lists the paired phone', await C.eval(`/iPhone/.test(document.querySelector('[data-testid=phone-settings]')?.innerText ?? '')`));
  C.close();
  const dev = (await host.call('phone.status', {})).devices[0];
  await host.call('phone.revoke', { deviceId: dev.id });
  const afterRevoke = pushSvc.pushes.length;
  const alertsGone = await host.call('phone.alerts.get', { deviceId: dev.id }).then(() => false, () => true);
  check('S2: Remove deletes the phone\'s alerts and push subscription', alertsGone);
  const sC = await host.call('session.create', { projectId: alpha.id, kind: 'claude' });
  await host.call('session.send', { id: sC.id, input: { text: 'after removal' } });
  check('S2: a removed phone gets no alert', await hold('revoked phone stays quiet', () => pushSvc.pushes.length === afterRevoke, 1200), pushSvc.pushes.slice(afterRevoke).map((x) => x.payload.kind));
  // IDX-955: IDX-922 (#744) the Mac card on a tab screen says unpaired (Settings shows no banner), so look at the Inbox.
  await P.eval(`location.hash = '#/'`);
  await until('unpaired banner', () => has('[data-testid=mac-card][data-state=unpaired]'), 20000);
  check('Remove on the Mac: the phone shows it is not paired any more', await has('[data-testid=mac-card][data-state=unpaired]'));
  await shot('10-unpaired');
  check('a removed phone gets only the pairing page again', (await P.eval(`fetch('/', { cache: 'no-store' }).then((r) => r.status)`)) === 401);

  // 8. Off closes the listener.
  await host.call('phone.configure', { enabled: false });
  const closed = await fetch(`${base}/`).then(() => false, () => true);
  check('turning it off closes the listener', closed);
  host.close();
} catch (err) {
  check('script ran to the end', false, String(err.stack ?? err).slice(0, 600));
  if (P) {
    await shot('failure').catch(() => undefined);
    log('page at failure:', await P.eval('location.href + " | " + document.body.innerText.slice(0, 300).replace(/\\s+/g, " ")').catch((e) => String(e)));
  }
  if (consoleLines.length) log('browser console:', consoleLines.slice(-15).join('\n'));
} finally {
  P?.close();
  await pushSvc?.close().catch(() => undefined);
  if (chrome?.pid) { try { process.kill(-chrome.pid, 'SIGKILL'); } catch { /* gone */ } }
  await run?.close().catch(() => undefined);
  await sleep(500);
  const left = killLeftovers(DIR);
  check('nothing left running', left.length === 0, left.map((r) => r.command.slice(0, 120)));
  log(`screenshots: ${OUT}`);
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}
