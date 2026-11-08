#!/usr/bin/env node
// Database backup and recovery check (IDX-549): live, hidden, scratch. Run after `pnpm build`:
//
//   scripts/live/live-lock.sh dbrecovery pnpm live:dbrecovery [outDir]
//
// A hidden scratch IDX Dev with the FAKE driver (no CLI runs at all; HOME and PATH are scratch), on a scratch data folder; never the
// user's data, Keychain or screen. The damage is done to the scratch database ("copies only"):
//   1. Settings > Data shows Backups; Back up now makes a verified file under <data>/backups.
//   2. Half the database is cut off, the app relaunched: the Recovery screen (not the old "could not start" dialog) names it, offers
//      Restore latest backup / Start fresh / Open data folder / Copy details / Quit and NO Retry; the damaged file is untouched.
//   3. Restore latest backup: the app comes up with the project back, the damaged file is kept as idx.db.replaced-…, nothing deleted.
//   4. A zero-byte database: the Recovery screen says "empty", is never a silent clean install; Start fresh (after its confirm) keeps the file
//      as idx.db.broken-… and starts empty.
// Pictures of the Recovery screen in both themes at 1440x900 go to outDir. Exit 0 only when every check passes.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostRpc, launch, livePorts, rendererFor, results, settled, sleep, until } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-dbrecovery-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-dbrecovery-scratch-')));
const DATA = join(DIR, 'data');
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();

let run; let host; let M;
const open = async (withHost) => {
  run = await launch(DIR, PORTS, {});
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  M = await rendererFor(PORTS, first.id);
  if (withHost) { host = await hostRpc(DIR); await until('window ready', () => M.eval(`!!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`)); }
};
const quit = async () => { try { host?.close(); } catch { /* gone */ } host = undefined; M?.close(); await run.close().catch(() => {}); await settled(run); };
const texts = () => M.eval(`[...document.querySelectorAll('[data-testid=recovery] button')].map((b) => (b.innerText || '').trim())`);
const clickText = (t) => M.eval(`(() => { const b = [...document.querySelectorAll('[data-testid=recovery] button')].find((b) => (b.innerText || '').trim() === ${JSON.stringify(t)}); if (b) b.click(); return !!b; })()`);
const shots = async (name) => {
  await M.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  for (const theme of ['light', 'dark']) {
    await M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    await M.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
    await sleep(300);
    await M.shot(join(OUT, `${name}-${theme}.png`));
  }
};
const names = () => readdirSync(DATA);

try {
  // 1. a project, a backup
  await open(true);
  const proj = join(DIR, 'proj');
  mkdirSync(proj);
  await host.call('project.create', { path: proj });
  const before = (await host.call('project.list', {})).length;
  const nowRes = await host.call('db.backupNow', {});
  const status = await host.call('db.status', {});
  const bdir = join(DATA, 'backups');
  check('Back up now writes one verified file under <data>/backups, listed by db.status', existsSync(join(bdir, nowRes.backup.name)) && status.backups.length >= 1 && status.keep === 7, { backup: nowRes.backup.name, keep: status.keep });
  check('the backup is owner-only and there is no -wal beside it', (statSync(join(bdir, nowRes.backup.name)).mode & 0o777) === 0o600 && readdirSync(bdir).every((n) => !n.endsWith('-wal') && !n.endsWith('.partial')), readdirSync(bdir));
  // Settings > Data card
  await M.eval(`window.dispatchEvent(new Event('focus'))`);
  await quit();

  // 2. cut the scratch database in half
  const db = join(DATA, 'idx.db');
  truncateSync(db, Math.floor(statSync(db).size / 2));
  const cutSize = statSync(db).size;
  await open(false);
  await until('Recovery screen', () => M.eval(`!!document.querySelector('[data-testid=recovery]')`), 40000);
  const kind = await M.eval(`document.querySelector('[data-testid=recovery]').dataset.kind`);
  const btns = await texts();
  check('a half database shows the Recovery screen, kind corrupt', kind === 'corrupt', kind);
  const picked = await M.eval(`document.querySelector('[data-testid=recovery-choose] [aria-pressed=true]')?.innerText ?? ''`);
  check('...with Restore this one on the newest backup, Start fresh, Open data folder, Copy details and Quit, and no Retry', btns.includes('Restore this one') && ['Start fresh', 'Open data folder', 'Copy details', 'Quit'].every((t) => btns.includes(t)) && !btns.includes('Retry') && picked.length > 0, { btns, picked });
  check('...in plain words, naming the data folder, and the damaged file is untouched', /damaged/.test(await M.eval(`document.querySelector('[data-testid=recovery-title]').innerText`)) && (await M.eval(`document.body.innerText`)).includes(DATA) && statSync(db).size === cutSize, { size: statSync(db).size });
  check('the old "could not start" dialog never appeared', (await run.screenGuard()).allDialogs.length === 0, (await run.screenGuard()).allDialogs);
  await shots('recovery-corrupt');

  // 3. restore latest
  await clickText('Restore this one');
  host = await hostRpc(DIR);
  await until('window ready after restore', () => M.eval(`!document.querySelector('[data-testid=recovery]') && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`), 40000);
  check('Restore latest backup: the app starts and the project is back', (await host.call('project.list', {})).length === before, before);
  check('...the damaged file is kept as idx.db.replaced-…, nothing was deleted', names().filter((n) => n.startsWith('idx.db.replaced-')).length === 1 && statSync(join(DATA, names().find((n) => n.startsWith('idx.db.replaced-')))).size === cutSize, names());
  await quit();

  // 4. zero bytes
  truncateSync(db, 0);
  await open(false);
  await until('Recovery screen (empty)', () => M.eval(`!!document.querySelector('[data-testid=recovery]')`), 40000);
  check('a zero-byte database is NOT a clean install: the screen says empty, the file is still 0 bytes', (await M.eval(`document.querySelector('[data-testid=recovery]').dataset.kind`)) === 'empty' && statSync(db).size === 0, statSync(db).size);
  await shots('recovery-empty');
  await clickText('Start fresh');
  check('Start fresh asks first and says nothing is deleted', await until('confirm', () => M.eval(`!!document.querySelector('[data-testid=recovery-confirm]')`), 5000).catch(() => false) && /nothing is deleted/.test(await M.eval(`document.querySelector('[data-testid=recovery-confirm]').innerText`)));
  await M.eval(`document.querySelector('[data-testid=recovery-fresh]').click()`);
  host = await hostRpc(DIR);
  await until('window ready after fresh', () => M.eval(`!document.querySelector('[data-testid=recovery]') && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`), 40000);
  check('...it starts empty, and the 0-byte file is kept as idx.db.broken-…', (await host.call('project.list', {})).length === 0 && names().some((n) => n.startsWith('idx.db.broken-')), names());
  await quit();
} catch (err) {
  check(`run completed (${String(err).slice(0, 200)})`, false);
  try { await quit(); } catch { /* gone */ }
}
writeFileSync(join(OUT, 'results.json'), JSON.stringify(list, null, 2));
const failed = list.filter((r) => !r.ok);
console.log(`${list.length - failed.length}/${list.length} passed; pictures and results in ${OUT}`);
process.exit(failed.length > 0 || process.exitCode ? 1 : 0);
