#!/usr/bin/env node
// Plan-limit truth live check (ticket 364): live, hidden, scratch. Run after `pnpm build`:  pnpm live:limits
// Fake `claude` (fake-claude-gaps.mjs `!rl {json}`) sends real-shaped rate_limit_info; the strip, the message-box hint, the composer chip,
// Settings ▸ Diagnostics and the account scope must agree: "limit reached" only on a standing genuine rejection.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hostRpc, killLeftovers, launch, log, openProject, rendererFor, results, revealChatRow, skipIntro, sleep, until, livePorts } from './lib.mjs';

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
  // The usage strip never renders. The usage bar is the readout (usage.bar is finished and on).
  const chip = () => M.eval(`(() => {
    const c = document.querySelector('[data-testid=plan-usage]');
    if (c) return { tone: c.dataset.tone, text: c.innerText.trim(), name: c.getAttribute('aria-label') };
    const s = document.querySelector('[data-testid=sidebar-usage]');
    if (!s) return null;
    const text = (s.querySelector('[data-testid=usage-figure]')?.innerText ?? s.innerText).replace(/\\s+/g, ' ').trim();
    const name = s.querySelector('button')?.getAttribute('aria-label') ?? text;
    const tone = /Limit/.test(text) ? 'reached' : 'ok';
    return { tone, text, name };
  })()`);
  const placeholder = () => M.eval(`document.querySelector('form[aria-label=Composer] textarea')?.placeholder ?? ''`);
  const ev = async (s, info) => { await send(s, `!rl ${JSON.stringify(info)}`); await calm(s); await sleep(700); };
  const stripGone = async () => (await strip()) === null;
  const diag = () => host.call('account.usage', {});

  await section('364 launch', async () => {
    const a = await chat();
    await openChat(a.id);
    check('364: a stale rejected weekly window (reset two days ago, persisted by an older build) shows no strip on launch', await stripGone(), await strip());
    check('364: ...and no red chip, and the message box has no limit hint', (await chip())?.tone !== 'reached' && !/Limit reached/.test(await placeholder()), await chip());
    const u = (await diag())[0];
    check('364: the host drops the ended window\'s verdict when it hands usage out', !u || !u.windows.some((w) => w.status === 'rejected'), u);
  });

  await section('364 table', async () => {
    const a = await chat();
    await openChat(a.id);
    await ev(a, { status: 'allowed_warning', rateLimitType: 'seven_day', utilization: 0.85, resetsAt: 2 * 86400 });
    const c1 = await chip();
    check('364: a warning is the calm chip, not a limit', c1?.tone === 'approaching' && (await stripGone()) && !/Limit reached/.test(await placeholder()), c1);
    check('364: ...with the hint "85% of this week\'s limit · resets <time>"', /85%/.test(`${c1?.name ?? ''} ${c1?.text ?? ''}`) && /week/i.test(`${c1?.name ?? ''} ${c1?.text ?? ''}`), c1?.name);
    await ev(a, { status: 'allowed', rateLimitType: 'seven_day', utilization: 0.996, resetsAt: 2 * 86400 });
    check('364: 99.6% (shown 100%) with status allowed is NOT reached', (await stripGone()) && (await chip())?.tone !== 'reached', await chip());
    await ev(a, { status: 'rejected', rateLimitType: 'seven_day_opus', resetsAt: 2 * 86400 });
    check('364: an Opus-only rejection does not block a chat on another model', (await stripGone()) && (await chip())?.tone !== 'reached', await chip());
    await ev(a, { status: 'rejected', rateLimitType: 'overage', overageStatus: 'rejected', resetsAt: 2 * 86400 });
    check('364: a rejected extra-usage budget alone is not a limit', (await stripGone()) && (await chip())?.tone !== 'reached', await chip());
    await ev(a, { status: 'rejected', rateLimitType: 'seven_day', isUsingOverage: true, overageStatus: 'allowed', resetsAt: 2 * 86400 });
    const covered = (await diag()).some((u) => u.windows?.some((w) => w.covered === true));
    check('364: a rejection that extra usage covers is not a limit (and says so)', (await stripGone()) && (covered || /extra usage is covering/.test(`${(await chip())?.name ?? ''} ${await M.eval('document.body.innerText')}`)), await chip());
    // a genuine rejection
    await ev(a, { status: 'rejected', rateLimitType: 'seven_day', utilization: 1, resetsAt: 2 * 86400 });
    const s1 = await until('strip', strip, 6000).catch(() => null);
    const hint = await placeholder();
    check('364: a genuine weekly rejection shows the strip, the hint and the red chip together', /^Weekly limit reached · resets .+/.test(s1 ?? '') && /This chat waits until .+|Waits until /.test(`${s1 ?? ''}\n${hint}`) && !/You can still send/.test(`${s1 ?? ''} ${hint}`) && (await chip())?.tone === 'reached', [s1, hint, await chip()]);
    const beforePrompts = clog().length;
    // IDX-897: the host arms the continue by itself at a genuine rejection (Settings ▸ General, on by default).
    // IDX-1341: since IDX-1328 the banner's tick / armed line / Undo are one "At the reset" choice (`limit-when`, kit Segmented): the
    // "Continue by itself" option is picked while a continue is armed (its hint names when), pressing it again cancels, pressing it arms again.
    const when = () => M.eval(`(() => { const w = document.querySelector('[data-testid=limit-when]'); if (!w) return null; const o = w.querySelector('[role=radio]'); return { value: w.dataset.value ?? '', checked: o?.getAttribute('aria-checked') === 'true', disabled: o?.getAttribute('aria-disabled') === 'true', hint: o?.title ?? '' }; })()`);
    const pressContinue = () => M.eval(`document.querySelector('[data-testid=limit-when] [role=radio]')?.click()`);
    const autoLine = await until('auto armed', async () => { const w = await when(); return w?.value === 'continue' ? w : null; }, 8000).catch(() => null);
    const auto = await host.call('limitResume.list', {});
    check('897: the rejection arms one continue by itself, kept by the host, nothing sent yet', autoLine?.checked === true && /^Waiting for Claude limit · resumes /.test(autoLine.hint) && auto.length === 1 && auto[0].sessionId === a.id && auto[0].source === 'auto' && auto[0].state === 'waiting' && clog().length === beforePrompts, { autoLine, auto, prompts: clog().length });
    await pressContinue();
    const tick0 = await until('choice cleared', async () => { const w = await when(); return w && w.value === '' ? w : null; }, 8000).catch(() => null);
    check('800: after Cancel the choice is cleared and nothing is scheduled', tick0?.checked === false && tick0?.disabled === false && (await host.call('limitResume.list', {})).length === 0, tick0);
    await pressContinue();
    const armedLine = await until('armed', async () => { const w = await when(); return w?.value === 'continue' ? w : null; }, 8000).catch(() => null);
    const armed = await host.call('limitResume.list', {});
    check('800: picking Continue by itself schedules one continue at the reset and sends nothing yet', /^Waiting for Claude limit · resumes /.test(armedLine?.hint ?? '') && armed.length === 1 && armed[0].sessionId === a.id && armed[0].at > Date.now() && armed[0].source === 'you' && clog().length === beforePrompts, { armedLine, armed, prompts: clog().length });
    await pressContinue();
    await sleep(400);
    const after = await host.call('limitResume.list', {});
    check('800: pressing it again leaves nothing scheduled and the choice cleared', after.length === 0 && (await when())?.value === '', after);
    const last = (await diag())[0]?.last;
    check('364: Diagnostics has the raw last event for the account', last?.status === 'rejected' && last?.type === 'seven_day' && last?.percent === 100 && last?.resetsAt > Date.now(), last);
    // sending stays possible and a newer allowed event clears the strip at once
    await ev(a, { status: 'allowed', rateLimitType: 'five_hour', utilization: 0.1, resetsAt: 3600 });
    check('364: a newer allowed event clears the strip, the hint and the chip colour immediately', (await stripGone()) && !/Limit reached|Waits until/.test(await placeholder()) && (await chip())?.tone !== 'reached', [await strip(), await placeholder(), await chip()]);
    // IDX-632 (C2): healthy windows earn no chip in the toolbar; approaching and reached do.
    await ev(a, { status: 'allowed', rateLimitType: 'seven_day', utilization: 0.2, resetsAt: 2 * 86400 });
    check('632: every window healthy -> the toolbar has no plan-usage chip', await M.eval(`!document.querySelector('[data-testid=plan-usage]')`), await chip());
    await ev(a, { status: 'allowed_warning', rateLimitType: 'seven_day', utilization: 0.9, resetsAt: 2 * 86400 });
    check('632: ...an approaching window brings it back, in neutral text (never amber)', (await chip())?.tone === 'approaching' && (await M.eval(`!/warning|error/.test(document.querySelector('[data-testid=plan-usage]')?.className ?? '')`)), await chip());
    await ev(a, { status: 'allowed', rateLimitType: 'seven_day', utilization: 0.2, resetsAt: 2 * 86400 });
    await ev(a, { status: 'allowed', rateLimitType: 'five_hour', utilization: 0.1, resetsAt: 3600 });
    // Diagnostics row
    await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ',', metaKey: true, bubbles: true }))`);
    await sleep(500);
    await M.eval(`window.__idxTest.actions.openSettings('diagnostics')`);
    await until('Diagnostics page', () => M.eval(`document.querySelector('h1')?.textContent === 'Diagnostics'`), 10000);
    await M.eval(`window.__idxTest.actions.openActivity()`);
    const d = await until('activity shows the 10% window', () => M.eval(`(() => { const root = document.querySelector('[data-testid="activity-limits"], [data-testid="activity-page"]'); if (!root) return null; if (!/10%/.test(root.innerText ?? '')) { const more = [...root.querySelectorAll('button, a')].find((el) => /more window/.test(el.textContent ?? '')); if (more && more.getAttribute('aria-expanded') !== 'true') more.click(); } const t = root.innerText ?? ''; return /10%/.test(t) ? t.replace(/\\s+/g, ' ').slice(0, 400) : null; })()`), 10000).catch(() => null);
    check('364: Settings ▸ Diagnostics says the last rate-limit event in one line', /10%/.test(d ?? ''), d);
  });

  await section('364 account + reset', async () => {
    const b = await chat();
    const w = await host.call('account.create', { kind: 'claude-subscription', label: 'Work', config: {} });
    const c = await chat(w.id);
    await openChat(b.id);
    await ev(b, { status: 'rejected', rateLimitType: 'five_hour', resetsAt: 4 });
    check('364: a rejection shows on the account that reported it', /^5-hour limit reached · resets /.test((await until('strip', strip, 6000).catch(() => null)) ?? ''), await strip());
    await openChat(c.id);
    check('364: ...and not in a chat on another account', await stripGone() && !/Limit reached/.test((await chip())?.text ?? ''), [await strip(), await chip()]);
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
      check('370: Home (no chat): a rejection older than the account\'s last reply shows NO red chip', c?.tone !== 'reached', c);
      check('370: ...and no "limit reached" text anywhere on Home', !/limit reached/i.test(await M.eval(`document.body.innerText`)), null);
      const u = (await diag())[0];
      check('370: the host hands usage out with the verdict already expired', !u || !u.windows.some((w) => w.status === 'rejected') && u.status !== 'rejected', u);
      const list = await host.call('session.list', { projectId: project.id });
      const r = list.find((x) => x.title && /hello/.test(x.title)) ?? list.at(-1);
      await openChat(r.id);
      await shot('after-chat-stale-seed');
      check('370: a chat opened after launch (resumed history): no strip, no red chip', (await stripGone()) && (await chip())?.tone !== 'reached', [await strip(), await chip()]);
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
      check('370: control: a rejection NEWER than the last reply still shows on Home (red chip)', c?.tone === 'reached', c);
      // IDX-1259: the status strip meter names the account and "Limit reached" (its aria-label also carries the reset); the window is in the panel.
      check('370: ...and its name says the limit is reached', /\bLimit reached\b/.test(`${c?.name ?? ''} ${c?.text ?? ''}`) || /100%/.test(`${c?.name ?? ''} ${c?.text ?? ''}`), c?.name);
    });
  }

  // Ticket 1183 took the plan meter off the header (title, CLI, one status pill). The same two windows are the status strip meter and its panel.
  // The 370 sections leave a reported plan window, so the "hidden until reported" check needs an account with no window.
  await reboot({ accountId: 'personal', status: 'allowed', windows: [], updatedAt: Date.now() });
  await section('798 status strip usage', async () => {
    await leaveSettings();
    const a = await chat();
    await openChat(a.id);
    // IDX-1259: the status strip shows the open chat's account at its headline (weekly) window as "N% left"; the panel lists every window.
    check('798: the sidebar footer shows no figure until a plan window is reported', await M.eval(`!document.querySelector('[data-testid=usage-figure]')`));
    await ev(a, { status: 'allowed', rateLimitType: 'seven_day', utilization: 0.42, resetsAt: 3 * 86400 });
    await ev(a, { status: 'allowed', rateLimitType: 'five_hour', utilization: 0.18, resetsAt: 2 * 3600 });
    // The tighter window leads. Weekly is 42% used and the 5-hour window is 18%, so the footer says "42%".
    const bar = await until('usage meter', () => M.eval(`(() => { const t = document.querySelector('[data-testid=usage-figure]')?.innerText ?? ''; return /42%/.test(t) ? t.replace(/\\s+/g, ' ') : null; })()`), 8000).catch(() => null);
    check('798: the sidebar footer shows the tighter window (weekly 42% used) once it is reported, and not a credit', /42%/.test(bar ?? '') && !/credit/i.test(bar ?? ''), bar);
    await M.eval(`document.querySelector('[data-testid=sidebar-usage] button')?.click()`);
    const panel = await until('usage panel', () => q('[data-testid=usage-detail]'), 8000).catch(() => null);
    const weekly = await M.eval(`!!document.querySelector('[data-testid=usage-detail] [data-usage-window=seven_day]')`);
    const fiveHour = await M.eval(`!!document.querySelector('[data-testid=usage-detail] [data-usage-window=five_hour]')`);
    check('798: the panel lists the weekly 42% and the 5-hour 18%, and never shows a credit', weekly && /42%/.test(panel ?? '') && fiveHour && /18%/.test(panel ?? '') && !/credit/i.test(panel ?? ''), { panel });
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
