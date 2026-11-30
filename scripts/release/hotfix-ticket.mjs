#!/usr/bin/env node
// IDX-543: opens a Jira hotfix ticket when the post-publish full regression fails (scripts/release/regression.sh calls this).
//   node scripts/release/hotfix-ticket.mjs --version 0.1.42 --sha <sha> --suites a,b [--log path] [--relates IDX-123] [--dry-run]
// Prints the new key and URL (or the payload with --dry-run). Env: JIRA_SITE (then IDX_JIRA_SITE, default https://only4values.atlassian.net), JIRA_EMAIL (default git user.email),
// JIRA_TOKEN_FILE (default ~/.atlassian-token), JIRA_PROJECT (default IDX), JIRA_ASSIGNEE (account id; default the "Claude Code (AI)" user).
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Pure: the ticket body for a failed full regression. Exported for the test. */
export function buildPayload({ version, sha, suites, logPath, published = true, project = 'IDX', assignee = '712020:1ec6510f-5e11-4d0b-9f55-606520a245b9', priority = 'P1- HIGH' }) {
  const list = suites.length ? suites.map((s) => `live:${s}`).join(', ') : 'unknown suite (see the log)';
  const description = [
    published
      ? `The full live regression failed AFTER v${version} was published (the release gate was green).`
      : `The full live regression failed BEFORE v${version} was published: release/regression is now failure, so promote.sh will not publish it.`,
    '',
    `Commit: ${sha}`,
    `Failed: ${list}`,
    logPath ? `Log on the release Mac: ${logPath}` : '',
    '',
    'What to do:',
    `1. Reproduce: build the commit and run \`scripts/live/live-lock.sh <name> pnpm live:<name>\` for each failed suite.`,
    '2. Real regression: fix forward and cut the next version. Users take an update only through the Restart pill, so nobody is moved without choosing it.',
    '3. If users should stop receiving it right now: `gh release edit v<previous> --repo emberyard/idx-releases --latest` (the feed follows Latest) and mark this one draft.',
    '4. Flaky or stale harness: fix the harness and say so here.',
    '',
    'Opened automatically by scripts/release/regression.sh (IDX-543).',
  ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
  return {
    fields: {
      project: { key: project },
      issuetype: { name: 'Bug' },
      summary: `HOTFIX check: full regression failed on v${version} (${suites.slice(0, 4).map((s) => `live:${s}`).join(', ') || 'see log'}${suites.length > 4 ? `, +${suites.length - 4}` : ''})`,
      description,
      assignee: { accountId: assignee },
      priority: { name: priority },
      timetracking: { originalEstimate: '1h' },
    },
  };
}

function flagValue(argv, i, flag) {
  const v = argv[i];
  if (v === undefined) {
    console.error(`hotfix-ticket: ${flag} needs a value`);
    return undefined;
  }
  return v;
}

export async function main(argv) {
  const o = { suites: [], dry: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--version') {
      const v = flagValue(argv, ++i, '--version');
      if (v === undefined) return 2;
      o.version = v.replace(/^v/, '');
    } else if (a === '--sha') {
      const v = flagValue(argv, ++i, '--sha');
      if (v === undefined) return 2;
      o.sha = v;
    } else if (a === '--suites') {
      const v = flagValue(argv, ++i, '--suites');
      if (v === undefined) return 2;
      o.suites = v.split(',').filter(Boolean);
    } else if (a === '--log') {
      const v = flagValue(argv, ++i, '--log');
      if (v === undefined) return 2;
      o.log = v;
    } else if (a === '--relates') {
      const v = flagValue(argv, ++i, '--relates');
      if (v === undefined) return 2;
      o.relates = v;
    } else if (a === '--unpublished') o.unpublished = true;
    else if (a === '--dry-run') o.dry = true;
    else { console.error(`hotfix-ticket: unknown argument ${a}`); return 2; }
  }
  if (!o.version || !o.sha) { console.error('usage: hotfix-ticket.mjs --version X --sha S --suites a,b [--log path] [--relates IDX-n] [--dry-run]'); return 2; }
  const payload = buildPayload({ version: o.version, sha: o.sha, suites: o.suites, logPath: o.log, published: !o.unpublished, project: process.env.JIRA_PROJECT ?? 'IDX', ...(process.env.JIRA_ASSIGNEE ? { assignee: process.env.JIRA_ASSIGNEE } : {}) });
  if (o.dry) { console.log(JSON.stringify(payload, null, 2)); return 0; }
  const site = process.env.JIRA_SITE ?? process.env.IDX_JIRA_SITE ?? 'https://only4values.atlassian.net';
  const email = process.env.JIRA_EMAIL ?? execFileSync('git', ['config', 'user.email'], { encoding: 'utf8' }).trim();
  let token;
  try { token = readFileSync(process.env.JIRA_TOKEN_FILE ?? join(homedir(), '.atlassian-token'), 'utf8').trim(); } catch { token = ''; }
  if (!token || !email) { console.error('hotfix-ticket: no Jira token/email on this machine: open the ticket by hand (summary above)'); console.error(payload.fields.summary); return 3; }
  const auth = 'Basic ' + Buffer.from(`${email}:${token}`).toString('base64');
  const res = await fetch(`${site}/rest/api/2/issue`, { method: 'POST', headers: { Authorization: auth, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) { console.error(`hotfix-ticket: Jira said ${res.status}: ${JSON.stringify(body).slice(0, 300)}`); return 1; }
  if (o.relates) {
    await fetch(`${site}/rest/api/2/issueLink`, { method: 'POST', headers: { Authorization: auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: { name: 'Relates' }, inwardIssue: { key: body.key }, outwardIssue: { key: o.relates } }) }).catch(() => {});
  }
  console.log(`${body.key} ${site}/browse/${body.key}`);
  return 0;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) process.exit(await main(process.argv.slice(2)));
