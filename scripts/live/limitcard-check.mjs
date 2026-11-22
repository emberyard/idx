#!/usr/bin/env node
// Limit card check (IDX-728): live, hidden scratch IDX Dev, CDP/RPC only, REAL Gemini / Grok / Cursor drivers on FAKE CLIs
// (fake-gemini-acp `!quota`, fake-grok `!fail`, fake-cursor-acp `!quota`: each answers a prompt with the error its real CLI gives for an
// exhausted quota). Never a real CLI, login, network call or spend; nothing on the real screen. Claude's own limit signal is covered by `live:limits`.
//   pnpm build && scripts/live/live-lock.sh limitcard pnpm live:limitcard [outDir]
// Proves, per CLI:
//   1. the quota failure leaves ONE `limit` notice in the chat (host), with the CLI's words in its detail and no invented reset time;
//   2. the chat shows the card (title names the account, the CLI is named, "did not say when" because no reset is known, no Wait button);
//   3. Continue in another CLI opens the hand-off dialog; confirming it opens a NEW draft with the hand-off pack in the message box;
//      nothing is created or sent by it (no new session row, no extra prompt reached any fake CLI);
// Limit card is finished: labs.set off still leaves the note and the card. Never automatic: no account switch happens by itself.
// NOT DETECTED (no signal to read, so no card and no guess): Antigravity and terminal chats.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIMIT_CARD } from '../../packages/protocol/src/config.ts';
import { ROOT, hold, hostRpc, killLeftovers, launch, livePorts, log, openProject, rendererFor, results, sleep, until } from './lib.mjs';

const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-limitcard-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
const install = (name, file) => {
  writeFileSync(join(BIN, name), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live', file), 'utf8').replace(/^#!.*\n/, '')}`);
  chmodSync(join(BIN, name), 0o755);
};
install('claude', 'fake-claude-perm.mjs');
install('gemini', 'fake-gemini-acp.mjs');
install('grok', 'fake-grok.mjs');
install('cursor-agent', 'fake-cursor-acp.mjs');
const GROK_HOME = join(DIR, 'grok-home');
mkdirSync(GROK_HOME, { recursive: true });
writeFileSync(join(GROK_HOME, 'auth.json'), '{}'); // only stat-ed by the host
const LOGS = { claude: join(DIR, 'claude.jsonl'), gemini: join(DIR, 'gemini.jsonl'), grok: join(DIR, 'grok.jsonl'), cursor: join(DIR, 'cursor.jsonl') };
for (const f of Object.values(LOGS)) writeFileSync(f, '');
const events = (cli) => readFileSync(LOGS[cli], 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const prompts = () => Object.keys(LOGS).reduce((n, c) => n + events(c).filter((e) => e.event === 'prompt' || e.event === 'turn').length, 0);
const ENV = {
  IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), IDX_GEMINI_PATH: join(BIN, 'gemini'), IDX_GROK_PATH: join(BIN, 'grok'), IDX_CURSOR_PATH: join(BIN, 'cursor-agent'),
  GEMINI_API_KEY: 'fake-key-never-sent', GROK_HOME, FAKE_CLAUDE_LOG: LOGS.claude, FAKE_GEMINI_LOG: LOGS.gemini, FAKE_GROK_LOG: LOGS.grok, FAKE_CURSOR_LOG: LOGS.cursor,
  FAKE_CURSOR_HOME: join(DIR, 'cursor-home'), FAKE_CLI_MB: '10', IDX_EMPTY_CHAT_IDLE_MS: '120000',
  PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin`,
};
const QUOTA = { gemini: '!quota', grok: '!fail', cursor: '!quota' };
const NAME = { gemini: 'Gemini', grok: 'Grok', cursor: 'Cursor' };

let run;
let host;
try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const path = join(DIR, 'projects', 'cards');
  mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path });
  const profiles = await host.call('profile.list', {});
  const profileOf = {
    gemini: profiles.find((p) => p.provider === 'gemini' && !String(p.kind ?? '').startsWith('antigravity'))?.id,
    grok: profiles.find((p) => p.provider === 'grok')?.id,
    cursor: 'cursor',
  };
  check('every CLI has an account to start a chat on', Object.values(profileOf).every(Boolean), profileOf);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, first.id);
  await openProject(M, project.id);
  const q = (sel) => M.eval(`document.querySelector(${JSON.stringify(sel)})?.innerText.replace(/\\s+/g, ' ') ?? null`);
  const notesOf = async (id) => ((await host.call('session.messages', { id })).messages ?? []).flatMap((m) => m.parts.filter((p) => p.type === 'notice' && p.kind === 'limit'));
  const quotaChat = async (cli) => {
    const s = await host.call('session.create', { projectId: project.id, kind: cli === 'cursor' ? 'claude' : cli, profileId: profileOf[cli], permissionMode: 'ask' });
    await host.call('session.send', { id: s.id, input: { text: QUOTA[cli] } });
    await until(`${cli}: failed with the quota error`, async () => (await host.call('session.list', { projectId: project.id })).find((x) => x.id === s.id)?.status === 'error', 30000);
    return s;
  };
  const openChat = (s) => until(`chat ${s.id} open`, async () => { await M.eval(`window.__idxTest.actions.openChat(${JSON.stringify(project.id)}, ${JSON.stringify(s.id)}); 0`); await sleep(300); return M.eval(`!!document.querySelector('form[aria-label=Composer] textarea')`); }, 20000);

  for (const cli of ['gemini', 'grok', 'cursor']) {
    try {
      const s = await quotaChat(cli);
      const notes = await notesOf(s.id);
      check(`${cli}: one limit note, rejected, the CLI's words kept, no reset time invented`, notes.length === 1 && notes[0].limitStatus === 'rejected' && !('resetsAt' in notes[0]) && /429|usage limit|quota/i.test(notes[0].detail ?? ''), notes);
      await openChat(s);
      await until(`${cli}: card on screen`, () => M.eval(`!!document.querySelector('[data-testid=limit-banner]')`), 15000);
      const title = await q('[data-testid=limit-title]');
      const next = await q('[data-testid=limit-next]');
      check(`${cli}: the card names the limit and the CLI, says the reset is unknown, has no Wait`, / hit its limit$/.test((title ?? '').trim()) && next?.includes(NAME[cli]) && /did not say when/.test(next ?? '') && (await M.eval(`[...document.querySelectorAll('[data-testid=limit-when] [role=radio]')].every((o) => o.getAttribute('aria-disabled') === 'true')`)), { title, next });
      check(`${cli}: the hand-off button reads ${LIMIT_CARD.copy.continueElsewhere}`, (await q('[data-testid=limit-handoff]')) === LIMIT_CARD.copy.continueElsewhere, await q('[data-testid=limit-handoff]'));
      const tick = await M.eval(`(() => { const e = document.querySelector('[data-testid=limit-resume-tick]'); return e ? { checked: e.checked, disabled: e.disabled, label: e.getAttribute('aria-label') || e.closest('label')?.innerText || '' } : null })()`);
      const closed = await q('[data-testid=limit-resume-closed]');
      check(`${cli}: the continue box is unticked, off until a time is known, and says a closed app continues when it opens again`, tick?.checked === false && tick?.disabled === true && /Continue this chat when the limit resets/.test(tick?.label ?? '') && /continues when .+ opens again/.test(closed ?? ''), { tick, closed });
      const sessionsBefore = (await host.call('session.list', { projectId: project.id })).length;
      const promptsBefore = prompts();
      await M.eval(`document.querySelector('[data-testid=limit-handoff]')?.click(); 0`);
      await until(`${cli}: hand-off dialog`, () => M.eval(`!!document.querySelector('[data-fork-to]')`), 10000);
      await M.eval(`document.querySelector('[data-fork-confirm]')?.click(); 0`);
      await until(`${cli}: hand-off draft has the pack in the box`, () => M.eval(`(document.querySelector('form[aria-label=Composer] textarea')?.value ?? '').length > 40`), 20000);
      check(`${cli}: the hand-off opened a draft and created / sent nothing`, await hold('no new session', async () => (await host.call('session.list', { projectId: project.id })).length === sessionsBefore && prompts() === promptsBefore, 800), { sessionsBefore, promptsBefore });
    } catch (e) { check(`${cli}: section ran to the end`, false, String(e.stack ?? e).slice(0, 400)); }
  }

  // Finished: labs.set off does not stop the note or the card.
  await host.call('labs.set', { id: 'chats.limit-card', state: 'off' });
  const still = await quotaChat('grok');
  check('finished: a quota failure still leaves one limit note after labs.set off', (await notesOf(still.id)).length === 1, (await notesOf(still.id)).length);
  await openChat(still);
  await until('card still on screen', () => M.eval(`!!document.querySelector('[data-testid=limit-banner]')`), 15000);
  check('finished: the card and hand-off stay after labs.set off', (await q('[data-testid=limit-banner]')) !== null && (await q('[data-testid=limit-handoff]')) !== null);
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
