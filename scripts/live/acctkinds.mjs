#!/usr/bin/env node
// Account kinds + Diagnose live check (IDX-289, IDX-291): run before a release that touches Settings ▸ Accounts, account folders or sign-in.
//
//   pnpm build && scripts/live/live-lock.sh acctkinds pnpm live:acctkinds [outDir]
//
// Hidden scratch IDX Dev, scratch HOME and data dir, fake `claude` (scripts/live/fake-claude-auth.mjs, which also has a "status is broken" scenario)
// and fake `grok` (scripts/live/fake-grok.mjs), host RPC plus one pass through the real dialog. NO real sign-in, browser, Keychain or key.
// For every kind in scripts/live/acctkinds-fixtures.mjs (subscription, API key, cloud provider, signed in outside the app):
//   - healthy: Diagnose reports the right class, who is signed in, the shared links intact, a key as present (never its value), no problems;
//   - each failure (folder missing, broken link, CLI not installed, signed out, timed out, status broken) is reported as that ONE problem with
//     one next step, a Repair only where the table says so, and Diagnose itself changes nothing on disk;
//   - a Repair changes only what it said, and a Repair that is not offered is refused.
// Never prints or stores a secret: the fake key is checked to be absent from every report. Exit 0 only when every check passes.
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as nav from './nav.mjs';
import { ROOT, hostRpc, killLeftovers, launch, log, rendererFor, results, sleep, until, livePorts } from './lib.mjs';
import { FAILURES, FAKE_KEY, KINDS } from './acctkinds-fixtures.mjs';

const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-acctkinds-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
const install = (name, script) => { writeFileSync(join(BIN, name), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live', script), 'utf8').replace(/^#!.*\n/, '')}`); chmodSync(join(BIN, name), 0o755); };
install('claude', 'fake-claude-auth.mjs');
install('grok', 'fake-grok.mjs');
const control = (c) => writeFileSync(join(DIR, 'auth-control.json'), JSON.stringify(c));
control({});
// The user's own setup in the scratch HOME that "Share my setup" links to (never the real ~/.claude).
const USER_CLAUDE = join(DIR, 'home', '.claude');
mkdirSync(join(USER_CLAUDE, 'skills', 'mine'), { recursive: true });
writeFileSync(join(USER_CLAUDE, 'CLAUDE.md'), 'my instructions');
const GROK_HOME = join(DIR, 'grok-home');
mkdirSync(GROK_HOME, { recursive: true });
writeFileSync(join(GROK_HOME, 'auth.json'), '{}'); // a stand-in; the host only checks that it exists
const AUTH = join(DIR, 'auth-state');
writeFileSync(AUTH, 'ok');
writeFileSync(join(DIR, 'fake-grok.jsonl'), '');

/**
 * Every file, link and its target in a folder, so "Diagnose wrote nothing" is a comparison, not a hope.
 * `claude auth status` (the one call Diagnose is allowed to run) leaves the CLI's own `.claude.json` in that folder
 * (scripts/live/fake-claude-auth.mjs). That file is the CLI's, not IDX's. A lock, a cache IDX wrote, or any other path
 * still fails the check.
 */
const snap = (dir) => {
  if (!existsSync(dir) && !lstatSafe(dir)) return ['<missing>'];
  const out = [];
  const walk = (d) => { for (const n of readdirSync(d).sort()) { const p = join(d, n); const st = lstatSync(p); out.push(`${p}|${st.isSymbolicLink() ? `->${readlinkSync(p)}` : st.isDirectory() ? 'dir' : `file:${st.size}`}`); if (st.isDirectory()) walk(p); } };
  try { if (lstatSync(dir).isDirectory()) walk(dir); else out.push(`${dir}|not-a-folder`); } catch { out.push('<unreadable>'); }
  return out;
};
function lstatSafe(p) { try { return lstatSync(p); } catch { return null; } }
/** Drop only the CLI status marker. Everything else IDX must leave untouched. */
const idxSnap = (rows) => rows.filter((r) => !/\/\.claude\.json\|/.test(r));
const unchanged = (before, dir) => {
  const after = snap(dir);
  return { ok: JSON.stringify(idxSnap(after)) === JSON.stringify(idxSnap(before)), after, before };
};

let run;
try {
  run = await launch(DIR, PORTS, { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), IDX_GROK_PATH: join(BIN, 'grok'), GROK_HOME, FAKE_GROK_LOG: join(DIR, 'fake-grok.jsonl'), FAKE_GROK_AUTH_FILE: AUTH });
  const host = await hostRpc(DIR);
  const diag = (id) => host.call('account.diagnose', { id });
  const ids = (d) => (d.findings ?? []).map((f) => f.id);
  const claudeBin = join(BIN, 'claude');
  const hideClaude = () => renameSync(claudeBin, `${claudeBin}.off`);
  const showClaude = () => existsSync(`${claudeBin}.off`) && renameSync(`${claudeBin}.off`, claudeBin);
  const grokBin = join(BIN, 'grok');
  const hideGrok = () => renameSync(grokBin, `${grokBin}.off`);
  const showGrok = () => existsSync(`${grokBin}.off`) && renameSync(`${grokBin}.off`, grokBin);

  const accounts = {};
  for (const k of KINDS) {
    const a = k.existing ? { id: k.existing } : await host.call('account.create', { kind: k.kind, label: k.label, config: k.config, ...(k.sharing ? { sharing: k.sharing } : {}) });
    accounts[k.id] = a;
  }
  const sub = accounts.subscription;
  // The fake login is a file in the account's folder, written by the harness (the real sign-in is never run).
  const signIn = () => writeFileSync(join(sub.folder, '.fake-auth.json'), JSON.stringify({ email: 'kinds@example.com' }));
  const signOut = () => rmSync(join(sub.folder, '.fake-auth.json'), { force: true });
  signIn();

  // ---- healthy, every kind
  for (const k of KINDS) {
    const id = accounts[k.id].id;
    const before = accounts[k.id].folder ? snap(accounts[k.id].folder) : null;
    const d = await diag(id);
    check(`${k.id}: healthy -> class "${k.class}"`, d.signInClass === k.class, d.signInClass);
    check(`${k.id}: healthy -> no problems`, ids(d).length === 0, ids(d));
    if (k.healthy.identity) check(`${k.id}: healthy -> who is signed in`, k.healthy.identity.test(d.identity ?? ''), d.identity);
    if (k.healthy.credentialPresent !== undefined) check(`${k.id}: healthy -> key shown as present, never its value`, d.credentialPresent === k.healthy.credentialPresent && !JSON.stringify(d).includes(FAKE_KEY));
    if (k.healthy.links) check(`${k.id}: healthy -> shared links listed and intact`, k.healthy.links.every((l) => (d.links ?? []).some((x) => x.id === l && x.state === 'linked' && x.ok)), d.links);
    check(`${k.id}: the report says when the app last checked, and the plan line`, /Last check:/.test(d.text) && /Plan and usage:/.test(d.text));
    if (before) { const u = unchanged(before, accounts[k.id].folder); check(`${k.id}: Diagnose wrote nothing in the account folder`, u.ok, { before: u.before, after: u.after }); }
  }

  // ---- failures, one at a time, each undone before the next
  const folderOf = (k) => accounts[k.id].folder;
  for (const k of KINDS) {
    for (const f of k.failures) {
      const want = FAILURES[f];
      const id = accounts[k.id].id;
      let restore = () => undefined;
      if (f === 'folderMissing') { const saved = `${folderOf(k)}.saved`; renameSync(folderOf(k), saved); restore = () => { rmSync(folderOf(k), { recursive: true, force: true }); renameSync(saved, folderOf(k)); }; }
      if (f === 'brokenLink') { const l = join(folderOf(k), 'CLAUDE.md'); const to = readlinkSync(l); rmSync(l); symlinkSync(join(DIR, 'gone', 'CLAUDE.md'), l); restore = () => { rmSync(l, { force: true }); symlinkSync(to, l); }; }
      if (f === 'retentionShort') { const sf = join(folderOf(k), 'settings.json'); const was = readFileSync(sf, 'utf8'); rmSync(sf); writeFileSync(sf, JSON.stringify({ cleanupPeriodDays: 7 })); restore = () => { for (const n of readdirSync(folderOf(k))) if (n.startsWith('settings.json.idx-backup-')) rmSync(join(folderOf(k), n)); writeFileSync(sf, was); }; }
      if (f === 'cliMissing') { if (k.id === 'none') { hideGrok(); restore = showGrok; } else { hideClaude(); restore = showClaude; } }
      if (f === 'signedOut') { if (k.id === 'none') { rmSync(join(GROK_HOME, 'auth.json')); restore = () => writeFileSync(join(GROK_HOME, 'auth.json'), '{}'); } else { signOut(); restore = signIn; } }
      if (f === 'timedOut') { control({ statusHangMs: 15000 }); restore = () => control({}); }
      if (f === 'statusBroken') { control({ statusBroken: true }); restore = () => control({}); }
      const before = folderOf(k) && f !== 'folderMissing' ? snap(folderOf(k)) : null;
      const t0 = Date.now();
      const d = await diag(id);
      const label = `${k.id}/${f}`;
      check(`${label}: reported as exactly ${want.expect}`, ids(d).length === 1 && ids(d)[0] === want.expect, ids(d));
      const finding = (d.findings ?? []).find((x) => x.id === want.expect);
      check(`${label}: one plain next step`, !!finding && finding.next.length > 10 && !/undefined|\[object/.test(finding.next), finding?.next);
      check(`${label}: Repair ${want.repair ? `offered (${want.repair}) with what it will do` : 'not offered'}`, want.repair ? finding?.repair?.id === want.repair && finding.repair.willDo.length > 10 : finding?.repair === undefined, finding?.repair);
      if (f === 'timedOut') check(`${label}: gave up by itself near the 10 s limit, not after the 15 s hang`, Date.now() - t0 < 14000, `${Date.now() - t0} ms`);
      check(`${label}: the report text carries the problem and the step`, d.text.includes(finding?.next ?? '\u0000'));
      if (before) { const u = unchanged(before, folderOf(k)); check(`${label}: Diagnose wrote nothing`, u.ok, { before: u.before, after: u.after }); }
      if (f === 'folderMissing') check(`${label}: Diagnose did not make the folder`, !existsSync(folderOf(k)));
      if (f === 'folderMissing' && want.repair) {
        const r = await host.call('account.repair', { id, repair: want.repair });
        check(`${label}: Repair made the folder and its links, nothing signed in`, existsSync(folderOf(k)) && !ids(r).includes('folder-missing') && !existsSync(join(folderOf(k), '.fake-auth.json')), ids(r));
        restore = () => rmSync(`${folderOf(k)}.saved`, { recursive: true, force: true }); // the old folder (with the fake login) is replaced by the repaired one
      } else if (f === 'retentionShort' && want.repair) {
        const r = await host.call('account.repair', { id, repair: want.repair });
        const kept = JSON.parse(readFileSync(join(folderOf(k), 'settings.json'), 'utf8')).cleanupPeriodDays;
        const backup = readdirSync(folderOf(k)).some((n) => n.startsWith('settings.json.idx-backup-'));
        check(`${label}: Repair keeps chats as long as your setup, the old file kept as a backup`, !ids(r).includes(want.expect) && kept >= 30 && backup, { ids: ids(r), kept, backup });
      } else if (f === 'brokenLink' && want.repair) {
        const r = await host.call('account.repair', { id, repair: want.repair });
        check(`${label}: Repair put the link back`, !ids(r).includes(want.expect) && readlinkSync(join(folderOf(k), 'CLAUDE.md')) === join(USER_CLAUDE, 'CLAUDE.md'), ids(r));
      }
      restore();
      if (f === 'folderMissing') signIn(); // the repaired folder has no login: the fake one goes back in
      if (f === 'timedOut') await sleep(300);
    }
  }

  // ---- a Repair that is not offered is refused and changes nothing
  const healthyBefore = snap(sub.folder);
  for (const bad of ['make-folder', 'relink:claudeMd', 'rm -rf /', 'relink:../../x']) {
    const err = await host.call('account.repair', { id: sub.id, repair: bad }).then(() => null, (e) => String(e.message));
    check(`a Repair that is not offered is refused: ${bad}`, !!err && /not needed any more/.test(err), err);
  }
  check('refused repairs changed nothing', JSON.stringify(snap(sub.folder)) === JSON.stringify(healthyBefore));

  // ---- no secret anywhere in any report
  const all = JSON.stringify(await Promise.all(KINDS.map((k) => diag(accounts[k.id].id))));
  check('no key value in any report', !all.includes(FAKE_KEY));

  // ---- the real dialog: Diagnose shows the problem, its next step, and Repair asks before it does anything
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, first.id);
  await until('app ready', () => M.eval(`!document.querySelector('[aria-label^="Starting"]')`));
  await nav.settings(M, 'profiles'); // IDX-1433: the page is now "Agents and accounts" (section 'profiles')
  await sleep(800); // let Settings finish opening (a ⋯ menu pressed during its focus move closes at once)
  const click = (re) => M.eval(`(() => { const b = [...document.querySelectorAll('button, [role=menuitem]')].find((b) => new RegExp(${JSON.stringify(re)}).test((b.getAttribute('aria-label') || b.innerText || '').trim())); if (b) b.click(); return !!b; })()`);
  // Settings opens on its own page; the account rows are on the Accounts & agents entry (the sidebar also has a [data-account] chip).
  await until('Accounts page', () => M.eval(`!!document.querySelector('[data-testid=account-name]')`), 10000);
  const l = join(sub.folder, 'CLAUDE.md');
  const to = readlinkSync(l);
  rmSync(l);
  symlinkSync(join(DIR, 'gone', 'CLAUDE.md'), l);
  // The row re-renders while its first check runs: press the ⋯ again until the menu is really open (it opens, never toggles, when closed).
  await until('account menu', async () => { if (!(await M.eval(`!!document.querySelector('[role=menuitem]')`))) { await M.eval(`[...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === ${JSON.stringify(`${sub.label ?? 'Kind subscription'}: more`)})?.scrollIntoView({ block: 'center' })`); await sleep(200); } if (!(await M.eval(`!!document.querySelector('[role=menuitem]')`))) await click(`^${sub.label ?? 'Kind subscription'}: more$`); await sleep(300); return M.eval(`!!document.querySelector('[role=menuitem]')`); }, 8000);
  await click('^Diagnose');
  const shown = await until('dialog with the finding', () => M.eval(`document.querySelector('[data-testid=diagnose-findings]')?.innerText ?? null`), 20000).catch(() => null);
  check('dialog: the broken link is listed with a Next step', !!shown && /Shared link broken/.test(shown) && /Next step/.test(shown), shown);
  const beforeAsk = snap(sub.folder);
  await click('^Repair$');
  const ask = await until('repair ask', () => M.eval(`document.querySelector('[data-testid=repair-ask]')?.innerText ?? null`), 6000).catch(() => null);
  check('dialog: Repair shows exactly what it will do and asks first', !!ask && /Replace the dead link/.test(ask) && /Do it/.test(ask), ask);
  check('dialog: pressing Repair changed nothing yet', JSON.stringify(snap(sub.folder)) === JSON.stringify(beforeAsk));
  await click('^Cancel$');
  check('dialog: Cancel leaves the broken link as it was', lstatSync(l).isSymbolicLink() && readlinkSync(l) !== to);
  await click('^Repair$');
  await click('^Do it$');
  const fixed = await until('repaired', () => M.eval(`!!document.querySelector('[data-testid=diagnose-ok]')`), 20000).catch(() => false);
  check('dialog: Do it repairs, and the dialog shows the fresh result', !!fixed && readlinkSync(l) === to);
  host.close();
} catch (e) {
  check('script ran to the end', false, String(e.stack ?? e).slice(0, 600));
} finally {
  await run?.close().catch(() => undefined);
  const stray = killLeftovers(DIR);
  check('no process left behind', stray.length === 0, stray.map((r) => r.command.slice(0, 120)));
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}
