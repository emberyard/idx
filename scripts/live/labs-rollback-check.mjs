#!/usr/bin/env node
// Labs + rollback kit check (IDX-708): live, hidden scratch IDX Dev, fake driver, CDP/RPC only.
//
//   pnpm build && scripts/live/live-lock.sh labsrollback pnpm live:labsrollback [outDir]   (about 1 minute)
//
// Never downloads a real release and never touches the real data folder: the release feed is a local fake (IDX_ROLLBACK_FEED_URL,
// honoured by dev builds only) that refuses any .zip / .dmg request, and the scratch data dir holds a seeded schema-28 backup.
//   1. Settings ▸ Labs lists the test switch (IDX_TEST_LABS=1; never in a shipped registry) at its ship state, Off.
//   2. Two windows on Settings ▸ Labs: flipping On in window A shows On in window B within a moment, with no reload; Off in B reaches A.
//   3. Limited + a project ticked in A: B shows the same project ticked; the host's answer agrees; the switch survives (host-owned).
//   3b. The switches that still act or spend on their own (away answers, auto-park, Gemini shell) are listed at Off.
//       Finished rows are gone. Turning the first two On and Off needs no extra confirm. Auto-park asks once, then Off keeps the switch only.
//   4. Settings ▸ About ▸ Install previous version: reads the fake feed, names the previous release (the newest v* tag below this
//      build) and offers it. The backup is seeded at THAT release's schema from the real ROLLBACK.knownSchemas, so a bump that forgets
//      the previous release fails here (IDX-733), not on a person's Mac.
//   5. Its confirm: severity danger, says the backup is put back, lists what is lost (the chat made in this run, by title), names the backup.
//   6. Cancel: nothing changes (no idx.db.replaced-*, the backup still there, no download requested).
//   7. Confirm on a dev build: the updater is never used; the guided DMG + restore steps show instead (nothing clicked further).
import * as nav from './nav.mjs';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT, hostRpc, launch, log, rendererFor, results, sleep, until, openProject, livePorts } from './lib.mjs';
import { FINISHED_LABS, LABS, ROLLBACK } from '../../packages/protocol/src/config.ts';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-labsrollback-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-labsrollback-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer', 'feed']);
const { list, check } = results();
const APP_VERSION = JSON.parse(readFileSync(join(ROOT, 'apps/desktop/package.json'), 'utf8')).version;
const [maj, min, pat] = APP_VERSION.split('.').map(Number);
// IDX-733: the previous release is the newest v* tag below this build (what the real feed would list), not a guess.
const vcmp = (a, b) => { const x = a.split('.').map(Number); const y = b.split('.').map(Number); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };
const tags = (() => { try { return execFileSync('git', ['-C', ROOT, 'tag', '--list', 'v*'], { encoding: 'utf8' }).split('\n').map((t) => t.trim().slice(1)).filter((v) => /^\d+\.\d+\.\d+$/.test(v)); } catch { return []; } })();
// The confirm that lists what is lost only appears when the previous release cannot open today's data, so the previous release used here is the newest one with a LOWER schema than this build (a release that added no migration has the same schema as its predecessor).
const NOW_SCHEMA = (readFileSync(join(ROOT, 'apps/host/src/db/migrations.ts'), 'utf8').match(/^  `,$/gm) ?? []).length;
const PREV = tags.filter((v) => vcmp(v, APP_VERSION) < 0 && (ROLLBACK.knownSchemas[v] ?? NOW_SCHEMA) < NOW_SCHEMA).sort(vcmp).at(-1) ?? `${maj}.${min}.${pat - 1}`;
// The real table the app ships (no copy here): a missing entry is the product bug this suite guards.
const PREV_SCHEMA = ROLLBACK.knownSchemas[PREV];

// ---- the fake release feed (Atom + one latest-mac.yml per tag); any download is refused and recorded ----
const requests = [];
const atom = [APP_VERSION, PREV].map((v) => `<entry><updated>2026-10-28T10:00:00Z</updated><link rel="alternate" type="text/html" href="https://github.com/emberyard/idx-releases/releases/tag/v${v}"/><title>v${v}</title></entry>`).join('');
const yml = (v) => `version: ${v}\nfiles:\n  - url: IDX-${v}-arm64-mac.zip\n    sha512: x\n    size: 1\n  - url: IDX-${v}-arm64.dmg\n    sha512: y\n    size: 1\nreleaseDate: '2026-10-28T10:00:00.000Z'\n`;
const feed = createServer((req, res) => {
  requests.push(req.url);
  const m = /^\/emberyard\/idx-releases\/releases\/download\/v([\d.]+)\/latest-mac\.yml$/.exec(req.url ?? '');
  if (req.url === '/emberyard/idx-releases/releases.atom') { res.end(`<?xml version="1.0"?><feed>${atom}</feed>`); return; }
  if (m) { res.end(yml(m[1])); return; }
  res.statusCode = 404; res.end('not here'); // .zip / .dmg / anything else: never served
});
await new Promise((r) => feed.listen(PORTS.feed, '127.0.0.1', r));

// ---- the scratch data folder: one backup at the previous release's schema (from the real table), taken "before the migration" ----
const BACKUPS = join(DIR, 'data', 'backups');
mkdirSync(BACKUPS, { recursive: true });
const BACKUP = `idx-20261028T100000000Z-pre-migration-v${PREV_SCHEMA ?? 0}.db`;
// Page size is a big-endian uint16 at offset 16. Zero there is not a whole database, so the backup is not offered.
const header = Buffer.alloc(4096); Buffer.from('SQLite format 3\0', 'latin1').copy(header); header.writeUInt16BE(4096, 16);
writeFileSync(join(BACKUPS, BACKUP), header, { mode: 0o600 });

const ENV = { IDX_TEST_LABS: '1', IDX_ROLLBACK_FEED_URL: `http://127.0.0.1:${PORTS.feed}` };
let run; let host; let A; let B;
try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  A = await rendererFor(PORTS, first.id);
  await A.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined); // IDX-1433: a hidden window has no page focus; as the other suites do
  await until('window ready', () => A.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
  const path = join(DIR, 'projects', 'alpha');
  mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path });
  await openProject(A, project.id);
  // A chat made now (after the backup): the rollback confirm must list it as lost.
  const chat = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask', title: 'Rollback canary chat' });
  await host.call('session.rename', { id: chat.id, title: 'Rollback canary chat' }).catch(() => {});

  // ---------- 1 + 2. two windows on Settings ▸ Labs ----------
  // A second project opened in a NEW window (a project already open in A would only be focused there).
  const pathB = join(DIR, 'projects', 'beta');
  mkdirSync(pathB, { recursive: true });
  const projectB = await host.call('project.create', { path: pathB });
  const placed = await run.main.eval(`__idxWindows.place(${JSON.stringify(projectB.id)}, ${JSON.stringify(first.id)}, 'newWindow')`);
  const second = await until('second window', async () => (await run.main.eval('__idxWindows.list()')).find((w) => w.id === placed?.windowId || w.id !== first.id));
  B = await rendererFor(PORTS, second.id);
  await until('B ready', () => B.eval(`!!window.idx && !!window.__idxTest`));
  for (const W of [A, B]) await W.eval(`window.__idxTest.setState({ view: 'settings', settingsSection: 'labs' }); window.__idx708 = 'same page'; true`);
  const stateIn = (W) => W.eval(`document.querySelector('[data-lab="test.fixture"]')?.dataset.labState ?? null`);
  await until('A lists the test switch', async () => (await stateIn(A)) !== null, 15000);
  await until('B lists the test switch', async () => (await stateIn(B)) !== null, 15000);
  check('1 Settings ▸ Labs lists the test switch at its ship state (Off) in both windows', (await stateIn(A)) === 'off' && (await stateIn(B)) === 'off', [await stateIn(A), await stateIn(B)]);
  const section = await A.eval(`document.querySelector('[data-settings-section="Labs"]')?.innerText ?? ''`);
  check('1 the row says what Limited means before it is chosen', /Limited means only the projects you pick\./.test(section), section);
  await A.eval(`(() => { const row = document.querySelector('[data-lab="test.fixture"]'); const b = row && [...row.querySelectorAll('button')].find((x) => /more/i.test(x.getAttribute('aria-label') ?? '')); if (b) b.click(); })()`);
  const row = await until('lab more', () => A.eval(`(() => { const t = document.querySelector('[data-lab="test.fixture"]')?.innerText ?? ''; return /Nothing\\./.test(t) ? t : null; })()`), 4000).catch(() => null);
  const since = (await host.call('labs.get', {})).features.find((f) => f.id === 'test.fixture')?.since;
  check('1 More says what it writes, and the host still records since which version', /Nothing\./.test(row ?? '') && since === '0.1.56', { row, since });
  await A.shot(join(OUT, 'labs-A.png'));
  const pick = (W, label) => W.eval(`(() => {
    const li = document.querySelector('[data-lab="test.fixture"]');
    if (!li) return false;
    if (${JSON.stringify(label)} === 'Limited') {
      // IDX-1225: the row is a switch plus a "Limited to…" link that only shows once the switch is on, so Limited is reached from On.
      const sw0 = li.querySelector('input[role="switch"]');
      if (sw0 && !sw0.checked) sw0.click();
      const t = [...li.querySelectorAll('button, a')].find((x) => /Limited to/.test(x.textContent || '')); if (!t) return false; t.click(); return true;
    }
    const sw = li.querySelector('input[role="switch"]');
    if (!sw) return false;
    const wantOn = ${JSON.stringify(label)} === 'On';
    if (sw.checked !== wantOn) sw.click();
    return true;
  })()`);
  const t0 = Date.now();
  check('2 the On tab exists in A', await pick(A, 'On'));
  await until('B follows to On', async () => ((await stateIn(B)) === 'on' ? true : null), 5000, 100);
  const took = Date.now() - t0;
  check('2 On in window A shows in window B at once, without a reload', (await stateIn(B)) === 'on' && took < 3000 && (await B.eval('window.__idx708')) === 'same page', { took });
  check('2 the host holds it', (await host.call('labs.get', {})).features.find((f) => f.id === 'test.fixture')?.state === 'on');
  await pick(B, 'Off');
  await until('A follows to Off', async () => ((await stateIn(A)) === 'off' ? true : null), 5000, 100);
  check('2 Off in window B reaches window A, no reload', (await stateIn(A)) === 'off' && (await A.eval('window.__idx708')) === 'same page');

  // ---------- 3. Limited + a project ----------
  await until('Limited link', async () => ((await pick(A, 'Limited')) ? true : null), 5000, 150);
  await until('B Limited', async () => ((await stateIn(B)) === 'limited' ? true : null), 5000, 100);
  const tick = (W) => W.eval(`(() => { const c = document.querySelector('[data-lab="test.fixture"] input[type="checkbox"][aria-label="alpha"]'); if (!c) return null; c.click(); return true; })()`);
  check('3 the project list shows in Limited', (await until('checkbox', () => tick(A), 5000)) === true);
  const checkedIn = (W) => W.eval(`document.querySelector('[data-lab="test.fixture"] input[type="checkbox"][aria-label="alpha"]')?.checked ?? null`);
  await until('B ticked', async () => ((await checkedIn(B)) === true ? true : null), 5000, 100);
  const hostRow = (await host.call('labs.get', {})).features.find((f) => f.id === 'test.fixture');
  check('3 Limited to the ticked project: B shows it ticked and the host agrees', hostRow?.state === 'limited' && hostRow.projects.includes(project.id), hostRow);
  await B.shot(join(OUT, 'labs-B-limited.png'));

  // ---------- 3b. switches that still act on their own; finished rows are not switches ----------
  const ACTING = ['chats.auto-park', 'chats.gemini-terminal'].map((id) => { const f = LABS.features.find((x) => x.id === id); return [id, f.name, f.ships]; });
  const listed = async (id) => A.eval(`document.querySelector(${JSON.stringify(`[data-lab="${id}"]`)})?.dataset.labState ?? null`);
  const hostState = async (id) => (await host.call('labs.get', {})).features.find((f) => f.id === id)?.state ?? null;
  const gone = await A.eval(`(${JSON.stringify([...FINISHED_LABS])}).filter((id) => document.querySelector('[data-lab="' + id + '"]'))`);
  check('3b finished Labs rows are not on the page', gone.length === 0, gone);
  // IDX-1433: chats.gemini-terminal ships On now (config `ships`); each row is checked against its own declared default, never a guessed one.
  for (const [id, name, ships] of ACTING) {
    const st = await listed(id);
    const text = await A.eval(`document.querySelector(${JSON.stringify(`[data-lab="${id}"]`)})?.innerText ?? ''`);
    check(`3b ${name} is listed and ships ${ships}`, st === ships && text.includes(name), { st, text: text.slice(0, 80) });
  }
  const tab = (id, label) => A.eval(`(() => { const li = document.querySelector(${JSON.stringify(`[data-lab="${id}"]`)}); const sw = li?.querySelector('input[role="switch"]'); if (!sw) return false; const wantOn = ${JSON.stringify(label)} === 'On'; if (sw.checked !== wantOn) sw.click(); return true; })()`);
  // Settings is a page in the content area, not a dialog (ticket 1577); a confirm is any dialog.
  const OTHER_DIALOG = `[...document.querySelectorAll('[role="dialog"]')].some((d) => !d.querySelector('[data-settings-page]') && !d.hasAttribute('data-settings-page'))`;
  for (const id of ['chats.gemini-terminal']) {
    check(`3b ${id} On has no confirm`, await tab(id, 'On') && !(await A.eval(OTHER_DIALOG)));
    await until(`${id} on`, async () => ((await hostState(id)) === 'on' ? true : null), 5000, 100);
    check(`3b ${id} Off again, still no confirm`, await tab(id, 'Off') && !(await A.eval(OTHER_DIALOG)));
    await until(`${id} off`, async () => ((await hostState(id)) === 'off' ? true : null), 5000, 100);
  }
  check('3b auto-park On asks before it parks', await tab('chats.auto-park', 'On'));
  const parkAsk = await until('auto-park confirm', () => A.eval(`document.querySelector('[data-auto-park-confirm]')?.dataset.autoParkConfirm ?? null`), 8000);
  check('3b auto-park confirm names a count and the switch is still Off', parkAsk !== null && (await hostState('chats.auto-park')) === 'off', parkAsk);
  await A.eval(`[...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent.trim() === 'Cancel')?.click()`);
  await until('auto-park confirm closed', async () => ((await A.eval(`!!document.querySelector('[data-auto-park-confirm]')`)) ? null : true), 5000);
  check('3b cancelling auto-park leaves it Off', (await hostState('chats.auto-park')) === 'off' && (await listed('chats.auto-park')) === 'off');
  await tab('chats.auto-park', 'On');
  await until('auto-park confirm again', () => A.eval(`!!document.querySelector('[data-auto-park-go]:not([disabled])')`), 8000);
  await A.eval(`document.querySelector('[data-auto-park-go]').click()`);
  await until('auto-park on', async () => ((await hostState('chats.auto-park')) === 'on' ? true : null), 5000, 100);
  check('3b confirming auto-park turns it On', (await hostState('chats.auto-park')) === 'on');
  check('3b auto-park Off needs no second confirm', await tab('chats.auto-park', 'Off') && !(await A.eval(`!!document.querySelector('[data-auto-park-confirm]')`)));
  await until('auto-park off', async () => ((await hostState('chats.auto-park')) === 'off' ? true : null), 5000, 100);
  check('3b auto-park Off is stored and the row follows', (await listed('chats.auto-park')) === 'off');

  // ---------- 4. Install previous version ----------
  for (const f of ['db-marker.json', 'version-schemas.json']) { try { log(f, readFileSync(join(DIR, 'data', f), 'utf8')); } catch (e) { log(f, 'missing'); } }
  // IDX-1433: open Settings the way the app does (a bare setState left the Settings dialog half open and the composer kept the focus).
  await nav.settings(A, 'about');
  const btn = await until('rollback button', () => A.eval(`(() => { const b = document.querySelector('[data-testid="rollback-open"]'); return b ? { text: b.textContent, disabled: b.disabled } : null; })()`), 20000);
  const desc = await A.eval(`document.querySelector('[data-testid="rollback-description"]')?.textContent ?? ''`);
  check(`4 the shipped ROLLBACK.knownSchemas knows the previous release ${PREV} (schema ${PREV_SCHEMA})`, Number.isInteger(PREV_SCHEMA), { PREV, table: Object.keys(ROLLBACK.knownSchemas).at(-1) });
  check(`4 About names the previous release from the feed (${PREV})`, btn.text.includes(PREV) && !btn.disabled && desc.includes(PREV), { btn, desc });

  // ---------- 5. the confirm ----------
  await A.eval(`document.querySelector('[data-testid="rollback-open"]').click()`);
  const dialog = await until('confirm', () => A.eval(`(() => { const d = document.querySelector('[data-testid="rollback-confirm"]'); const box = d?.closest('[role="dialog"]'); return d ? { text: box.innerText, severity: box.dataset.severity, losses: document.querySelector('[data-testid="rollback-losses"]')?.innerText ?? null } : null; })()`), 10000);
  await until('losses counted', () => A.eval(`!!document.querySelector('[data-testid="rollback-losses"]')`), 10000);
  const lost = await A.eval(`document.querySelector('[data-testid="rollback-losses"]').innerText`);
  const text = await A.eval(`document.querySelector('[data-testid="rollback-confirm"]').closest('[role="dialog"]').innerText`);
  check('5 the confirm is a danger dialog that says the backup is put back first', dialog.severity === 'danger' && /cannot open data saved by this version/.test(text) && /puts back the backup/.test(text), dialog);
  check('5 it lists what is lost: the chat made after the backup, by title', /chat(s)? started since then/.test(lost) && /Rollback canary chat|New chat/.test(lost), lost);
  check('5 it names the backup it uses and says the current file is kept', text.includes(BACKUP) && /never deleted/.test(text), text.slice(0, 400));
  // IDX-1433: the dialog moves focus to Cancel when it has finished opening; poll for it instead of reading it in the first frame.
  const focused = await until('Cancel focused', () => A.eval(`(() => { const t = document.activeElement?.textContent ?? ''; return t.trim() === 'Cancel' ? t : null; })()`), 4000, 100).catch(async () => A.eval(`document.activeElement?.outerHTML?.slice(0, 160) ?? ''`));
  check('5 Cancel has the focus (danger dialog)', focused.trim() === 'Cancel', focused);
  await A.shot(join(OUT, 'rollback-confirm.png'));

  // ---------- 6. Cancel ----------
  await A.eval(`[...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent.trim() === 'Cancel').click()`);
  await until('dialog closed', async () => ((await A.eval(`!!document.querySelector('[data-testid="rollback-confirm"]')`)) ? null : true), 5000);
  const files = readdirSync(join(DIR, 'data'));
  check('6 Cancel changes nothing: no idx.db.replaced-*, the backup is still there', !files.some((f) => f.startsWith('idx.db.replaced-')) && readdirSync(BACKUPS).includes(BACKUP), files);
  // IDX-1433: a bare GET / (the updater's base-url probe) is not a download and is not counted.
  check('6 nothing was downloaded: only the Atom list and the yml were asked for', requests.filter((u) => u !== '/').every((u) => u.endsWith('releases.atom') || u.endsWith('latest-mac.yml')) && requests.length >= 2, requests);

  // ---------- 7. a dev build never uses the updater: the guided path ----------
  await A.eval(`document.querySelector('[data-testid="rollback-open"]').click()`);
  await until('confirm again', () => A.eval(`!!document.querySelector('[data-testid="rollback-confirm-button"]:not([disabled])')`), 10000);
  await A.eval(`document.querySelector('[data-testid="rollback-confirm-button"]').click()`);
  const fb = await until('fallback', () => A.eval(`document.querySelector('[data-testid="rollback-fallback"]')?.innerText ?? null`), 5000);
  check('7 dev build: the confirm leads to the DMG + guided restore steps, not the updater', /Install .* by hand/.test(fb) && /Download/.test(fb) && /Restore and quit/.test(fb), fb);
  check('7 still nothing downloaded and the data folder unchanged', requests.every((u) => !/\.(zip|dmg)$/.test(u)) && !readdirSync(join(DIR, 'data')).some((f) => f.startsWith('idx.db.replaced-')), requests);
  await A.shot(join(OUT, 'rollback-fallback.png'));
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  host?.close();
  A?.close?.(); B?.close?.();
  if (run) await run.close();
  feed.close();
}
writeFileSync(join(OUT, 'labs-rollback-check.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
await sleep(0);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);
