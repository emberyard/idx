#!/usr/bin/env node
// Plan-limit truth live check (ticket 364): live, hidden, scratch. Run after `pnpm build`:  pnpm live:limits
// Fake `claude` (fake-claude-gaps.mjs `!rl {json}`) sends real-shaped rate_limit_info; the strip, the message-box hint, the composer chip,
// Settings ▸ Diagnostics and the account scope must agree: "limit reached" only on a standing genuine rejection.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hold, hostRpc, killLeftovers, launch, log, openProject, rendererFor, results, revealChatRow, skipIntro, sleep, until, livePorts } from './lib.mjs';

const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-limits-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-gaps.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'claude'), 0o755);
const ENV = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: join(DIR, 'fake-claude.jsonl'), FAKE_CLI_MB: '20', PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` };

// ticket 364: seed what an older IDX left in account-meta.json: last week's rejected weekly window whose reset is in the past
// (and a five-hour one that is fine). It must not show as a limit on launch.
mkdirSync(join(DIR, 'data', 'accounts'), { recursive: true });
const NOWS = Date.now();
writeFileSync(join(DIR, 'data', 'accounts', 'account-meta.json'), JSON.stringify({ personal: { usage: { accountId: 'personal', current: 'seven_day', status: 'rejected',
  windows: [{ id: 'five_hour', percent: 3, status: 'allowed', resetsAt: NOWS + 3 * 3600_000 }, { id: 'seven_day', percent: 100, status: 'rejected', resetsAt: NOWS - 2 * 86400_000 }], updatedAt: NOWS - 5 * 86400_000 } } }));

let run;
let host;
try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  let M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
  const path = join(DIR, 'projects', 'p');
  mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path });
  await openProject(M, project.id);
  const chat = (profileId = 'personal') => host.call('session.create', { projectId: project.id, kind: 'claude', profileId, permissionMode: 'ask' });
  const send = (s, text) => host.call('session.send', { id: s.id, input: { text } });
  const status = async (s) => (await host.call('session.list', { projectId: project.id })).find((x) => x.id === s.id)?.status;
  const calm = (s) => until('chat calm', async () => ['idle', 'done'].includes(await status(s)), 30000);
  const openChat = async (id) => { await revealChatRow(M, id); await sleep(900); };
  const pressKey = (key, code, vk) => M.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk }).then(() => M.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk }));
  const q = (sel) => M.eval(`document.querySelector(${JSON.stringify(sel)})?.innerText.replace(/\\s+/g, ' ') ?? null`);

  /** Each section stands alone (own chat, back at the chat list first) and a failure in one never hides the next. */
  const clog = () => readFileSync(join(DIR, 'fake-claude.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const leaveSettings = async () => {
    if (await M.eval(`!!document.querySelector('[data-chat-row]')`)) return;
    await M.eval(`[...document.querySelectorAll('button')].find((b) => /^Back to /.test((b.innerText || '').trim()))?.click()`);
    await sleep(600);
  };
  const section = async (name, fn) => {
    try { await leaveSettings(); await fn(); } catch (e) { check(`${name}: section ran to the end`, false, String(e.stack ?? e).slice(0, 500)); }
  };
  const strip = () => q('[data-testid=limit-banner]');
  // IDX-1518: the dot and its hover text sits on the Activity icon in the sidebar foot; the hover text is the icon's tooltip.
  // IDX-1348: the plan readout was the sidebar footer's usage icon (IDX-1259 #1207 took the account/bar/percent out of the footer, #1226 removed
  // the status strip: "the usage icon shows an amber dot when any account has under 30% left and its tooltip names the lowest account").
  // So: no dot = every window healthy; dot = approaching; dot with "· 0% left" = reached. The tooltip is read by keyboard focus (it opens at once).
  // A real hover (CDP mouse) opens the tooltip; a hidden window gets no focus events, so focus() alone would not.
  const chip = async () => {
    const at = await M.eval(`(() => { const b = document.querySelector('[data-testid=nav-activity]'); if (!b) return null; const d = b.querySelector('[data-limit-dot]'); const r = (d ?? b).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, dot: !!d }; })()`);
    if (!at) return null;
    await M.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
    const tip = await until('usage tooltip', () => M.eval(`[...document.querySelectorAll('[data-kit=tooltip]')].map((t) => t.innerText).join(' ').replace(/\\s+/g, ' ').trim() || null`), 3000).catch(() => '');
    await M.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
    await sleep(200);
    // "empty" = the dot with nothing left on the lowest account's headline window (reached, or reported at 100%).
    const tone = !at.dot ? 'ok' : /· 0% left/.test(tip) ? 'empty' : 'approaching';
    return { tone, dot: at.dot, text: tip, name: tip };
  };
  // IDX-1328 (#1285): the chat header pill is the one in-chat state: "limit" in the amber needs-you tone, its description names the window.
  const pill = () => M.eval(`(() => { const p = document.querySelector('[data-testid=chat-status-pill]'); return p ? { state: p.dataset.state ?? null, name: p.getAttribute('aria-description'), cls: p.className } : null; })()`);
  const placeholder = () => M.eval(`document.querySelector('form[aria-label=Composer] textarea')?.placeholder ?? ''`);
  const ev = async (s, info) => { await send(s, `!rl ${JSON.stringify(info)}`); await calm(s); await sleep(700); };
  const stripGone = async () => (await strip()) === null;
  const diag = () => host.call('account.usage', {});

  await section('364 launch', async () => {
    const a = await chat();
    await openChat(a.id);
    check('364: a stale rejected weekly window (reset two days ago, persisted by an older build) shows no strip on launch', await stripGone(), await strip());
    check('364: ...and no red chip, and the message box has no limit hint', (await chip())?.dot === false && (await pill())?.state !== 'limit' && !/Limit reached/.test(await placeholder()), await chip());
    const u = (await diag())[0];
    check('364: the host drops the ended window\'s verdict when it hands usage out', !u || !u.windows.some((w) => w.status === 'rejected'), u);
  });

  await section('364 table', async () => {
    const a = await chat();
    await openChat(a.id);
    await ev(a, { status: 'allowed_warning', rateLimitType: 'seven_day', utilization: 0.85, resetsAt: 2 * 86400 });
    const c1 = await chip();
    check('364: a warning is the calm usage dot, not a limit (no banner, no limit pill, no limit hint)', c1?.tone === 'approaching' && (await stripGone()) && (await pill())?.state !== 'limit' && !/Limit reached/.test(await placeholder()), c1);
    // IDX-1348: since #1226 the warning's words are the usage icon's tooltip: the account and what is left (85% used = 15% left).
    check('364: ...its tooltip names the account, the window and what is left ("Personal · weekly · 15% left")', /Personal · weekly · 15% left/.test(c1?.name ?? ''), c1?.name);
    await ev(a, { status: 'allowed', rateLimitType: 'seven_day', utilization: 0.996, resetsAt: 2 * 86400 });
    check('364: 99.6% (shown 100%) with status allowed is NOT reached (no banner, no limit pill)', (await stripGone()) && (await pill())?.state !== 'limit', [await pill(), await chip()]);
    await ev(a, { status: 'rejected', rateLimitType: 'seven_day_opus', resetsAt: 2 * 86400 });
    check('364: an Opus-only rejection does not block a chat on another model', (await stripGone()) && (await pill())?.state !== 'limit', await pill());
    await ev(a, { status: 'rejected', rateLimitType: 'overage', overageStatus: 'rejected', resetsAt: 2 * 86400 });
    check('364: a rejected extra-usage budget alone is not a limit', (await stripGone()) && (await pill())?.state !== 'limit', await pill());
    await ev(a, { status: 'rejected', rateLimitType: 'seven_day', isUsingOverage: true, overageStatus: 'allowed', resetsAt: 2 * 86400 });
    // IDX-1348: a covered rejection does not stop the turn (the CLI answers), so the host's covered verdict is cleared by that answer (IDX-370
    // clearAnswered). What stays is the chat's own record: the stored limit notice says extra usage is covering it (a warning is never drawn
    // inline, ticket 222), and the host's raw last event keeps isUsingOverage. No banner, no limit pill.
    const coverNote = await M.eval(`(() => { const ms = window.__idxTest.getState().messages[${JSON.stringify(a.id)}] ?? []; for (let i = ms.length - 1; i >= 0; i--) { const n = ms[i].parts.find((p) => p.type === 'notice' && p.kind === 'limit'); if (n) return { title: n.title, status: n.limitStatus }; } return null; })()`);
    const lastCov = (await diag())[0]?.last;
    check('364: a rejection that extra usage covers is not a limit (and says so)', (await stripGone()) && (await pill())?.state !== 'limit' && /extra usage is covering/.test(coverNote?.title ?? '') && coverNote?.status !== 'rejected' && lastCov?.isUsingOverage === true, { coverNote, pill: await pill(), last: lastCov });
    // a genuine rejection
    // IDX-1433 (IDX-1286, #1262): the default of `limitContinueMode` is now Automatic (config-control.ts), so the Ask-me-first behaviour below is a stored choice; set it first.
    await host.call('settings.set', { limitContinueMode: 'ask' });
    await ev(a, { status: 'rejected', rateLimitType: 'seven_day', utilization: 1, resetsAt: 2 * 86400 });
    const s1 = await until('strip', strip, 6000).catch(() => null);
    const hint = await placeholder();
    // IDX-1348: since IDX-1328 (#1285) the banner says who and when ("Claude Personal hit its limit · resets …"), the header pill is "limit"
    // (amber needs-you tone, never red) and names the window, and the footer usage icon carries the dot with "0% left".
    const p1 = await pill();
    const u1 = await chip();
    check('364: a genuine weekly rejection shows the banner, the wait hint, the limit pill naming the weekly window and the usage dot together',
      /^Claude Personal hit its limit · resets .+/.test(s1 ?? '') && /This chat waits until .+|Waits until /.test(`${s1 ?? ''}\n${hint}`) && !/You can still send/.test(`${s1 ?? ''} ${hint}`)
      && p1?.state === 'limit' && /^Weekly limit reached/.test(p1?.name ?? '') && !/danger|error/.test(p1?.cls ?? '') && u1?.tone === 'empty' && /Personal · weekly · 0% left/.test(u1?.name ?? ''), [p1?.name, u1?.name, hint, s1?.slice(0, 60)]);
    const beforePrompts = clog().length;
    // IDX-897 / IDX-1286 (#1262): what the host does at a rejection is Settings ▸ Usage limits. "Ask me first" is set above, so the host
    // schedules nothing by itself; "Automatic" with no other account waits for the reset and continues once (source 'auto').
    // IDX-1341: since IDX-1328 the banner's tick / armed line / Undo are one "At the reset" choice (`limit-when`, kit Segmented): the
    // "Continue by itself" option is picked while a continue is armed (its hint names when), pressing it again cancels, pressing it arms again.
    // IDX-1348: every step waits until the host's list AND the choice on screen agree, then holds, so a choice that shows armed while the
    // host has nothing (or the other way round) fails instead of being read mid-flight.
    const when = () => M.eval(`(() => { const w = document.querySelector('[data-testid=limit-when]'); if (!w) return null; const o = w.querySelector('[role=radio]'); return { value: w.dataset.value ?? '', checked: o?.getAttribute('aria-checked') === 'true', disabled: o?.getAttribute('aria-disabled') === 'true', hint: o?.getAttribute('aria-description') || o?.title || '' }; })()`);
    const pressContinue = () => M.eval(`document.querySelector('[data-testid=limit-when] [role=radio]')?.click()`);
    const agree = async (want) => {
      const read = async () => ({ ui: await when(), host: (await host.call('limitResume.list', {})).filter((r) => r.sessionId === a.id) });
      const ok = (r) => (want === 'armed' ? r.ui?.value === 'continue' && r.ui.checked && r.host.length === 1 && r.host[0].state === 'waiting' : r.ui?.value === '' && !r.ui?.checked && r.host.length === 0);
      const got = await until(`ui and host ${want}`, async () => { const r = await read(); return ok(r) ? r : null; }, 8000).catch(() => null);
      if (!got) return { ok: false, ...(await read()) };
      await hold(`ui and host stay ${want}`, async () => ok(await read()), 1500, 200);
      const held = await read();
      return { ok: ok(held), ...held };
    };
    const ask0 = await agree('cleared');
    check('897: with Ask me first (a stored choice) the rejection schedules nothing by itself and the choice is empty, nothing sent', ask0.ok && clog().length === beforePrompts, { ...ask0, prompts: clog().length });
    await pressContinue();
    const armed = await agree('armed');
    check('800: picking Continue by itself schedules one continue at the reset (host and choice agree) and sends nothing yet', armed.ok && /^Waiting for Claude limit · resumes /.test(armed.ui?.hint ?? '') && armed.host[0]?.at > Date.now() && armed.host[0]?.source === 'you' && clog().length === beforePrompts, { ...armed, prompts: clog().length });
    await pressContinue();
    const cancelled = await agree('cleared');
    check('800: pressing it again cancels: nothing scheduled and the choice cleared', cancelled.ok && cancelled.ui?.disabled === false, cancelled);
    await pressContinue();
    const again = await agree('armed');
    check('800: pressing it a third time arms it again', again.ok && again.host[0]?.source === 'you', again);
    await pressContinue();
    const cleared2 = await agree('cleared');
    check('800: ...and a fourth press cancels again', cleared2.ok, cleared2);
    // Automatic: the host arms the continue by itself at the next genuine rejection.
    await host.call('settings.set', { limitContinueMode: 'auto' });
    await ev(a, { status: 'rejected', rateLimitType: 'seven_day', utilization: 1, resetsAt: 2 * 86400 });
    const auto = await agree('armed');
    check('897: with Automatic, a rejection arms one continue by itself, kept by the host, nothing sent yet', auto.ok && auto.host[0]?.source === 'auto' && /^Waiting for Claude limit · resumes /.test(auto.ui?.hint ?? ''), auto);
    await pressContinue();
    const autoOff = await agree('cleared');
    check('800: Cancel clears the host\'s own continue too', autoOff.ok, autoOff);
    await host.call('settings.set', { limitContinueMode: 'ask' });
    const last = (await diag())[0]?.last;
    check('364: Diagnostics has the raw last event for the account', last?.status === 'rejected' && last?.type === 'seven_day' && last?.percent === 100 && last?.resetsAt > Date.now(), last);
    // sending stays possible and a newer allowed event clears the strip at once
    await ev(a, { status: 'allowed', rateLimitType: 'five_hour', utilization: 0.1, resetsAt: 3600 });
    check('364: a newer allowed event clears the strip, the hint and the chip colour immediately', (await stripGone()) && !/Limit reached|Waits until/.test(await placeholder()) && (await pill())?.state !== 'limit', [await strip(), await placeholder(), await pill()]);
    // IDX-632 (C2): healthy windows earn no mark; approaching and reached do. IDX-1348: the toolbar chip is gone (IDX-1183 took the meter off the
    // header); since #1226 the mark is the footer usage icon's dot, amber (`attn`) by design, never the red danger tone.
    await ev(a, { status: 'allowed', rateLimitType: 'seven_day', utilization: 0.2, resetsAt: 2 * 86400 });
    check('632: every window healthy -> no toolbar chip and no dot on the usage icon', await M.eval(`!document.querySelector('[data-testid=plan-usage]')`) && (await chip())?.dot === false, await chip());
    await ev(a, { status: 'allowed_warning', rateLimitType: 'seven_day', utilization: 0.9, resetsAt: 2 * 86400 });
    check('632: ...an approaching window brings the dot back (amber attention, never red), tooltip "weekly · 10% left"', (await chip())?.tone === 'approaching' && /· weekly · 10% left/.test((await chip())?.name ?? '') && (await M.eval(`(() => { const d = document.querySelector('[data-testid=nav-activity] [data-limit-dot]'); return !!d && /attn/.test(d.className) && !/danger|error/.test(d.className); })()`)), await chip());
    await ev(a, { status: 'allowed', rateLimitType: 'seven_day', utilization: 0.2, resetsAt: 2 * 86400 });
    await ev(a, { status: 'allowed', rateLimitType: 'five_hour', utilization: 0.1, resetsAt: 3600 });
    // Diagnostics row
    await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ',', metaKey: true, bubbles: true }))`);
    await sleep(500);
    await M.eval(`window.__idxTest.actions.openSettings('diagnostics')`);
    // IDX-1327 (#1286): Diagnostics is one closed row under About and updates; a link to it opens that row in place.
    await until('Diagnostics open in place', () => M.eval(`document.querySelector('[data-also-toggle="diagnostics"]')?.getAttribute('aria-expanded') === 'true' && !!document.querySelector('[data-settings-section="Health"]')`), 10000);
    await M.eval(`localStorage.setItem('idx.activity.tab', 'limits')`);
    await M.eval(`window.__idxTest.actions.openActivity()`);
    const d = await until('activity shows the 5-hour window (10% used)', () => M.eval(`(() => { const root = document.querySelector('[data-testid="activity-limits"], [data-testid="activity-page"]'); if (!root) return null; const t = (root.innerText ?? '') + ' ' + [...root.querySelectorAll('[data-usage-window][aria-label]')].map((e) => e.getAttribute('aria-label')).join(' '); const m = t.replace(/\\s+/g, ' ').match(/5-hour[^%]*10% used/); return m ? m[0] : null; })()`), 10000).catch(() => null);
    check('364: the Limits tab shows the last rate-limit event: the 5-hour window at 10% used (the weekly one is the headline, the 5-hour one a small bar)', /5-hour[^%]*10% used/.test(d ?? ''), d);
  });

  await section('364 account + reset', async () => {
    const b = await chat();
    const w = await host.call('account.create', { kind: 'claude-subscription', label: 'Work', config: {} });
    const c = await chat(w.id);
    await openChat(b.id);
    await ev(b, { status: 'rejected', rateLimitType: 'five_hour', resetsAt: 4 });
    // IDX-1348: since #1285 the banner names the account and the reset; the header pill names the window.
    const sb = await until('strip', strip, 6000).catch(() => null);
    const pb = await pill();
    check('364: a rejection shows on the account that reported it (banner names Personal, pill names the 5-hour window)', /^Claude Personal hit its limit · resets /.test(sb ?? '') && pb?.state === 'limit' && /^5-hour limit reached/.test(pb?.name ?? ''), [sb, pb]);
    await openChat(c.id);
    check('364: ...and not in a chat on another account', await stripGone() && (await pill())?.state !== 'limit', [await strip(), await pill()]);
    await openChat(b.id);
    const gone = await until('cleared by the reset passing', stripGone, 50000, 1000).catch(() => false);
    check('364: the strip clears itself when the reset time passes (no event needed)', !!gone, await strip());
  });


  // ticket 370: the stale verdict on LAUNCH. The seed is exactly what Rahul had on 21 Oct: a weekly `rejected` stored this week (its reset is
  // still ahead, so it "stands"), while the account has answered since in a chat. Home (no chat open) used to read only the stored verdict
  // and showed the red chip + "Weekly limit reached"; the chat view cleared it once a reply arrived. Expired on load now, everywhere.
  const SHOTS = process.env.LIMITS_SHOTS;
  const shot = async (name) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    await M.send('Emulation.setDeviceMetricsOverride', { width: 2560, height: 1440, deviceScaleFactor: 2, mobile: false });
    await sleep(500);
    const r = await M.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(r.data, 'base64'));
    await M.send('Emulation.clearDeviceMetricsOverride');
  };
  const goHome = async () => { await M.eval(`[...document.querySelectorAll('button')].find((b) => /^New chat/.test((b.getAttribute('aria-label') || b.innerText || '').trim()))?.click()`); await sleep(800); };
  const metaFile = join(DIR, 'data', 'accounts', 'account-meta.json');
  const reboot = async (seed) => {
    await goHome();
    host.close();
    await run.close();
    writeFileSync(metaFile, JSON.stringify({ personal: { usage: seed } }));
    run = await launch(DIR, PORTS, ENV);
    host = await hostRpc(DIR);
    await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
    const w = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
    M = await rendererFor(PORTS, w.id);
    await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
    await skipIntro(M);
  };
  const homeChip = async () => { await goHome(); return chip(); };
  let repliedAt;
  await section('370 setup', async () => {
    const r = await chat();
    await send(r, 'hello');
    await calm(r);
    repliedAt = Date.now();
    check('370: setup: the account answered a normal reply', ['idle', 'done'].includes(await status(r)));
  });
  const rejectedAt = (at) => ({ accountId: 'personal', current: 'seven_day', status: 'rejected',
    windows: [{ id: 'five_hour', percent: 3, status: 'allowed', resetsAt: Date.now() + 3 * 3600_000 }, { id: 'seven_day', percent: 100, status: 'rejected', statusAt: at, resetsAt: Date.now() + 4 * 86400_000 }],
    last: { status: 'rejected', type: 'seven_day', percent: 100, resetsAt: Date.now() + 4 * 86400_000, at }, updatedAt: at });
  if (repliedAt !== undefined) {
    await reboot(rejectedAt(repliedAt - 2 * 3600_000));
    await section('370 stale on launch', async () => {
      const c = await homeChip();
      await shot('after-home-stale-seed');
      check('370: Home (no chat): a rejection older than the account\'s last reply leaves no dot on the usage icon', c?.dot === false, c);
      check('370: ...and no "limit reached" text anywhere on Home', !/limit reached/i.test(await M.eval(`document.body.innerText`)), null);
      const u = (await diag())[0];
      check('370: the host hands usage out with the verdict already expired', !u || !u.windows.some((w) => w.status === 'rejected') && u.status !== 'rejected', u);
      const list = await host.call('session.list', { projectId: project.id });
      const r = list.find((x) => x.title && /hello/.test(x.title)) ?? list.at(-1);
      await openChat(r.id);
      await shot('after-chat-stale-seed');
      check('370: a chat opened after launch (resumed history): no banner, no limit pill, no dot', (await stripGone()) && (await pill())?.state !== 'limit' && (await chip())?.dot === false, [await strip(), await pill(), await chip()]);
      await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ',', metaKey: true, bubbles: true }))`);
      await sleep(500);
      await M.eval(`window.__idxTest.actions.openActivity()`);
      await until('activity limits', () => M.eval(`!!document.querySelector('[data-testid="activity-page"]')`), 10000);
      const why = await M.eval(`document.querySelector('[data-testid="activity-page"]')?.innerText ?? ''`);
      check('370: Diagnostics has the "why" line (none shown: "No limit is shown")', !/limit reached/i.test(why) && !/100%/.test(why), why.slice(0, 300));
    });
    // Control: the same verdict reported AFTER the reply is a genuine standing rejection and must still show (the fix must not hide real limits).
    await reboot(rejectedAt(Date.now()));
    await section('370 genuine on launch', async () => {
      const c = await homeChip();
      await shot('control-home-genuine');
      // IDX-1348: since #1226 Home's mark is the footer usage icon: the dot, and its tooltip names the account with nothing left.
      check('370: control: a rejection NEWER than the last reply still shows on Home (the usage dot)', c?.tone === 'empty', c);
      check('370: ...and its tooltip says the account and window have nothing left ("Personal · weekly · 0% left")', /Personal · weekly · 0% left/.test(c?.name ?? ''), c?.name);
    });
  }

  // IDX-1541: the Details status block ("Limit reached" at the top) must end with the refusal: a real reply after it, or a newer reading with
  // room, clears it; a refusal still standing keeps showing. The account's own pages and Details read the one limit rule.
  await reboot({ accountId: 'personal', status: 'allowed', windows: [], updatedAt: Date.now() });
  await section('1541 stale refusal', async () => {
    const a = await chat();
    await openChat(a.id);
    await M.eval(`__idxTest.actions.openPanel('info'); 0`);
    const word = () => M.eval(`document.querySelector('[data-info-status-word]')?.textContent ?? null`);
    await send(a, '!usage:reached');
    await calm(a);
    await sleep(700);
    const standing = await until('Limit reached shows while the refusal stands', async () => ((await word()) === 'Limit reached' ? true : null), 8000).catch(() => false);
    check('1541: a refusal that still stands (reset ahead, no reply since) says Limit reached in Details', !!standing, await word());
    await shot('1541-standing');
    await send(a, 'hello again');
    await calm(a);
    await sleep(700);
    const cleared = await until('status clears after a real reply', async () => ((await word()) !== 'Limit reached' ? true : null), 8000).catch(() => false);
    check('1541: after a real reply the status block no longer says Limit reached (the reset is still ahead)', !!cleared, await word());
    check('1541: ...and the message box and pill agree (no wait hint, no limit pill)', !/Limit reached|Waits until/.test(await placeholder()) && (await pill())?.state !== 'limit', [await placeholder(), await pill()]);
    await shot('1541-cleared');
  });

  // Ticket 1183 took the plan meter off the header (title, CLI, one status pill). The same two windows are the status strip meter and its panel.
  // The 370 sections leave a reported plan window, so the "hidden until reported" check needs an account with no window.
  await reboot({ accountId: 'personal', status: 'allowed', windows: [], updatedAt: Date.now() });
  await section('798 usage readout', async () => {
    await leaveSettings();
    const a = await chat();
    await openChat(a.id);
    // IDX-1348: IDX-1259 (#1207) took the account name/bar/percent out of the sidebar footer and #1226 removed the status strip. The footer keeps
    // one usage icon (amber dot under 30% left, tooltip = lowest account); the windows themselves are listed on Usage and activity (the icon opens it).
    check('798: no plan window reported -> the usage icon has no dot', (await chip())?.dot === false, await chip());
    await ev(a, { status: 'allowed', rateLimitType: 'seven_day', utilization: 0.42, resetsAt: 3 * 86400 });
    await ev(a, { status: 'allowed', rateLimitType: 'five_hour', utilization: 0.18, resetsAt: 2 * 3600 });
    check('798: at weekly 42% and 5-hour 18% used (58% left) the Activity icon stays calm: no dot, no limit words', (await chip())?.dot === false && !/% left|credit/i.test((await chip())?.name ?? ''), await chip());
    await M.eval(`localStorage.setItem('idx.activity.tab', 'limits')`);
    await M.eval(`document.querySelector('[data-testid=nav-activity]')?.click()`);
    const win = (id) => `document.querySelector('[data-testid=activity-limits] [data-usage-window=${id}]')`;
    const panel = await until('Activity limits', () => M.eval(`(() => { const root = document.querySelector('[data-testid=activity-limits]'); if (!root) return null; const words = (e) => (e.innerText + ' ' + (e.getAttribute('aria-label') ?? '')).replace(/\\s+/g, ' '); const w = ${win('seven_day')}, f = ${win('five_hour')}; if (!w || !f) return null; return { weekly: words(w), fiveHour: words(f), all: document.querySelector('[data-testid=activity-limits]').innerText.replace(/\\s+/g, ' ').slice(0, 400) }; })()`), 10000).catch(() => null);
    check('798: Usage and activity lists the weekly 42% used and the 5-hour 18% used, and never shows a credit', /42% used/.test(panel?.weekly ?? '') && /18% used/.test(panel?.fiveHour ?? '') && !/credit/i.test(panel?.all ?? ''), { panel });
  });

} catch (e) {
  check('script ran to the end', false, String(e.stack ?? e).slice(0, 600));
} finally {
  host?.close();
  await run?.close().catch(() => undefined);
  const stray = killLeftovers(DIR);
  check('no process left behind', stray.length === 0, stray.map((r) => r.command.slice(0, 120)));
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}
