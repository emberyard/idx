#!/usr/bin/env node
// Mac permissions center live check (IDX-209): run before a release that touches permissions, after `pnpm build`.
//
//   node scripts/live/permissions-test.mjs      (pnpm live:permissions)
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only). The permission backend is the recording FAKE
// (IDX_PERMISSIONS_FAKE=<file>, dev flavour only): no macOS API is called, so NO real permission prompt can appear, and
// "Open System Settings" only writes a line to <file>.calls. The check:
//   first run offers "Set up permissions" once -> the walk explains each step before anything is asked (no call yet) ->
//   Open System Settings / Grant now / Skip reach the backend exactly as pressed -> Stop is remembered, nothing returns after a
//   relaunch -> Settings > Trust shows the three groups, Grant now, Open System Settings, and the Automation guard (default off,
//   saved to the host) -> a permission revoked behind IDX's back (a "macOS update") raises the drift banner on window focus,
//   Fix reaches the backend, Dismiss quiets it.
// Exit 0 only when every check passes.
import * as nav from './nav.mjs';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hold, hostRpc, launch, log, rendererFor, results, sleep, until, livePorts } from './lib.mjs';

const DIR = mkdtempSync(join(tmpdir(), 'idx-perm-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']); // a fixed renderer port keeps localStorage across the relaunch
const FAKE = join(DIR, 'fake-perms.json');
const setStatus = (status, grantResults = {}) => writeFileSync(FAKE, JSON.stringify({ status, grantResults }));
const readStatus = () => JSON.parse(readFileSync(FAKE, 'utf8')).status;
const calls = () => { try { return readFileSync(`${FAKE}.calls`, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const { list, check } = results();
let run;
const open = async () => {
  run = await launch(DIR, PORTS, { IDX_PERMISSIONS_FAKE: FAKE, IDX_LIVE_FIRST_RUN: '1' });
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  return rendererFor(PORTS, first.id);
};
try {
  mkdirSync(DIR, { recursive: true });
  appendFileSync(`${FAKE}.calls`, '');
  setStatus({ fullDisk: 'denied', accessibility: 'granted', camera: 'granted' });
  let C = await open();
  const host0 = await hostRpc(DIR);
  host0.close();
  // First-run setup is finished (always on). labs.set cannot hide it; skip the card, then the permissions walk is the dialog.
  await until('first-run or permissions', () => C.eval(`!!document.querySelector('[data-first-run], [data-perm-intro]')`), 20000).catch(() => false);
  await C.eval(`[...document.querySelectorAll('[data-first-run] button')].find((b) => /^Skip for now$/.test((b.getAttribute('aria-label') || b.innerText || '').trim()))?.click()`);
  await sleep(400);
  // The offer waits until a first chat exists (it must not cover an empty composer). A scratch chat is enough; nothing is sent.
  const hostChat = await hostRpc(DIR);
  const chatPath = join(DIR, 'projects', 'perm');
  mkdirSync(chatPath, { recursive: true });
  const permProject = await hostChat.call('project.create', { path: chatPath });
  await hostChat.call('session.create', { projectId: permProject.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
  hostChat.close();
  // IDX-1433 (ticket 1259 r2): the offer is a card on the New chat page, so go there once the chat exists.
  await until('chat in the store', () => C.eval(`Object.keys(window.__idxTest?.getState().sessions ?? {}).length > 0`), 15000);
  await nav.newChat(C, null);
  const click = (sel, re) => C.eval(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => new RegExp(${JSON.stringify(re)}).test((e.getAttribute('aria-label') || e.innerText || '').trim())); if (e) e.click(); return !!e; })()`);
  const has = (sel) => C.eval(`!!document.querySelector(${JSON.stringify(sel)})`);
  const txt = (sel) => C.eval(`(document.querySelector(${JSON.stringify(sel)})?.innerText ?? '').replace(/\\s+/g, ' ').trim()`);

  // 1. first run
  check('first run: "Set up permissions" is offered', !!(await until('intro', () => has('[data-perm-intro]'), 15000).catch(() => false)));
  check('nothing was asked just by opening IDX', calls().length === 0, calls());
  await click('button', '^Start$');
  await until('step 1', () => has('[data-setup-step="fullDisk"]'), 6000);
  check('step 1 is Full Disk Access and says what will happen BEFORE any call', /System Settings will open/.test(await txt('[data-setup-step]')) && calls().length === 0);
  await click('button', '^Open System Settings$');
  await until('pane call', () => calls().length === 1, 5000);
  check('Open System Settings reaches the backend (mock shell open, nothing opened)', calls()[0].call === 'openPane' && calls()[0].id === 'fullDisk' && /Privacy_AllFiles/.test(calls()[0].url), calls()[0]);
  await click('button', '^Next$');
  await until('step 2', () => has('[data-setup-step="notifications"]'), 6000);
  check('step 2 Notifications explains the macOS question first', /macOS will show its own question/.test(await txt('[data-setup-step]')) && calls().length === 1);
  await click('button', '^Skip this one$');
  await until('step 3', () => has('[data-setup-step="files.desktop"]'), 6000);
  await click('button', '^Grant now$');
  await until('grant call', () => calls().length === 2, 5000);
  check('Grant now reaches the backend once', calls()[1].call === 'grant' && calls()[1].id === 'files.desktop', calls()[1]);
  check('the step shows the result', /Granted/.test(await until('result', async () => { const t = await txt('[data-setup-result]'); return t || null; }, 5000).catch(() => '')));
  await click('button', '^Stop for now$');
  check('Stop closes the walk', !(await has('[role=dialog]')));

  // 2. relaunch: it never returns
  await run.close();
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  C = await open();
  check('after a relaunch the first-run screen does not come back', await hold('first-run stays gone', async () => !(await has('[data-perm-intro]')) && !(await has('[data-setup-step]')), 2500));
  const before = calls().length;

  // 3. Settings > Trust & permissions > Mac permissions
  // IDX-1433: Mac permissions sit on the Diagnostics page (inside About and updates); open it through the store, not the retired Advanced fold.
  await nav.settings(C, 'diagnostics');
  await until('center', () => has('[data-perm-center]'), 8000);
  const groups = await C.eval(`[...document.querySelectorAll('[data-perm-group]')].map((e) => e.getAttribute('data-perm-group'))`);
  check('three groups in order: Recommended, Optional, IDX never asks for', JSON.stringify(groups) === JSON.stringify(['recommended', 'optional', 'never']), groups);
  check('the inheritance note is on the page', /every agent that power/.test(await txt('[data-perm-inheritance]')));
  const st = (id) => C.eval(`document.querySelector('[data-perm-row="${id}"]')?.getAttribute('data-status')`);
  check('statuses come from the backend (Full Disk Access Not granted, Camera Granted, Notifications Not asked yet)', (await st('fullDisk')) === 'denied' && (await st('camera')) === 'granted' && (await st('notifications')) === 'not-asked');
  check('"IDX never asks for" rows have no Grant now', !(await has('[data-perm-group="never"] [data-perm-grant]')) && (await has('[data-perm-group="never"] [data-perm-pane="screenRecording"]')));
  await click('[data-perm-grant="notifications"]', 'Grant now');
  check('Grant now on a row: the backend is called once, the row turns Granted', await until('row granted', async () => (await st('notifications')) === 'granted' && calls().length === before + 1, 6000).catch(() => false), calls().slice(before));
  await click('[data-perm-pane="fullDisk"]', 'Open System Settings');
  await until('pane', () => calls().length === before + 2, 5000);
  check('Open System Settings on a row records the fixed pane URL only', calls().at(-1).call === 'openPane' && /Privacy_AllFiles/.test(calls().at(-1).url));

  // 4. Automation guard (Trust ▸ Agents on this Mac; the Mac permissions groups stay on Diagnostics)
  await nav.settings(C, 'permissions'); // IDX-1433: through the store, the nav row is now named by TRUST_LABEL
  const guard = `document.querySelector('[data-automation-guard] input')`;
  await until('guard ready', () => C.eval(`!!${guard} && !${guard}.disabled`), 6000);
  check('Automation guard is OFF for a new install', !(await C.eval(`${guard}.checked`)));
  await click('[data-automation-guard] input', '.*');
  const host = await hostRpc(DIR);
  const saved = await until('guard saved', async () => (await host.call('settings.get', {})).agentsControlMacApps === true, 6000).catch(() => false);
  check('turning it on saves agentsControlMacApps to the host', !!saved);
  await click('[data-automation-guard] input', '.*');
  check('and off again', !!(await until('guard off', async () => (await host.call('settings.get', {})).agentsControlMacApps === false, 6000).catch(() => false)));
  host.close();

  // 5. drift: macOS revokes Full Disk Access and Accessibility behind IDX's back; the window regains focus
  setStatus({ ...readStatus(), fullDisk: 'granted', accessibility: 'granted', camera: 'granted' });
  await C.eval(`window.dispatchEvent(new Event('focus'))`);
  check('while everything granted stays granted there is no banner', await hold('no drift banner', async () => !(await has('[data-perm-drift]')), 800));
  setStatus({ ...readStatus(), fullDisk: 'denied', accessibility: 'denied', camera: 'granted' });
  await C.eval(`window.dispatchEvent(new Event('focus'))`);
  check('revoked behind IDX: a calm banner names both', !!(await until('banner', async () => { const t = await txt('[data-perm-drift]'); return /2 permissions were turned off/.test(t) && /Full Disk Access/.test(t) && /Accessibility/.test(t) ? t : null; }, 8000).catch(() => null)));
  const n = calls().length;
  await click('[data-drift-fix="fullDisk"]', 'Fix');
  await until('fix call', () => calls().length === n + 1, 5000);
  check('Fix is one click and reaches the backend (pane for Full Disk Access)', calls().at(-1).call === 'openPane' && calls().at(-1).id === 'fullDisk');
  await click('[data-perm-drift] button[aria-label="Dismiss"]', 'Dismiss');
  await C.eval(`window.dispatchEvent(new Event('focus'))`);
  check('Dismiss quiets the banner, even on the next focus', await hold('dismiss stays quiet', async () => !(await has('[data-perm-drift]')), 800));
  check('the whole run never reached a real macOS API (only the fake recorded calls)', calls().every((c) => ['grant', 'openPane'].includes(c.call)));
} catch (err) {
  check('script ran to the end', false, String(err.stack ?? err).slice(0, 500));
} finally {
  await run?.close().catch(() => undefined);
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}
