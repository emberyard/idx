#!/usr/bin/env node
// IDX-1113: the IDX Nightly iPhone app's update key and address, made once on the owner's Mac.
//
//   node apps/mobile/scripts/nightly-keys.mjs [--url <manifest url>] [--dir <keys dir>] [--print]
//
// Keys dir (default ~/.config/idx-nightly/phone-update, or IDX_NIGHTLY_KEYS_DIR): private-key.pem (0600, never leaves this
// Mac), public-key.pem, certificate.pem (self-signed, built into the Nightly app; a bundle signed by any other key is
// refused by the phone) and config.json {updateUrl}. An existing key is kept: making a new one means every installed
// Nightly app needs a new binary. --url changes only the address (it is built into the app too, so it needs a new binary).
// Default address: this Mac's Bonjour name on home Wi-Fi, the Nightly host's phone port: http://<name>.local:47625/nightly/phone/manifest
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const dir = resolve(opt('--dir') ?? process.env.IDX_NIGHTLY_KEYS_DIR ?? join(homedir(), '.config/idx-nightly/phone-update'));
const PORT = 47625; // PHONE_UPDATES.nightlyPort
const log = (m) => console.log(`[nightly-keys] ${m}`);

mkdirSync(dir, { recursive: true, mode: 0o700 });
chmodSync(dir, 0o700);
const key = join(dir, 'private-key.pem');
const cert = join(dir, 'certificate.pem');
if (!existsSync(key) || !existsSync(cert)) {
  log(`making a new signing key in ${dir}`);
  execFileSync(process.execPath, [join(app, 'node_modules/expo-updates/bin/cli.js'), 'codesigning:generate',
    '--key-output-directory', dir, '--certificate-output-directory', dir,
    '--certificate-validity-duration-years', '10', '--certificate-common-name', 'IDX Nightly (this Mac)'], { cwd: app, stdio: 'inherit' });
}
chmodSync(key, 0o600);

const cfgFile = join(dir, 'config.json');
const cfg = existsSync(cfgFile) ? JSON.parse(readFileSync(cfgFile, 'utf8')) : {};
const given = opt('--url');
if (given) cfg.updateUrl = given;
if (!cfg.updateUrl) {
  let name = 'localhost';
  try { name = execFileSync('scutil', ['--get', 'LocalHostName'], { encoding: 'utf8' }).trim(); } catch { /* keep localhost */ }
  cfg.updateUrl = `http://${name}.local:${PORT}/nightly/phone/manifest`;
}
writeFileSync(cfgFile, `${JSON.stringify(cfg, null, 2)}\n`);
log(`update address: ${cfg.updateUrl}`);
log(`certificate: ${cert}`);
if (args.includes('--print')) console.log(JSON.stringify({ dir, ...cfg }));
