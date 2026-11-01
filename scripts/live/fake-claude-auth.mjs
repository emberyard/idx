#!/usr/bin/env node
// Fake `claude` for the sign-in check (ticket 274). It mimics only what Settings ▸ Accounts runs:
//   claude --version | claude auth status --json | claude auth login | claude auth logout
// and never talks to any network or opens any browser. Its "login" is a file in CLAUDE_CONFIG_DIR.
// The scenario is read at run time from `<this script's folder>/../auth-control.json`:
//   { "login": "succeed" | "fail", "delayMs": 1500, "statusHangMs": 0, "email": "second@example.com", "statusBroken": false }
// IDX-291: "statusBroken": true makes `auth status` print nothing usable on stdout and exit 3 (stderr says why), like a CLI that crashed.
import { existsSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

const args = process.argv.slice(2);
const control = (() => { try { return JSON.parse(readFileSync(join(dirname(process.argv[1]), '..', 'auth-control.json'), 'utf8')); } catch { return {}; } })();
const dir = process.env.CLAUDE_CONFIG_DIR ?? join(process.env.HOME ?? '/tmp', '.claude');
const file = join(dir, '.fake-auth.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (args[0] === '--version') { console.log('2.1.295 (Claude Code)'); process.exit(0); }
if (args[0] === 'auth' && args[1] === 'status') {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, '.claude.json'), '{}\n'); // the real CLI leaves this behind after a status call
  if (control.statusHangMs) await sleep(control.statusHangMs);
  if (control.statusBroken) { console.error('fake claude: could not read its settings (broken on purpose)'); process.exit(3); }
  if (existsSync(file)) {
    const { email } = JSON.parse(readFileSync(file, 'utf8'));
    console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email, subscriptionType: 'max', configDirectory: dir }, null, 2));
    process.exit(0);
  }
  console.log(JSON.stringify({ loggedIn: false, authMethod: 'none', apiProvider: 'firstParty', configDirectory: dir }, null, 2));
  process.exit(1);
}
if (args[0] === 'auth' && args[1] === 'login') {
  console.log('Opening browser to sign in…');
  console.log('If the browser did not open, visit: https://claude.ai/oauth/authorize?fake=1&state=abc');
  process.stdout.write('Paste code here if prompted > ');
  await sleep(control.delayMs ?? 1500);
  if (control.login === 'fail') { console.log('\nLogin failed: access denied (fake)'); process.exit(1); }
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, JSON.stringify({ email: control.email ?? 'second@example.com' }));
  console.log('\nLogin successful');
  process.exit(0);
}
if (args[0] === 'auth' && args[1] === 'logout') { rmSync(file, { force: true }); console.log('Logged out'); process.exit(0); }
console.error(`fake claude: unsupported ${args.join(' ')}`);
process.exit(2);
