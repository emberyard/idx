#!/usr/bin/env node
// Claude-support-gaps live check (tickets 198, 234, 201, 202, 200, 243, IDX-237): live, hidden, scratch. Run after `pnpm build`:
//
//   node scripts/live/gaps-check.mjs      (pnpm live:gaps)
//
// A hidden scratch IDX Dev (scratch data dir and HOME, CDP only) with the REAL Claude driver on scripts/live/fake-claude-gaps.mjs, a
// fake `claude` that speaks the SDK's stream-json protocol and scripts the feature from the prompt. No sign-in, no model, no Keychain.
//   198: `!usage` makes the CLI report plan usage (rate_limit_event). Ticket 754: the composer has no usage chip; the sidebar strip
//        shows the fullest window and the same percent. A chat that opens already over the warning line does not repeat it above
//        the composer. A reached limit is the banner (314). Settings ▸ Accounts shows the same reading with the time. An API-key
//        account shows the one-line reason, not bars.
//   234: `!elicit` makes the CLI ask for input mid-turn (control_request `elicitation`): a card with the form appears in the thread
//        and in the Needs-you rail, nothing answers it, Submit sends the typed fields back (the fake CLI logs what it received),
//        Decline / Cancel say so; URL mode shows the full address and opens nothing until chosen (the open is recorded, never real).
//   201: Settings ▸ Connections lists the chat's MCP servers with state, error text and tools; Reconnect turns a failed one connected,
//        a server that stays down says why, Turn off / on switch it, and the chat menu opens the same list.
//   202: the effort chip shows only for the model that supports it with the levels it lists; picking one is sent to the CLI as
//        apply_flag_settings (session only), kept on the chat and remembered for the project; Fast mode and Output style are in the chat
//        menu; a new chat starts the CLI with --effort; the finished turn's footer says the effort.
//   200: a foreground shell task shows in the header tray; "Move to the background" sends the SDK's backgroundTasks request, the
//        task then reads "Shell · background" and the turn goes on; the Needs-you rail counts the tasks of a working chat.
//   243: the agent keeps a checklist with TaskCreate / TaskUpdate; the header shows "To-do 1/2" naming the item in hand, its list says each
//        status in words, and the thread reads "Add to checklist" instead of a tool id.
//   626: the usage strip (window status strip by default; top bar / off by the setting) shows each account's fullest window, percent, reset time
//        and an even-pace tick, with a popover of every window; a Claude chat shows "fast resend ~Nm" after a turn only when the CLI
//        reported the cache lifetime (cache_creation split), nothing otherwise.
//   401: Labs ▸ Next-step chips. With the switch On at chat start the CLI is asked for prompt suggestions (initialize.promptSuggestions)
//        and the finished turn's one suggestion shows as a chip above the empty box; Tab puts it in the box and sends nothing (the
//        fake CLI's log shows no new turn); with the switch Off a new chat asks for none and shows no chip.
// Exit 0 only when every check passes.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, hold, hostRpc, killLeftovers, launch, log, rendererFor, results, sleep, until, untilGone, openProject, revealChatRow, livePorts } from './lib.mjs';
import { ELICITATION, MCP, TASKS_CHIP } from '../../packages/protocol/src/config.ts';

const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-gaps-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-gaps.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'claude'), 0o755);
const ENV = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: join(DIR, 'fake-claude.jsonl'), FAKE_CLI_MB: '20', PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` };

let run;
let host;
try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);

  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
  // ticket 632: the token line under answers is off by default and this suite reads it, so it starts with that setting on (the page reloads once to read it).
  await M.eval(`(() => { const p = JSON.parse(localStorage.getItem('idx.prefs') || '{}'); p.showTurnUsage = true; localStorage.setItem('idx.prefs', JSON.stringify(p)); })()`);
  await M.send('Page.reload');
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
  // IDX-1259: the window status strip (shell/StatusStrip.tsx) shows one meter per account with plan limits ("N% left" of the headline window:
  // the weekly one, else the 5-hour one) and opens the shared usage panel. The sidebar footer preview is gone. The old thin usage bar is not mounted.
  // IDX-1518: Activity is a worded row at the top of the sidebar (an amber dot at its end only while an account has under 30% left); the footer has no
  // Activity icon. The readout itself (every window, its reset time, when it was checked) is the Limits region of the Activity page.
  const USAGE_ICON = '[aria-label=Sidebar] [data-testid=nav-activity]';
  const LIMIT_CARD = '[data-testid=limits-row]';
  const openActivityPage = async () => { await M.eval(`localStorage.setItem('idx.activity.tab', 'limits')`); await M.eval(`document.querySelector(${JSON.stringify(USAGE_ICON)})?.click()`); return until('Activity limits', () => q(LIMIT_CARD), 8000).catch(() => null); };
  // The row leads with the tightest window; the others are small bars in the same row.
  // ticket 1602: one row per account; the tightest window is its bar, the others are small bars whose words are their aria-label. The text read is the row plus those words.
  const openAllWindows = async () => M.eval(`(() => { const r = document.querySelector('${LIMIT_CARD}'); if (!r) return null; return (r.innerText + ' ' + [...r.querySelectorAll('[data-usage-window][aria-label]')].map((e) => e.getAttribute('aria-label')).join(' ')).replace(/\\s+/g, ' '); })()`);
  const q = (sel) => M.eval(`document.querySelector(${JSON.stringify(sel)})?.innerText.replace(/\\s+/g, ' ') ?? null`);

  /** Each section stands alone (own chat, back at the chat list first) and a failure in one never hides the next. */
  const clog = () => readFileSync(join(DIR, 'fake-claude.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  // Settings is a page in the content area, beside the sidebar (its way back is settings-back); Activity is a page whose way back is the sidebar's chat rows.
  const leaveSettings = async () => {
    if (await M.eval(`!!document.querySelector('[data-settings-page]')`)) {
      await M.eval(`document.querySelector('[data-testid=settings-back]')?.click()`);
      await until('settings closed', () => M.eval(`!document.querySelector('[data-settings-page]')`), 4000).catch(() => undefined);
    }
    if (await M.eval(`!!document.querySelector('[data-activity-page], [data-testid=activity-page]')`)) {
      await M.eval(`document.querySelector('[data-chat-row] button')?.click()`);
      await until('activity closed', () => M.eval(`!document.querySelector('[data-testid=activity-page]')`), 4000).catch(() => undefined);
    }
  };
  const section = async (name, fn) => {
    try { await leaveSettings(); await fn(); } catch (e) { check(`${name}: section ran to the end`, false, { error: String(e.stack ?? e).slice(0, 200), screen: await M.eval(`({ sidebar: Math.round(document.querySelector('nav[aria-label=Sidebar]')?.getBoundingClientRect().width ?? -1), rows: document.querySelectorAll('[data-chat-row]').length, dialog: !!document.querySelector('[role=dialog]'), view: document.body.innerText.slice(0, 120).replace(/\\s+/g, ' ') })`).catch(() => null) }); }
  };
  // usage.bar is finished and on. The strip never renders; the bar is the readout.
  await section('198', async () => {
  const a = await chat();
  await openChat(a.id);
  check('198: no usage chip in the composer before the CLI has reported any usage', (await q('[data-testid=plan-usage]')) === null);
  await send(a, '!usage warn');
  await calm(a);
  check('198: the composer still has no usage chip once the CLI reported (the number lives on the strip)', (await q('form[aria-label=Composer] [data-testid=plan-usage]')) === null);
  // IDX-1259: the readout is the Limits region of the Activity page (the sidebar footer keeps only the usage icon). It shows the 5-hour window at 14% left (86% used), the fullest; no strip, no composer chip.
  await openActivityPage();
  // ticket 1602: the table lists every account (higher plans first), so the first row is not necessarily this chat's. Read the Claude account's own row, with its small-bar words.
  const card754 = await M.eval(`(() => { const r = document.querySelector('${LIMIT_CARD}[data-account=personal]') ?? [...document.querySelectorAll('${LIMIT_CARD}')].find((x) => /5-hour|Weekly/i.test(x.innerText + (x.querySelector('[data-usage-window]')?.getAttribute('aria-label') ?? ''))); if (!r) return null; return (r.innerText + ' ' + [...r.querySelectorAll('[data-usage-window][aria-label]')].map((e) => e.getAttribute('aria-label')).join(' ')).replace(/\\s+/g, ' '); })()`);
  check('198: the usage readout shows the tightest window the agent reported (5-hour 14% left)', /5-hour/i.test(card754 ?? '') && /86% used/.test(card754 ?? '') && (await q('[data-testid=sidebar-usage]')) === null && (await q('[data-testid=usage-strip]')) === null, card754);
  await openChat(a.id);
  check('198: a chat that opens already over the warning line does not repeat it above the composer', (await q('[data-testid=usage-warning]')) === null);
  await send(a, '!usage:reached');
  await calm(a);
  // ticket 314: the reached-limit strip, the quiet hint in the message box, the next steps (all the user's own press), the sidebar tooltip.
  // IDX-1183 (R2-15): the visible title is still "Weekly limit reached · resets <time>". For a Claude chat the
  // "This chat waits until …" sentence moved into a screen-reader-only line (innerText skips it; textContent keeps it).
  const strip = await until('limit strip', () => M.eval(`(() => { const t = document.querySelector('[data-testid=limit-title]'); const n = document.querySelector('[data-testid=limit-next]'); if (!t) return null; return (t.innerText + ' ' + (n?.textContent ?? '')).replace(/\\s+/g, ' '); })()`), 6000).catch(() => null);
  check('314: the strip says which limit and when it resets, and that this chat waits', /hit its limit · resets /.test(strip ?? '') && /This chat waits until /.test(strip ?? ''), strip);
  check('314: calm: no error colour on the strip', await M.eval(`!/error/.test(document.querySelector('[data-testid=limit-banner]')?.className ?? 'error')`));
  check('314: the message box still takes text and shows the quiet hint', await M.eval(`(() => { const b = document.querySelector('form[aria-label=Composer] textarea'); return !!b && !b.disabled && /^Waits until /.test(b.placeholder) && !/You can still send/.test(b.placeholder); })()`));
  // IDX-1328: what happens at the reset is one choice, "When it resets:" (Continue by itself / Just tell me), nothing picked by default.
  // IDX-897 / IDX-1328 / ticket 1383 (config-limit-continue.ts `defaultMode: 'auto'`): the host arms "Continue by itself" at the limit on its own, so that option reads picked and "Just tell me" is not. (LimitReached.tsx's "nothing picked" comment predates 1383.)
  const whenProbe = await M.eval(`(() => { const o = [...document.querySelectorAll('[data-testid=limit-when] [role=radio]')]; return { labels: o.map((x) => x.innerText.trim()).join('|'), checked: o.map((x) => x.getAttribute('aria-checked')), fallback: document.querySelector('[data-testid=limit-fallback]')?.innerText ?? null, usage: !!document.querySelector('[data-testid=limit-usage]'), buttons: [...document.querySelectorAll('[data-testid=limit-banner] button')].map((b) => b.innerText.trim()) }; })()`);
  check('314: the When it resets choice and Usage settings are offered, Continue by itself armed by the host, Just tell me not; no Switch (only one sign-in exists)', whenProbe.labels === 'Continue by itself|Just tell me' && whenProbe.checked.join() === 'true,false' && /When it resets:/.test(whenProbe.fallback ?? '') && whenProbe.usage && !whenProbe.buttons.some((b) => /Switch account/.test(b)), JSON.stringify(whenProbe));
  check('314: the chat\'s Limit pill says "limit reached" on hover', await M.eval(`(() => { const p = document.querySelector('[data-testid=chat-status-pill][data-state=limit]'); return /limit reached/.test(p?.getAttribute('aria-description') || p?.getAttribute('title') || ''); })()`));
  await M.eval(`[...document.querySelectorAll('[data-testid=limit-when] [role=radio]')].find((o) => /^Just tell me$/.test(o.innerText.trim()))?.click()`);
  check('314: Just tell me is picked and says "We will notify you at <time>" on hover (a reminder only, nothing sent)', await until('tell picked', () => M.eval(`(() => { const o = [...document.querySelectorAll('[data-testid=limit-when] [role=radio]')].find((o) => /^Just tell me$/.test(o.innerText.trim())); return o?.getAttribute('aria-checked') === 'true' ? (o.getAttribute('aria-description') || o.title) : null; })()`), 4000).then((t) => /We will notify you at/.test(t ?? '')).catch(() => false));
  check('314: picking Just tell me does not arm a continue', await M.eval(`document.querySelector('[data-testid=limit-when]')?.dataset.value === 'tell'`));
  await M.eval(`[...document.querySelectorAll('[data-testid=limit-when] [role=radio]')].find((o) => /^Just tell me$/.test(o.innerText.trim()))?.click()`);
  check('314: pressing the picked option again clears the reminder', await until('tell cleared', () => M.eval(`[...document.querySelectorAll('[data-testid=limit-when] [role=radio]')].find((o) => /^Just tell me$/.test(o.innerText.trim()))?.getAttribute('aria-checked') === 'false' && document.querySelector('[data-testid=limit-when]')?.dataset.value === ''`), 3000).catch(() => false));
  const usage = await host.call('account.usage', {});
  check('198: the host persisted it per account with a time', usage.length === 1 && usage[0].accountId === 'personal' && usage[0].updatedAt > 0 && usage[0].windows.some((w) => w.id === 'seven_day' && w.percent === 40), usage);
  // Settings ▸ Accounts
  await host.call('account.create', { kind: 'claude-api-key', label: 'Work key', config: { apiKey: 'sk-fake-never-used' } });
  await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ',', metaKey: true, bubbles: true }))`);
  await until('Settings page', () => M.eval(`!!document.querySelector('[data-settings-page]')`), 6000);
  // IDX-1259: the Settings list names the page "Agents and accounts" (settings-nav-agents).
  await until('Accounts page', async () => { await M.eval(`document.querySelector('[data-testid=settings-nav-agents]')?.click()`); return M.eval(`!!document.querySelector('[data-account]')`); }, 10000);
  const row = await until('usage in the row', () => M.eval(`document.querySelector('[data-account] [data-testid=usage-asof]')?.innerText ?? null`), 8000).catch(() => null);
  check('198: Settings ▸ Accounts shows "As last reported at <time>" under the bars', !!row && /^As last reported at \d/.test(row), row);
  await until('key row', () => M.eval(`!![...document.querySelectorAll('[data-account]')].find((r) => r.innerText.includes('Work key'))`), 8000);
  const keyRow = await M.eval(`(() => {
    const r = [...document.querySelectorAll('[data-account]')].find((row) => (row.querySelector('[data-testid=account-name]')?.textContent ?? '').trim() === 'Work key');
    if (!r) return { ok: false, why: 'no row' };
    const note = r.querySelector('[data-testid=usage-style-note]')?.innerText ?? '';
    const state = r.querySelector('[data-account-state]')?.getAttribute('data-account-state') ?? '';
    const meter = !!r.querySelector('[data-testid=usage-meter]');
    const text = r.innerText.replace(/\\s+/g, ' ').slice(0, 500);
    const ok = !meter && (state === 'not-signed-in' || state === 'expired' || /Pay per token/.test(note) || /Pay per token/.test(text));
    return { ok, note, state, meter, kind: r.getAttribute('data-account-kind'), text };
  })()`);
  check('198: an API-key account shows the one-line reason, not bars', keyRow?.ok === true, keyRow);
  });

  await section('626', async () => {
  // IDX-626: the usage strip (fake meters = the rate_limit_events of `!usage`) and the prompt-cache countdown (fake `!cache:*` results).
  const a = await chat();
  await openChat(a.id);
  await send(a, '!usage warn');
  await calm(a);
  // IDX-1259: the footer is one row of icons; the account's windows are read on the Activity page (Limits).
  check('626: the usage readout is the Activity icon in the sidebar foot, not a top row (no text readout, no strip)', await M.eval(`(() => { const s = document.querySelector(${JSON.stringify(USAGE_ICON)})?.getBoundingClientRect(); const foot = document.querySelector('[aria-label=Sidebar] [data-testid=sidebar-footer]'); return !!s && s.height > 0 && s.width > 20 && !!foot && !!foot.querySelector('[data-testid=nav-activity]') && !document.querySelector('[aria-label=Sidebar] [data-kit=row] [data-testid=nav-activity]') && !document.querySelector('[data-testid=sidebar-usage], [data-testid=usage-strip]'); })()`));
  await openActivityPage();
  const panel = await openAllWindows();
  check('626: the readout shows when the windows reset', await M.eval(`!![...document.querySelectorAll('${LIMIT_CARD} [data-usage-window]')].some((li) => li.closest('[data-testid=limits-row]')?.querySelector('[data-testid=limits-resets]')?.innerText.trim() !== '')`), panel);
  const both = (panel ?? '').replace(/\s+/g, ' ');
  check('626: the readout lists the 5-hour 86% used and the weekly 40% used, each with its reset', await M.eval(`!!document.querySelector('${LIMIT_CARD} [data-usage-window=five_hour]') && !!document.querySelector('${LIMIT_CARD} [data-usage-window=seven_day]')`) && /86% used/.test(both) && /40% used/.test(both), { both });
  check('626: the readout is inside the window', await M.eval(`(() => { const p = document.querySelector('${LIMIT_CARD}'); const r = p?.getBoundingClientRect(); return !!p && !!r && r.width > 0 && r.left >= 0 && r.right <= innerWidth + 1; })()`));
  // The readout is what the agent last reported: leaving the page and coming back must keep the figures, never show 0.
  await openChat(a.id);
  await openActivityPage();
  const after = (await openAllWindows()) ?? '';
  check('747: reopening the readout with no reader keeps the last figures (86% and 40% used, never 100% used)', /86% used/.test(after) && /40% used/.test(after) && !/\b100% used/.test(after), after);
  await openChat(a.id);
  // Where the old strip lived is still a stored choice: no value draws a strip or a text readout in the sidebar, and the footer icon stays.
  const setWhere = async (where) => {
    await M.eval(`(() => { const p = JSON.parse(localStorage.getItem('idx.prefs') || '{}'); p.usageStrip = ${JSON.stringify(where)}; localStorage.setItem('idx.prefs', JSON.stringify(p)); })()`);
    await M.send('Page.reload');
    await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`), 20000);
  };
  for (const where of ['topbar', 'off', 'sidebar']) {
    await setWhere(where);
    const back = (await until('Activity icon', () => M.eval(`!!document.querySelector(${JSON.stringify(USAGE_ICON)})`), 8000).catch(() => false)) === true;
    check(`626: a stored usage place "${where}" still leaves the usage icon in the sidebar footer and draws no strip`, back && await M.eval(`!document.querySelector('[data-testid=sidebar-usage], [data-testid=usage-strip]')`));
  }
  await host.call('labs.set', { id: 'usage.bar', state: 'off' });
  check('747: with the old Labs usage bar off the sidebar keeps its Activity icon and no usage strip appears there', await until('Activity icon', () => M.eval(`!!document.querySelector(${JSON.stringify(USAGE_ICON)})`), 8000).catch(() => false) && await M.eval(`!document.querySelector('[aria-label=Sidebar] [data-testid=usage-strip]')`));
  // IDX-521: Log health and the chat timeline (Labs ▸ Health panel and chat timeline). Host RPC only: both are read-only over the log files and stored rows.
  await host.call('labs.set', { id: 'diagnostics.health', state: 'on' });
  const hs = await host.call('health.summary', { window: 'hour' });
  check('521: Log health answers with groups; each is a warning or error with a count and first/last times', Array.isArray(hs.groups) && hs.groups.every((g) => (g.level === 'warn' || g.level === 'error') && g.count > 0 && g.firstTs <= g.lastTs), JSON.stringify(hs).slice(0, 200));
  const c521 = await chat();
  await send(c521, 'timeline probe 521');
  await calm(c521);
  const tl = await host.call('session.timeline', { id: c521.id });
  check('521: the timeline starts with Started, then a turn, and carries names and times only (no message text)', tl.events[0]?.kind === 'start' && tl.events.some((e) => e.kind === 'turn') && !/probe/.test(JSON.stringify(tl)), JSON.stringify(tl).slice(0, 200));
  await host.call('labs.set', { id: 'diagnostics.health', state: 'off' });
  // Prompt-cache countdown.
  // Owner 21 Nov: the countdown lives in the context ring's popover (it no longer sits beside the attach button): open the ring to read it.
  const cacheQ = async () => { await M.eval(`(() => { if (!document.querySelector('[data-testid=context-ring-panel]')) document.querySelector('[data-testid=context-ring]')?.click(); return true; })()`); return q('[data-testid=cache-warm]'); };
  const c5 = await chat();
  await openChat(c5.id);
  check('626: no cache chip before any turn', (await cacheQ()) === null);
  await send(c5, '!cache:5m');
  await calm(c5);
  const warm5 = await until('cache chip', () => cacheQ(), 8000).catch(() => null);
  const usagePart = (await host.call('session.messages', { id: c5.id })).messages.flatMap((m) => m.parts.filter((x) => x.type === 'usage').map((x) => ({ ts: m.ts, ...x }))).pop();
  check('626: after a turn the chat says "fast resend ~Nm" (5-minute lifetime reported by the CLI)', /^fast resend ~[345]m left$/.test(warm5 ?? ''), { warm5, ttl: usagePart?.cacheTtl ?? null, w: usagePart?.cacheWriteTokens ?? null, ts: usagePart?.ts, now: Date.now() });
  check('626: the chip carries the lifetime it used', (await M.eval(`document.querySelector('[data-testid=cache-warm]')?.dataset.ttl`)) === '5m');
  const c1 = await chat();
  await openChat(c1.id);
  await send(c1, '!cache:1h');
  await calm(c1);
  const warm1 = await until('cache chip 1h', () => cacheQ(), 8000).catch(() => null);
  check('626: a 1-hour lifetime counts from an hour (about an hour)', /^fast resend ~(5[89]|60)m left$/.test(warm1 ?? ''), warm1);
  const cn = await chat();
  await openChat(cn.id);
  await send(cn, '!cache:nosplit');
  await calm(cn);
  await untilGone('cache countdown', () => cacheQ(), 4000);
  check('626: cache tokens but no lifetime reported: the countdown is left out', (await cacheQ()) === null);
  });

  await section('234', async () => {
  const b = await chat();
  await openChat(b.id);
  await send(b, '!elicit');
  const card = await until('elicitation card', () => q('[role=group][aria-label="Request for input"]'), 15000).catch(() => null);
  // IDX-1256 (#1150): the request card leads with "<server> · <kind>" and a plain title (ELICITATION.copy.cardTitle).
  check('234: a card with the server name and its message appears in the thread', !!card && /^github\b/.test(card) && card.includes(ELICITATION.copy.cardTitle) && /Which repository should the issue go in\?/.test(card), card);
  check('234: the chat needs you and nothing answered it by itself', (await status(b)) === 'needs_you' && !clog().some((e) => e.event === 'elicitation-answer'));
  check('234: the SDK handler took it (it did not decline on its own)', clog().some((e) => e.event === 'elicitation-sent'));
  check('234: still waiting after 1.5 s (no timer, no judge)', await hold('elicitation stays', async () => (await status(b)) === 'needs_you' && (await q('[role=group][aria-label="Request for input"]')) !== null, 1500));
  const rail = await host.call('session.messages', { id: b.id });
  check('234: persisted as a pending item like an approval', rail.pendingPermissions.length === 1 && rail.pendingPermissions[0].elicitation?.serverName === 'github', rail.pendingPermissions.map((p) => p.tool));
  await M.eval(`document.querySelector('[data-elicitation-field=repo] input').focus()`);
  await M.send('Input.insertText', { text: 'emberyard/idx' });
  await M.eval(`document.querySelector('[data-elicitation-field=draft] input').click()`);
  await M.eval(`[...document.querySelectorAll('[data-elicitation-field=labels] input')][0].click()`);
  await sleep(200);
  // The form's one primary button (Send) is its submit button.
  await M.eval(`document.querySelector('[role=group][aria-label="Request for input"] button[type=submit]').click()`);
  await calm(b);
  const ans = clog().find((e) => e.event === 'elicitation-answer');
  check('234: Submit sent accept with the typed fields to the CLI', ans?.response?.action === 'accept' && ans.response.content?.repo === 'emberyard/idx' && ans.response.content?.draft === true && JSON.stringify(ans.response.content?.labels) === '["bug"]', ans);
  check('234: the card is gone once answered', (await q('[role=group][aria-label="Request for input"]')) === null);

  await send(b, '!elicit');
  await until('2nd card', () => q('[role=group][aria-label="Request for input"]'), 15000);
  await M.eval(`[...document.querySelectorAll('[role=group][aria-label="Request for input"] button')].find((x) => x.textContent.trim() === ${JSON.stringify(ELICITATION.copy.decline)}).click()`);
  await calm(b);
  check('234: Decline tells the server so', clog().filter((e) => e.event === 'elicitation-answer').at(-1)?.response?.action === 'decline');
  await send(b, '!elicit');
  await until('3rd card', () => q('[role=group][aria-label="Request for input"]'), 15000);
  await M.eval(`[...document.querySelectorAll('[role=group][aria-label="Request for input"] button')].find((x) => x.textContent.trim() === ${JSON.stringify(ELICITATION.copy.later)}).click()`);
  await calm(b);
  check('234: Not now closes it without answering (action cancel)', clog().filter((e) => e.event === 'elicitation-answer').at(-1)?.response?.action === 'cancel');

  await send(b, '!elicit:url');
  const urlCard = await until('url card', () => q('[role=group][aria-label="Request to open a page"]'), 15000).catch(() => null);
  check('234: URL mode shows the full address and the site, as text', !!urlCard && /https:\/\/www\.figma\.com\/oauth\?state=abc/.test(urlCard) && /Site: www\.figma\.com/.test(urlCard), urlCard);
  check('234: nothing opened before the user chose', (await run.main.eval('globalThis.__idxOpenedExternal.length')) === 0);
  await M.eval(`[...document.querySelectorAll('[role=group][aria-label="Request to open a page"] button')].find((x) => /Open in my browser/.test(x.innerText)).click()`);
  await calm(b);
  check('234: Open opened the address outside IDX (recorded, not a real browser) and accepted', JSON.stringify(await run.main.eval('globalThis.__idxOpenedExternal')) === '["https://www.figma.com/oauth?state=abc"]' && clog().filter((e) => e.event === 'elicitation-answer').at(-1)?.response?.action === 'accept');
  // in a column + the rail
  await send(b, '!elicit');
  await until('4th card', () => q('[role=group][aria-label="Request for input"]'), 15000);
  await M.eval(`[...document.querySelectorAll('[role=group][aria-label="Request for input"] button')].find((x) => x.textContent.trim() === ${JSON.stringify(ELICITATION.copy.later)}).click()`);
  await calm(b);
  });

  await section('201', async () => {
  const b = await chat();
  await openChat(b.id);
  await send(b, 'hello');
  await calm(b);
  await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ',', metaKey: true, bubbles: true }))`);
  await sleep(500);
  const mcpRow = (name) => `[...document.querySelectorAll('[data-mcp-server]')].find((r) => r.dataset.mcpServer === ${JSON.stringify(name)})`;
  const mcpClick = (name, re) => M.eval(`(() => { const r = ${mcpRow(name)}; const b = r && [...r.querySelectorAll('button')].find((x) => new RegExp(${JSON.stringify(re)}).test(x.getAttribute('aria-label') || x.innerText)); if (b) b.click(); return !!b; })()`);
  const mcpState = (name) => M.eval(`${mcpRow(name)}?.dataset.status ?? null`);
  await until('Connections page', async () => {
    // IDX-1259: the servers are the "Toolbox" page of the Settings dialog (settings-nav-toolbox); there is no Connections tab.
    await M.eval(`document.querySelector('[data-testid=settings-nav-toolbox]')?.click()`);
    return M.eval(`!!document.querySelector('[data-mcp-server]')`);
  }, 10000).catch(() => null);
  check('201: Connections lists the servers with their state', (await mcpState('github')) === 'connected' && (await mcpState('figma')) === 'failed' && (await mcpState('linear')) === 'needs-auth');
  check('201: a failed server shows the CLI\'s error text and what it means', await M.eval(`/spawn figma ENOENT/.test(${mcpRow('figma')}?.innerText) && /could not start/.test(${mcpRow('figma')}?.innerText)`));
  check('201: a connected server shows its tools', await M.eval(`/create_issue, list_prs/.test(${mcpRow('github')}?.innerText)`));
  const mcpReconnect = async (name) => {
    await M.eval(`(() => { const r = ${mcpRow(name)}; const b = r && [...r.querySelectorAll('button')].find((x) => /: more$/.test(x.getAttribute('aria-label') || '')); b?.click(); return !!b; })()`);
    await until(`${name} menu`, () => M.eval(`[...document.querySelectorAll('[role=menuitem], [role=listbox] [role=option]')].some((e) => /^Reconnect/.test(e.innerText.trim()))`), 4000);
    await M.eval(`[...document.querySelectorAll('[role=menuitem], [role=listbox] [role=option]')].find((e) => /^Reconnect/.test(e.innerText.trim()))?.click()`);
  };
  await mcpReconnect('figma');
  check('201: Reconnect turns the failed server connected (the CLI got mcp_reconnect)', await until('figma connected', async () => (await mcpState('figma')) === 'connected', 8000).catch(() => false) && clog().some((e) => e.event === 'mcp_reconnect' && e.name === 'figma'));
  await mcpReconnect('broken');
  const brokenToast = await until('failure toast', () => M.eval(`/broken didn.t reconnect/.test(document.body.innerText) && /still down/.test(document.body.innerText)`), 8000).catch(() => false);
  check('201: a server that stays down says so, with the CLI reason, and stays listed as failed', !!brokenToast && (await mcpState('broken')) === 'failed');
  await M.eval(`document.querySelector('[data-mcp-server=github] [role=switch]')?.click()`);
  check('201: Turn off switches it off (the switch now says Turn on)', await until('disabled', async () => (await mcpState('github')) === 'disabled' && /Turn on github/.test(await M.eval(`document.querySelector('[data-mcp-server=github] [role=switch]')?.getAttribute('aria-label') ?? ''`)), 8000).catch(() => false) && clog().some((e) => e.event === 'mcp_toggle' && e.name === 'github' && e.enabled === false));
  await M.eval(`document.querySelector('[data-mcp-server=github] [role=switch]')?.click()`);
  check('201: Turn on connects it again', await until('enabled', async () => (await mcpState('github')) === 'connected', 8000).catch(() => false));
  await leaveSettings();
  await openChat(b.id);
  // ticket 632: one way into the chat menu (⋯); Tool servers sits under More ▸ and shows only while the chat runs.
  await M.eval(`document.querySelector('button[aria-label="More chat actions"]')?.click()`);
  await until('chat menu', () => M.eval(`!!document.querySelector('[role=menuitem]')`), 4000);
  await M.eval(`[...document.querySelectorAll('[role=menu] [role=menuitem], [role=listbox] [role=option]')].find((x) => x.innerText.trim().startsWith('All actions'))?.click()`);
  // IDX-1225 (#1081) renamed the row; read it from the word list (MCP.copy.menuEntry).
  const mcpEntry = JSON.stringify(MCP.copy.menuEntry);
  check(`201: the chat menu ▸ More has "${MCP.copy.menuEntry}"`, await until('MCP menu entry', () => M.eval(`[...document.querySelectorAll('[role=menuitem], [role=listbox] [role=option]')].some((e) => e.innerText.includes(${mcpEntry}))`), 6000).catch(() => false));
  await M.eval(`[...document.querySelectorAll('[role=menuitem], [role=listbox] [role=option]')].find((e) => e.innerText.includes(${mcpEntry}))?.click()`);
  check('201: it opens a dialog with the same list', await until('dialog list', () => M.eval(`!!document.querySelector('[role=dialog] [data-mcp-server=github]')`), 6000).catch(() => false));
  });

  await section('202', async () => {
  await sleep(800);
  const c = await chat();
  await openChat(c.id);
  // IDX-1266: effort lives in the one model picker (the options column follows the model); the chip names the level once one is set.
  await M.eval(`document.querySelector('[data-picker=model]').click()`);
  const effortChip = await until('effort options', () => M.eval(`document.querySelectorAll('[data-model-tray] [data-effort-panel] [role=radio]').length || null`), 15000).catch(() => null);
  check('202: the picker shows effort for the model the CLI says supports it', !!effortChip, effortChip ?? await M.eval(`({ tray: !!document.querySelector('[data-model-tray]'), head: document.body.innerText.slice(0, 160).replace(/\\s+/g, ' ') })`));
  const levels = await M.eval(`[...document.querySelectorAll('[data-model-tray] [data-effort-panel] [role=radio]')].map((e) => e.innerText.split('\\n')[0].trim())`);
  check('202: it lists only the levels the CLI listed (no Extra high; Default is its own button once an effort is set)', JSON.stringify(levels) === JSON.stringify(['Low', 'Medium', 'High', 'Max']), levels);
  await M.eval(`[...document.querySelectorAll('[data-model-tray] [data-effort-panel] [role=radio]')].find((e) => /^High/.test(e.innerText.trim()))?.click()`);
  const applied = await until('apply_flag_settings', () => clog().find((e) => e.event === 'apply_flag_settings' && e.settings?.effortLevel === 'high'), 8000).catch(() => null);
  check('202: High went to the running CLI as apply_flag_settings effortLevel (session only)', !!applied, applied);
  const chipNow = await until('chip says High', async () => { const t = await M.eval(`document.querySelector('[data-picker=model]')?.innerText ?? ''`); return /High$/.test(t) ? t : null; }, 4000).catch(() => M.eval(`document.querySelector('[data-picker=model]')?.innerText ?? null`));
  check('202: the chat keeps it and the chip says High', /High$/.test(chipNow ?? '') && (await host.call('session.list', { projectId: project.id })).find((x) => x.id === c.id)?.chatOptions?.effort === 'high', { chipNow, stored: (await host.call('session.list', { projectId: project.id })).find((x) => x.id === c.id)?.chatOptions });
  await M.eval(`document.querySelector('[data-model-tray] [data-model-search]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`); // ticket 1388: a pick keeps the picker open
  await send(c, 'hello'); await calm(c); // IDX-310: an empty chat has no title or Chat menu yet; they appear with the first message
  // ticket 632 (menus audit): Fast mode and Output style left the chat menu; the composer's Chat settings carries them.
  await M.eval(`document.querySelector('button[aria-label="More chat actions"]')?.click()`);
  await until('chat menu 2', () => M.eval(`!!document.querySelector('[role=menuitem]')`), 4000);
  check('202: the chat menu has no Fast mode / Output style rows', !(await M.eval(`[...document.querySelectorAll('[role=menu] [role^=menuitem]')].some((e) => /Fast mode|Output style/.test(e.innerText))`)));
  await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`); await sleep(300);
  // v5: the sliders chip left the message box row; the chat's options open from the "+" menu.
  await M.eval(`document.querySelector('[data-plus]').click()`); await until('plus menu', () => M.eval(`!![...document.querySelectorAll('[role=menuitem], [role=listbox] [role=option]')].find((e) => /Chat options/.test(e.innerText))`), 4000); await M.eval(`[...document.querySelectorAll('[role=menuitem], [role=listbox] [role=option]')].find((e) => /Chat options/.test(e.innerText))?.click()`);
  await until('settings popover 2', () => M.eval(`!!document.querySelector('[data-testid=chat-setting-fast]')`), 4000);
  check('202: Chat settings has Fast mode and Output style', await M.eval(`!!document.querySelector('[data-testid=chat-setting-fast]') && !!document.querySelector('[data-testid=chat-setting-style]')`));
  const fastRow = await M.eval(`document.querySelector('[data-testid=chat-setting-fast]')?.innerText ?? ''`);
  check('497: the Fast mode row says how it is billed (extra usage, not plan limits)', /extra usage/.test(fastRow) && /not from (your )?plan limits/.test(fastRow), fastRow);
  await M.eval(`document.querySelector('[data-testid=chat-setting-fast] button')?.click()`); await sleep(250);
  await M.eval(`[...document.querySelectorAll('[data-testid=chat-setting-fast] [role=radio]')].find((e) => /^On/.test(e.innerText.trim()))?.click()`);
  check('202: Fast mode on is sent to the CLI', !!(await until('fast', () => clog().find((e) => e.event === 'apply_flag_settings' && e.settings?.fastMode === true), 8000).catch(() => null)));
  await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`); await sleep(300); // close Chat settings
  // IDX-715: wait for THIS turn's footer (one more footer than before the send), not any footer: under load `calm` can see the
  // previous turn's idle before this one starts, and the first turn's footer (High effort, no Fast) used to be read instead.
  // A text-only turn has no Worked row. The token line under answers is hidden; effort and Fast stay on the turn's stored usage.
  await send(c, 'hello with options');
  await calm(c);
  const usage = await until('turn usage', async () => {
    const msgs = await host.call('session.messages', { id: c.id });
    const rows = msgs.messages.flatMap((m) => m.parts).filter((p) => p.type === 'usage');
    return rows.length ? rows[rows.length - 1] : null;
  }, 20000).catch(() => null);
  const titled = await M.eval(`[...document.querySelectorAll('[data-work-label]')].map((e) => { const b = e.closest('button'); return b?.getAttribute('aria-description') || b?.getAttribute('title') || ''; }).filter(Boolean)`);
  const line = titled.at(-1) ?? '';
  check('202: the turn kept High effort and Fast (on the Worked title when there is a row, otherwise on the stored usage)', (line ? /High effort/.test(line) && /Fast/.test(line) : usage?.effort === 'high' && usage?.fastMode === true) && (await M.eval(`document.querySelectorAll('[data-testid=answer-usage]').length === 0`)), { line, effort: usage?.effort ?? null, fast: usage?.fastMode ?? null });
  // a new chat starts the CLI with the project default
  const d2 = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask', chatOptions: { effort: 'low' } });
  await send(d2, 'x');
  await calm(d2);
  check('202: a chat created with an effort starts the CLI with --effort low', clog().some((e) => e.event === 'start' && Array.isArray(e.args) && (e.args.includes('--effort=low') || e.args[e.args.indexOf('--effort') + 1] === 'low')), clog().filter((e) => e.event === 'start').map((e) => (e.args ?? []).filter((a) => /effort|settings|model/i.test(a))).slice(-2));
  });

  await section('504', async () => {
  // ticket 504: the Chat settings chip lists every setting of the chat and changes it in place (nothing only in the ... menu).
  const c = await chat();
  await openChat(c.id);
  await send(c, 'settings check'); await calm(c);
  const chipThere = await until('plus menu button', () => M.eval(`!!document.querySelector('[data-plus]')`), 8000).catch(() => false);
  check('504: the composer has the one "+" menu that opens Chat options', chipThere);
  await M.eval(`document.querySelector('[data-plus]').click()`); await until('plus menu', () => M.eval(`!![...document.querySelectorAll('[role=menuitem], [role=listbox] [role=option]')].find((e) => /Chat options/.test(e.innerText))`), 4000); await M.eval(`[...document.querySelectorAll('[role=menuitem], [role=listbox] [role=option]')].find((e) => /Chat options/.test(e.innerText))?.click()`);
  await until('settings popover', () => M.eval(`!!document.querySelector('[data-testid=chat-settings-popover]')`), 4000);
  const ids = await M.eval(`[...document.querySelectorAll('[data-testid=chat-settings-popover] [data-testid^=chat-setting-]')].map((e) => e.dataset.testid.replace('chat-setting-', ''))`);
  // ticket 793: Remember for this project left the mode menu and sits with the other chat settings.
  check('504: it lists CLI, account, model, effort, mode, remember, fast mode, output style and context', JSON.stringify(ids) === JSON.stringify(['cli', 'account', 'model', 'effort', 'mode', 'remember', 'fast', 'style', 'context']), ids);
  check('504: the CLI is marked fixed in a started chat', await M.eval(`/Fixed for this chat/.test(document.querySelector('[data-testid=chat-setting-cli]')?.innerText ?? '')`));
  await M.eval(`document.querySelector('[data-testid=chat-setting-effort] button').click()`);
  await M.eval(`[...document.querySelectorAll('[data-testid=chat-setting-effort] [role=radio]')].find((e) => /^Medium/.test(e.innerText.trim()))?.click()`);
  check('504: Medium effort chosen in the popover reaches the CLI', !!(await until('apply medium', () => clog().find((e) => e.event === 'apply_flag_settings' && e.settings?.effortLevel === 'medium'), 8000).catch(() => null)));
  const agree = await until('row says Medium', () => M.eval(`/Medium$/.test(document.querySelector('[data-picker=model]')?.innerText ?? '') && /Medium/.test(document.querySelector('[data-testid=chat-setting-effort]')?.innerText ?? '')`), 6000).catch(() => false);
  check('504: the effort chip and the popover row agree', agree, agree ? undefined : await M.eval(`({ chip: document.querySelector('[data-picker=model]')?.innerText ?? null, label: document.querySelector('[data-picker=model]')?.innerText ?? null, row: (document.querySelector('[data-testid=chat-setting-effort]')?.innerText ?? '').replace(/\\s+/g, ' ') })`));
  await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  });

  await section('200', async () => {
  const t1 = await chat();
  await openChat(t1.id);
  await send(t1, '!task');
  // IDX-632 (H2/H3): a task the turn waits on is the live line's step, not counted as running work (no header chip for it); the chat
  // menu's "Background jobs…" opens the same list, where it sits under "Part of this turn" and can still go to the background.
  await until('task started', () => M.eval(`!!document.querySelector('[data-testid=live-status]')`), 15000).catch(() => null);
  check('200: a waited-on task gets no header chip (one count: work left running)', await hold('no running badge', async () => (await q('[data-testid=running-badge]')) === null, 1500), await q('[data-testid=running-badge]'));
  await M.eval(`document.querySelector('button[aria-label="More chat actions"]').click()`);
  await sleep(300);
  await M.eval(`[...document.querySelectorAll('[role=menu] [role=menuitem], [role=listbox] [role=option]')].find((x) => x.innerText.trim().startsWith('All actions'))?.click()`);
  check('200: the chat menu ▸ More offers Background jobs…', await until('background jobs item', () => M.eval(`(() => { const r = [...document.querySelectorAll('[role=menu][aria-label=Chat] [role=menuitem], [role=listbox] [role=option]')].find((e) => e.innerText.trim().startsWith('Background jobs')); if (r) r.click(); return !!r; })()`), 4000).catch(() => false));
  await until('tray', () => M.eval(`!!document.querySelector('[role=dialog][aria-label="Jobs and sub-agents of this chat"] [data-task=bg1]')`), 5000);
  check(`200: listed under "${TASKS_CHIP.inTurn}"`, await M.eval(`(document.querySelector('[role=dialog][aria-label="Jobs and sub-agents of this chat"]')?.innerText ?? '').includes(${JSON.stringify(TASKS_CHIP.inTurn)})`));
  check('200: the foreground task offers "Move to the background"', await M.eval(`!![...document.querySelectorAll('[data-task=bg1] button')].find((b) => /to the background/.test(b.getAttribute('aria-label') ?? ''))`));
  await M.eval(`[...document.querySelectorAll('[data-task=bg1] button')].find((b) => /to the background/.test(b.getAttribute('aria-label') ?? '')).click()`);
  check('200: the CLI got background_tasks for that tool call', !!(await until('bg request', () => clog().find((e) => e.event === 'background_tasks' && e.toolUseId === 'toolu_bg1'), 8000).catch(() => null)));
  await calm(t1);
  check('200: the turn went on (the chat is calm) and the task now reads background', await M.eval(`/Shell · background/.test(document.querySelector('[data-task=bg1]')?.innerText ?? '')`));
  check('200: the button is gone once it runs in the background', !(await M.eval(`!![...document.querySelectorAll('[data-task=bg1] button')].find((b) => /to the background/.test(b.getAttribute('aria-label') ?? ''))`)));
  });

  await section('243', async () => {
  const k = await chat();
  await openChat(k.id);
  await send(k, '!todo');
  await calm(k);
  await M.eval(`document.querySelector('button[aria-label="More chat actions"]')?.click()`);
  await until('chat menu', () => M.eval(`!!document.querySelector('[role=menuitem]')`), 4000);
  await M.eval(`[...document.querySelectorAll('[role=menu] [role=menuitem], [role=listbox] [role=option]')].find((x) => x.innerText.trim().startsWith('All actions'))?.click()`);
  const chk = await until('to-do row', () => M.eval(`(() => { const e = [...document.querySelectorAll('[role=menuitem], [role=listbox] [role=option]')].find((x) => /^To-do /.test(x.innerText.trim())); return e ? e.innerText.trim() : null; })()`), 6000).catch(() => null);
  check('243: the chat menu shows the checklist progress "To-do 1 of 2"', chk === 'To-do 1 of 2', chk);
  await M.eval(`[...document.querySelectorAll('[role=menuitem], [role=listbox] [role=option]')].find((x) => /^To-do /.test(x.innerText.trim()))?.click()`);
  const listText = await until('checklist list', () => q('[data-testid=todos-view]'), 6000).catch(() => null);
  check('243: its list says each item and its status in words, with the item in hand working', !!listText && /Read the code/.test(listText) && /Fixing the bug/.test(listText) && /Working on it|Done|To do/.test(listText), listText);
  await pressKey('Escape', 'Escape', 27);
  const stored = (await host.call('session.messages', { id: k.id })).messages.flatMap((m) => m.parts).filter((p) => p.type === 'tool_result' && p.data?.task);
  check('243: the structured task result was kept on the tool result', stored.length === 2 && stored[0].data.task.id === '1', stored.length);
  });

  // IDX-237: Workflow rows. chats.workflow-rows is finished (always on); labs.set Off does not hide the row.
  // One collapsed row; opened it lists the declared phases and says "Not reported" for the current phase, agents and cost.
  // The folder button is only looked at, never clicked (it would open Finder).
  await section('237', async () => {
  await host.call('labs.set', { id: 'chats.workflow-rows', state: 'off' });
  const k = await chat();
  await openChat(k.id);
  await send(k, '!workflow');
  await calm(k);
  const name = await until('workflow row', () => q('[data-workflow-row] [data-workflow-name]'), 8000).catch(() => null);
  check('237: labs.set Off leaves the row (the switch is finished)', name === 'review-changes', name);
  check('237: one row, named from the CLI', name === 'review-changes' && (await M.eval(`document.querySelectorAll('[data-workflow-row]').length`)) === 1, name);
  check('237: collapsed by default (no details)', !(await M.eval(`!!document.querySelector('[data-workflow-details]')`)));
  check('237: the summary has the tokens and steps it was told', /1\.5k|1,500|1500/.test((await q('[data-workflow-summary]')) ?? '') && /4 steps/.test((await q('[data-workflow-summary]')) ?? ''), await q('[data-workflow-summary]'));
  await M.eval(`document.querySelector('[data-workflow-toggle]').click()`);
  const phases = await until('phases', () => q('[data-workflow-phases]'), 4000).catch(() => null);
  check('237: opened, it lists the declared phases', !!phases && /Review/.test(phases) && /Verify/.test(phases), phases);
  const details = await q('[data-workflow-details]');
  for (const key of ['current', 'agents', 'cost']) {
    const node = await q(`[data-workflow-${key}]`);
    check(`237: ${key} is not guessed (no invented figure)`, node === null && !/\$\d/.test(details ?? '') && !/current phase|agents running/i.test(details ?? ''), node ?? details);
  }
  check('237: a transcripts folder button is offered', await M.eval(`!!document.querySelector('[data-workflow-folder]')`));
  const stored = (await host.call('session.messages', { id: k.id })).messages.flatMap((m) => m.parts).filter((p) => p.type === 'task' && p.taskType === 'local_workflow');
  check('237: the stored task row carries run id, folder and phases', stored.length > 0 && stored.at(-1).workflow?.runId === 'run-1' && stored.at(-1).workflow?.transcriptDir === '/tmp/idx-fake-workflow/wf1' && stored.at(-1).workflow?.phases?.length === 2, JSON.stringify(stored.at(-1)?.workflow));
  await host.call('labs.set', { id: 'chats.workflow-rows', state: 'off' });
  check('237: switched Off again, the row stays (finished lab, no restart)', await hold('workflow row stays', () => M.eval(`!!document.querySelector('[data-workflow-row]')`), 600));
  });

  await section('401', async () => {
  await host.call('labs.set', { id: 'chats.next-step-chips', state: 'on' });
  await sleep(500);
  const k = await chat();
  await openChat(k.id);
  await send(k, '!suggest');
  await calm(k);
  const chips = await until('next-step chip', () => q('[data-testid=next-steps]'), 10000).catch(() => null);
  check('401: the finished turn shows its suggestion as a chip above the box', !!chips && chips.includes('run the tests and fix what fails'), chips);
  check('401: the CLI was asked for suggestions at start (switch On)', clog().some((e) => e.event === 'initialize' && e.promptSuggestions === true));
  const turnsBefore = clog().filter((e) => e.event === 'turn').length;
  await M.eval(`document.querySelector('textarea')?.focus()`);
  await pressKey('Tab', 'Tab', 9);
  const filled = await until('box filled', async () => (await M.eval(`document.querySelector('textarea')?.value ?? ''`)) !== '', 4000).catch(() => false);
  check('401: Tab puts the suggestion in the box', filled && (await M.eval(`document.querySelector('textarea').value`)) === 'run the tests and fix what fails');
  check('401: nothing was sent by Tab (no new turn at the CLI)', await hold('tab sends nothing', () => clog().filter((e) => e.event === 'turn').length === turnsBefore, 800));
  // IDX-785: next-step chips are finished. labs.set off does not remove them, and there is no Labs row.
  const beforeOff = clog().length;
  await host.call('labs.set', { id: 'chats.next-step-chips', state: 'off' });
  check('401: next-step chips are not a Labs row', await hold('chips are not a lab', async () => !(await host.call('labs.get', {})).features.some((f) => f.id === 'chats.next-step-chips'), 500));
  const k2 = await chat();
  await openChat(k2.id);
  await send(k2, '!suggest');
  await calm(k2);
  const chipsOff = await until('chip stays', () => q('[data-testid=next-steps]'), 10000).catch(() => null);
  check('401: labs.set off still shows the chip', !!chipsOff && chipsOff.includes('run the tests and fix what fails'), chipsOff);
  check('401: labs.set off still asks the CLI (nothing withheld)', clog().slice(beforeOff).some((e) => e.event === 'initialize' && e.promptSuggestions === true) && !clog().slice(beforeOff).some((e) => e.event === 'suggest-withheld'));
  });

  await section('747', async () => {
  // IDX-747 P5 (Labs ▸ Spend alerts, ships On): the host sums the ledger for metered accounts; a plan account (the fake `personal` sign-in) never counts.
  // RPC only: no money is spent (the fake CLI reports no cost), nothing is clicked.
  const lab = (await host.call('labs.get', {})).features.find((f) => f.id === 'usage.spend-alerts');
  check('747: Spend alerts is finished, so the Labs switch is gone and the sums still run', lab === undefined, lab);
  const spend = await host.call('usage.spend', {});
  check('747: usage.spend answers numbers, zero for plan accounts, no chat total without a chat', spend.dayUsd === 0 && spend.monthUsd === 0 && spend.chatUsd === null, spend);
  await host.call('settings.set', { spendAlerts: { dayUsd: 12, atMonthLimit: 'stop' } });
  check('747: the alert settings are kept as typed', JSON.stringify((await host.call('settings.get', {})).spendAlerts) === JSON.stringify({ dayUsd: 12, atMonthLimit: 'stop' }));
  await host.call('settings.set', { spendAlerts: {} });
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
