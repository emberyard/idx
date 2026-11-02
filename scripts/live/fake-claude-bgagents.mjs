#!/usr/bin/env node
// A fake `claude` for the Background agents live check (IDX-236). SHAPE UNVERIFIED: shaped from the agent-view docs (claude agents, claude --bg),
// not from a real capture; compare it with a real `claude agents --json` once Rahul has one (docs/DEVELOPING.md "Background agents").
// It never signs in and never calls a model. It REFUSES a wrong shape on purpose (exit 2, a message on stderr):
//   claude --version                  -> the version line
//   claude auth status --json         -> signed in (pre-flight)
//   claude agents --json              -> the list in $FAKE_BGAGENTS_STATE (a JSON file: { "agents": [...] }); `agents` without --json is refused
//   claude stop <id>                  -> marks that agent stopped in the state file; one plain id argument only; an unknown or finished id exits 1
//   claude logs <id>                  -> prints state.logs[id] (a string) or the agent's last_line; one plain id only
//   claude attach <id>                -> prints one line and waits briefly (the terminal tab the view opens)
// Every call is appended to $FAKE_CLAUDE_LOG as { argv }.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';

const argv = process.argv.slice(2);
if (process.env.FAKE_CLAUDE_LOG) appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ t: Date.now(), argv }) + '\n');
const refuse = (msg, code = 2) => { process.stderr.write(`fake claude: ${msg}\n`); process.exit(code); };
const STATE = process.env.FAKE_BGAGENTS_STATE;
const read = () => JSON.parse(readFileSync(STATE, 'utf8'));
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

if (argv.includes('--version')) { process.stdout.write('2.1.295 (Claude Code)\n'); process.exit(0); }
if (argv[0] === 'auth') { process.stdout.write(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'fake@example.invalid' }) + '\n'); process.exit(0); }
if (!STATE) refuse('FAKE_BGAGENTS_STATE is not set');

if (argv[0] === 'agents') {
  if (argv.length !== 2 || argv[1] !== '--json') refuse(`agents takes exactly --json here, got ${JSON.stringify(argv.slice(1))}`);
  process.stdout.write(JSON.stringify(read()) + '\n');
  process.exit(0);
}
if (argv[0] === 'stop') {
  if (argv.length !== 2 || !ID.test(argv[1])) refuse(`stop takes exactly one plain id, got ${JSON.stringify(argv.slice(1))}`);
  const s = read();
  const a = s.agents.find((x) => x.id === argv[1]);
  if (!a || !['running', 'waiting'].includes(a.status)) refuse(`no running agent ${argv[1]}`, 1);
  a.status = 'stopped';
  writeFileSync(STATE, JSON.stringify(s));
  process.exit(0);
}
if (argv[0] === 'logs') {
  if (argv.length !== 2 || !ID.test(argv[1])) refuse(`logs takes exactly one plain id, got ${JSON.stringify(argv.slice(1))}`);
  const s = read();
  const a = s.agents.find((x) => x.id === argv[1]);
  if (!a) refuse(`no agent ${argv[1]}`, 1);
  const body = s.logs?.[argv[1]];
  if (body !== undefined && typeof body !== 'string') refuse(`logs for ${argv[1]} is not a string`);
  const text = typeof body === 'string' ? body : (typeof a.last_line === 'string' ? a.last_line : '');
  process.stdout.write(text.endsWith('\n') ? text : `${text}\n`);
  process.exit(0);
}
if (argv[0] === 'attach') {
  if (argv.length !== 2 || !ID.test(argv[1])) refuse(`attach takes exactly one plain id, got ${JSON.stringify(argv.slice(1))}`);
  process.stdout.write(`attached to ${argv[1]}\n`);
  setTimeout(() => process.exit(0), 5000);
} else {
  refuse(`unsupported arguments ${JSON.stringify(argv)}`);
}
