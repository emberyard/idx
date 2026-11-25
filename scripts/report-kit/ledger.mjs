#!/usr/bin/env node
// IDX-767: build the work ledger. Pulls numbers at run time (GitHub pulls, releases, Actions billing; Jira, read-only).
// Writes one HTML file through the report kit. Does not print the Atlassian token.
//   node scripts/report-kit/ledger.mjs [--out <file>] [--stale <older.html>] [--now <ISO>]
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { buildReport } from './build.mjs';

export const WINDOW_DAYS = 14;
export const ACTIONS_ALLOWANCE_USD = 300;
export const JIRA_SITE = process.env.IDX_JIRA_SITE || 'https://only4values.atlassian.net';
export const JIRA_EMAIL = process.env.IDX_JIRA_EMAIL || 'rahul@only4values.com';
export const REPOS = ['emberyard/idx', 'emberyard/idx-releases'];

const DAY = 86_400_000;

export function utcDay(iso) {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  return new Date(t).toISOString().slice(0, 10);
}

/** Inclusive UTC days ending at `end` (ISO date or timestamp). */
export function dayKeys(end, days = WINDOW_DAYS) {
  const endDay = utcDay(end) ?? new Date(end).toISOString().slice(0, 10);
  const start = Date.parse(`${endDay}T00:00:00Z`) - (days - 1) * DAY;
  const out = [];
  for (let i = 0; i < days; i++) out.push(new Date(start + i * DAY).toISOString().slice(0, 10));
  return out;
}

export function countByDay(dates, days) {
  const m = Object.fromEntries(days.map((d) => [d, 0]));
  for (const iso of dates) {
    const d = utcDay(iso);
    if (d && d in m) m[d] += 1;
  }
  return days.map((d) => m[d]);
}

/** Minutes implied by a billing row. Null when the API did not give both amounts. */
export function minutesFromUsage(row) {
  const price = Number(row.pricePerUnit);
  const gross = Number(row.grossAmount);
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(gross) || gross < 0) return null;
  if (row.unitType !== 'minutes') return null;
  return Math.round((gross / price) * 10) / 10;
}

export function sumActions(items) {
  const rows = (items ?? []).filter((r) => r.product === 'Actions');
  let gross = 0;
  let net = 0;
  let minutes = 0;
  let minutesKnown = true;
  const lines = [];
  for (const r of rows) {
    gross += Number(r.grossAmount) || 0;
    net += Number(r.netAmount) || 0;
    if (r.unitType === 'minutes') {
      const m = minutesFromUsage(r);
      if (m == null) minutesKnown = false;
      else minutes += m;
      lines.push({ sku: r.sku, gross: Number(r.grossAmount) || 0, net: Number(r.netAmount) || 0, minutes: m });
    } else {
      lines.push({ sku: r.sku, gross: Number(r.grossAmount) || 0, net: Number(r.netAmount) || 0, minutes: null, unit: r.unitType });
    }
  }
  return {
    gross: round2(gross),
    net: round2(net),
    minutes: minutesKnown ? round1(minutes) : null,
    lines,
    period: null,
  };
}

function round1(n) { return Math.round(n * 10) / 10; }
function round2(n) { return Math.round(n * 100) / 100; }
function money(n) { return `$${round2(n).toFixed(2)}`; }

export function noteCount(body) {
  if (!body || !String(body).trim()) return 0;
  return String(body).split(/\r?\n/).filter((l) => l.trim()).length;
}

/** Latest cloud-credit sentence in the ledger file. Null when the file has no dollar credit line. */
export function cloudCreditLine(text) {
  if (!text) return null;
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (/credit/i.test(lines[i]) && /\$\s?\d/.test(lines[i])) {
      return lines[i].replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, '').replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
    }
  }
  return null;
}

export function markSuperseded(html, newerName) {
  const banner = `<div class="superseded" role="status" style="grid-column:1 / -1;background:#8a4b12;color:#fff;padding:12px 16px;font:14px/1.4 ui-sans-serif,system-ui,sans-serif;">Superseded by ${newerName}. This copy is kept for the record and is no longer the current ledger.</div>`;
  if (html.includes('class="superseded"')) return html;
  if (html.includes('<body>')) return html.replace('<body>', `<body>\n${banner}`);
  if (/<body[^>]*>/.test(html)) return html.replace(/<body[^>]*>/, (m) => `${m}\n${banner}`);
  return `${banner}\n${html}`;
}

function short(s, n = 90) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

/**
 * @param {object} data numbers already fetched
 */
export function buildLedgerSpec(data) {
  const days = data.days;
  const prs = data.prs;
  const releases = data.releases;
  const created = countByDay(data.createdDates, days);
  const done = countByDay(data.doneDates, days);
  const merged = countByDay(prs.map((p) => p.mergedAt), days);
  const actions = data.actions;
  const statuses = [...data.statuses].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const openN = statuses.filter((s) => s.category !== 'done').reduce((n, s) => n + s.count, 0);
  const doneN = statuses.filter((s) => s.category === 'done').reduce((n, s) => n + s.count, 0);
  const createdSum = created.reduce((a, b) => a + b, 0);
  const doneSum = done.reduce((a, b) => a + b, 0);
  const prSum = prs.length;
  const allowanceLeft = round2(ACTIONS_ALLOWANCE_USD - actions.gross);
  const work = data.worklogs;
  const cloud = data.cloudCredit;

  const tldr = [
    `${prSum} pull requests merged in the last ${WINDOW_DAYS} days (${days[0]} to ${days.at(-1)}). ${data.openPrs} pull requests are still open.`,
    `Tickets: ${doneSum} reached Done in the window and ${createdSum} were created. Across the project, ${doneN} are Done and ${openN} are not.`,
    actions.minutes == null
      ? `GitHub Actions this month metered ${money(actions.gross)} gross and ${money(actions.net)} net, against the stated ${money(ACTIONS_ALLOWANCE_USD)} allowance (${money(allowanceLeft)} of that allowance is unused on a gross basis). Minute counts were not on the billing row.`
      : `GitHub Actions this month: ${actions.minutes} minutes, ${money(actions.gross)} gross, ${money(actions.net)} net. That gross figure is ${money(allowanceLeft)} under the stated ${money(ACTIONS_ALLOWANCE_USD)} allowance.`,
  ];
  if (work.totalSeconds > 0) {
    tldr.push(`Jira worklogs in the window sum to ${round1(work.totalSeconds / 3600)} hours.`);
  } else {
    tldr.push('No Jira worklogs were returned for this window, so there is no time distribution.');
  }
  if (cloud) tldr.push(`Cloud credit, from the local cloud ledger: ${short(cloud, 180)}`);

  const kpis = [
    { label: 'PRs merged', value: String(prSum), note: `${WINDOW_DAYS} days`, trend: prSum > 0 ? 'up' : 'flat' },
    { label: 'Open PRs', value: String(data.openPrs), note: 'emberyard/idx' },
    { label: 'Tickets done', value: String(doneSum), note: 'resolved in window', trend: doneSum >= createdSum ? 'up' : 'down', good: doneSum >= createdSum },
    { label: 'Tickets created', value: String(createdSum), note: 'opened in window' },
    { label: 'Still open', value: String(openN), note: `${doneN} Done in Jira` },
    { label: 'Actions gross', value: money(actions.gross), note: `net ${money(actions.net)} · allowance ${money(ACTIONS_ALLOWANCE_USD)}`, good: actions.gross < ACTIONS_ALLOWANCE_USD },
    { label: 'Actions minutes', value: actions.minutes == null ? 'Not reported' : String(actions.minutes), note: actions.period ? actions.period : 'this billing month' },
    { label: 'Releases', value: String(releases.length), note: 'both repos, newest 30' },
  ];

  const sections = [];

  sections.push({
    title: 'Pull requests',
    blocks: [
      {
        type: 'chart', kind: 'line', title: 'Pull requests merged per day', unit: 'PRs',
        source: 'GitHub search of merged pull requests on emberyard/idx, mergedAt', confidence: 'high',
        labels: days.map(labelDay),
        series: [{ name: 'Merged', values: merged }],
      },
      tableBlock('Merged pull requests', 'GitHub API pull request mergedAt and title for emberyard/idx', 'high',
        [
          { key: 'day', label: 'Day' },
          { key: 'n', label: 'Number', type: 'number' },
          { key: 'title', label: 'Title' },
          { key: 'tag', label: 'Tag' },
        ],
        prs
          .slice()
          .sort((a, b) => Date.parse(b.mergedAt) - Date.parse(a.mergedAt))
          .map((p) => ({ day: utcDay(p.mergedAt), n: p.number, title: short(p.title, 100), tag: 'M' }))),
    ],
  });

  sections.push({
    title: 'Releases',
    blocks: [
      releases.length
        ? tableBlock('Releases and note lines', 'GitHub Releases API for emberyard/idx and emberyard/idx-releases', 'high',
          [
            { key: 'repo', label: 'Repo' },
            { key: 'name', label: 'Release' },
            { key: 'day', label: 'Published' },
            { key: 'notes', label: 'Note lines', type: 'number' },
            { key: 'tag', label: 'Tag' },
          ],
          releases.map((r) => ({ repo: r.repo, name: r.name, day: utcDay(r.publishedAt) ?? '', notes: r.notes, tag: 'M' })))
        : { type: 'callout', title: 'Releases', body: 'Not reported. The Releases API returned no releases.' },
    ],
  });

  sections.push({
    title: 'Tickets',
    blocks: [
      {
        type: 'chart', kind: 'line', title: 'Tickets created and done per day',
        source: 'Jira created and resolutiondate for project IDX, last 14 days', confidence: 'high',
        labels: days.map(labelDay),
        series: [
          { name: 'Created', values: created },
          { name: 'Done', values: done },
        ],
      },
      statuses.length
        ? {
          type: 'chart', kind: 'bar', title: 'Issues by status', unit: 'issues',
          source: 'Jira status and status category for every issue in project IDX', confidence: 'high',
          points: statuses.map((s) => ({ label: s.category === 'done' ? `${s.name} (done)` : s.name, value: s.count })),
        }
        : { type: 'callout', title: 'Status counts', body: 'Not reported. Jira did not return issues.' },
    ],
  });

  const timeBlocks = [];
  if (work.totalSeconds > 0) {
    const hours = days.map((d) => round1((work.byDay[d] ?? 0) / 3600));
    timeBlocks.push({
      type: 'chart', kind: 'bar', title: 'Logged hours per day', unit: 'h',
      source: 'Jira worklog updated list, time spent, last 14 days', confidence: 'high',
      points: days.map((d, i) => ({ label: labelDay(d), value: hours[i] })).filter((p) => p.value > 0),
    });
    if (timeBlocks[0].points.length === 0) timeBlocks.pop();
    const people = Object.entries(work.byAuthor).sort((a, b) => b[1] - a[1]);
    if (people.length) {
      timeBlocks.push(tableBlock('Hours by person', 'Jira worklog author display name and time spent', 'high',
        [
          { key: 'who', label: 'Person' },
          { key: 'hours', label: 'Hours', type: 'number' },
          { key: 'tag', label: 'Tag' },
        ],
        people.map(([who, sec]) => ({ who, hours: round1(sec / 3600), tag: 'M' }))));
    }
  } else {
    timeBlocks.push({ type: 'callout', title: 'No worklogs', body: 'Jira returned no worklog updates in this window. Time is not shown as zero hours; it was not logged.' });
  }
  sections.push({ title: 'Time', blocks: timeBlocks });

  const billRows = actions.lines.map((l) => ({
    sku: l.sku,
    unit: l.unit || 'minutes',
    minutes: l.minutes == null ? 'Not reported' : l.minutes,
    gross: money(l.gross),
    net: money(l.net),
    tag: l.minutes == null ? 'M' : 'D',
  }));
  billRows.push({
    sku: 'allowance comparison',
    unit: 'USD',
    minutes: '',
    gross: money(actions.gross),
    net: `${money(allowanceLeft)} under ${money(ACTIONS_ALLOWANCE_USD)}`,
    tag: 'D',
  });
  sections.push({
    title: 'GitHub Actions',
    blocks: [
      { type: 'text', body: `Billing period ${actions.period || 'this month'}. Gross is the metered amount before the included discount. Net is what GitHub says is left to pay. The ${money(ACTIONS_ALLOWANCE_USD)} figure is the allowance named for this report; the API did not return that cap. Minutes are gross divided by the price per minute on each Actions minute row (tag D). Storage is listed and is not counted as minutes.` },
      tableBlock('Actions usage', 'GitHub organization billing usage summary for emberyard', 'high',
        [
          { key: 'sku', label: 'SKU' },
          { key: 'unit', label: 'Unit' },
          { key: 'minutes', label: 'Minutes' },
          { key: 'gross', label: 'Gross' },
          { key: 'net', label: 'Net or remainder' },
          { key: 'tag', label: 'Tag' },
        ],
        billRows),
    ],
  });

  if (cloud) {
    sections.push({
      title: 'Cloud credit',
      blocks: [
        { type: 'callout', title: 'Latest line in the cloud ledger', body: cloud },
        { type: 'text', body: 'This line is copied from the local cloud ledger file. It is not a live balance. Tag D because the file records a reading someone wrote down.' },
      ],
    });
  }

  const items = [
    ...days.map((d, i) => ({ item: `PRs merged ${d}`, value: String(merged[i]), source: 'GitHub mergedAt', tag: 'M' })),
    ...days.map((d, i) => ({ item: `Tickets created ${d}`, value: String(created[i]), source: 'Jira created', tag: 'M' })),
    ...days.map((d, i) => ({ item: `Tickets done ${d}`, value: String(done[i]), source: 'Jira resolutiondate', tag: 'M' })),
    ...statuses.map((s) => ({ item: `Status ${s.name}`, value: String(s.count), source: 'Jira status category ' + s.category, tag: 'M' })),
    { item: 'Actions gross USD', value: money(actions.gross), source: 'GitHub billing usage summary', tag: 'M' },
    { item: 'Actions net USD', value: money(actions.net), source: 'GitHub billing usage summary', tag: 'M' },
    { item: 'Actions minutes', value: actions.minutes == null ? 'Not reported' : String(actions.minutes), source: 'gross divided by price per minute', tag: 'D' },
    { item: 'Allowance left on a gross basis', value: money(allowanceLeft), source: 'stated 300 allowance minus measured gross', tag: 'D' },
  ];
  if (cloud) items.push({ item: 'Cloud credit line', value: short(cloud, 120), source: 'local cloud ledger file', tag: 'D' });

  sections.push({
    title: 'Ledger items',
    blocks: [
      tableBlock('Each figure, with source and tag', 'Same fetches as the charts above. M is measured. D is derived.', 'high',
        [
          { key: 'item', label: 'Item' },
          { key: 'value', label: 'Value' },
          { key: 'source', label: 'Source' },
          { key: 'tag', label: 'Tag' },
        ],
        items),
    ],
  });

  sections.push({
    title: 'What I need from Rahul',
    blocks: [
      { type: 'list', items: data.asks.length ? data.asks : ['Nothing blocking. The next ledger can be rebuilt with the same script.'] },
    ],
  });

  const unknowns = [
    'The $300 Actions allowance is a figure given for this report. The billing API returned gross, net and price, not that cap.',
    'Actions minutes are derived (gross / price per unit) because quantity on each row was empty.',
    work.totalSeconds > 0 ? 'Worklog hours count only worklogs Jira says were updated in the window.' : 'No worklogs came back, so time is omitted rather than shown as zero.',
    data.truncated ? 'The Jira issue list stopped at the page cap. Status counts are partial.' : 'Jira status counts include every issue the search returned.',
    cloud ? 'The cloud credit line is the latest credit sentence in the local ledger, not a fresh Usage-page read.' : 'The cloud ledger had no credit sentence, so that section is absent.',
    data.errors.length ? `Fetch notes: ${data.errors.join(' ')}` : 'No fetch failed.',
  ];

  sections.push({
    title: 'Sources and unknowns',
    blocks: [
      { type: 'list', items: [
        'GitHub: merged pull requests and open pull request count for emberyard/idx; releases for emberyard/idx and emberyard/idx-releases; organization billing usage summary.',
        'Jira REST, read-only, project IDX: created, resolution date, status. Worklogs when the worklog API returned any.',
        'Tag M means the value was counted from a record. Tag D means it was calculated from measured values or copied from a written ledger.',
        ...unknowns,
      ] },
      { type: 'callout', title: 'Unknowns', body: unknowns.join(' ') },
    ],
  });

  return {
    generatedAt: data.generatedAt,
    changed: data.changed,
    title: 'IDX work ledger',
    subtitle: `${days[0]} to ${days.at(-1)} · built ${data.generatedAt}`,
    generated: data.generatedAt,
    tldr,
    kpis,
    sections,
  };
}

function labelDay(iso) { return iso.slice(5); }

function tableBlock(title, source, confidence, columns, rows) {
  if (!rows.length) {
    return { type: 'callout', title, body: 'Not reported. The source returned no rows.' };
  }
  return { type: 'table', title, source, confidence, columns, rows };
}

function ghJson(args) {
  const env = { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', CLICOLOR: '0' };
  const out = execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 64_000_000, env });
  const clean = out.replace(/\u001b\[[0-9;]*m/g, '');
  return JSON.parse(clean);
}

export function fetchMergedPrs(sinceDay) {
  const prs = [];
  let cursor = null;
  for (let page = 0; page < 20; page++) {
    const q = `query($c:String){ search(query:"repo:emberyard/idx is:pr is:merged merged:>=${sinceDay}", type:ISSUE, first:100, after:$c){ issueCount pageInfo{ hasNextPage endCursor } nodes{ ... on PullRequest { number title mergedAt } } } }`;
    const data = ghJson(['api', 'graphql', '-f', `query=${q}`, ...(cursor ? ['-f', `c=${cursor}`] : ['-f', 'c='])]);
    const s = data.data.search;
    for (const n of s.nodes) if (n && n.mergedAt) prs.push({ number: n.number, title: n.title, mergedAt: n.mergedAt });
    if (!s.pageInfo.hasNextPage) return { prs, count: s.issueCount };
    cursor = s.pageInfo.endCursor;
  }
  return { prs, count: prs.length, truncated: true };
}

export function fetchOpenPrCount() {
  const q = 'query{ search(query:"repo:emberyard/idx is:pr is:open", type:ISSUE, first:1){ issueCount } }';
  const data = ghJson(['api', 'graphql', '-f', `query=${q}`]);
  return data.data.search.issueCount;
}

export function fetchReleases() {
  const releases = [];
  for (const repo of REPOS) {
    let page = 1;
    for (;;) {
      let batch;
      try {
        batch = ghJson(['api', `repos/${repo}/releases?per_page=100&page=${page}`]);
      } catch {
        break;
      }
      if (!Array.isArray(batch) || batch.length === 0) break;
      for (const r of batch) {
        releases.push({
          repo: repo.split('/')[1],
          name: r.tag_name || r.name || 'untagged',
          publishedAt: r.published_at || r.created_at,
          notes: noteCount(r.body),
        });
      }
      if (batch.length < 100 || releases.length > 200) break;
      page += 1;
    }
  }
  releases.sort((a, b) => Date.parse(b.publishedAt || 0) - Date.parse(a.publishedAt || 0));
  return releases.slice(0, 30);
}

export function fetchBilling() {
  const raw = ghJson(['api', '/organizations/emberyard/settings/billing/usage/summary']);
  const actions = sumActions(raw.usageItems);
  const p = raw.timePeriod;
  actions.period = p && p.year ? `${p.year}-${String(p.month).padStart(2, '0')}` : '';
  return actions;
}

function jiraAuth() {
  const token = readFileSync(join(homedir(), '.atlassian-token'), 'utf8').replace(/\s+/g, '');
  return 'Basic ' + Buffer.from(`${JIRA_EMAIL}:${token}`).toString('base64');
}

async function jiraGet(path) {
  const res = await fetch(`${JIRA_SITE}${path}`, { headers: { Authorization: jiraAuth(), Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Jira ${path.split('?')[0]} HTTP ${res.status}`);
  return res.json();
}

async function jiraSearch(jql, fields) {
  const issues = [];
  let token = '';
  for (let page = 0; page < 40; page++) {
    const q = new URLSearchParams({ jql, maxResults: '100', fields: fields.join(',') });
    if (token) q.set('nextPageToken', token);
    const data = await jiraGet(`/rest/api/3/search/jql?${q}`);
    for (const issue of data.issues ?? []) issues.push(issue);
    if (data.isLast || !data.nextPageToken) return { issues, truncated: false };
    token = data.nextPageToken;
  }
  return { issues, truncated: true };
}

export async function fetchJira(sinceDay) {
  const created = await jiraSearch(`project = IDX AND created >= "${sinceDay}" ORDER BY created ASC`, ['created', 'status']);
  const done = await jiraSearch(`project = IDX AND statusCategory = Done AND resolved >= "${sinceDay}" ORDER BY resolved ASC`, ['resolutiondate', 'status']);
  const all = await jiraSearch('project = IDX ORDER BY key ASC', ['status']);
  const statuses = new Map();
  for (const issue of all.issues) {
    const st = issue.fields?.status;
    const name = st?.name || 'Unknown';
    const category = st?.statusCategory?.key || 'unknown';
    const row = statuses.get(name) ?? { name, category, count: 0 };
    row.count += 1;
    statuses.set(name, row);
  }
  return {
    createdDates: created.issues.map((i) => i.fields?.created).filter(Boolean),
    doneDates: done.issues.map((i) => i.fields?.resolutiondate).filter(Boolean),
    statuses: [...statuses.values()],
    truncated: created.truncated || done.truncated || all.truncated,
  };
}

export async function fetchWorklogs(sinceMs) {
  const byDay = {};
  const byAuthor = {};
  let totalSeconds = 0;
  let since = sinceMs;
  const seen = new Set();
  for (let page = 0; page < 20; page++) {
    const data = await jiraGet(`/rest/api/3/worklog/updated?since=${since}`);
    const ids = (data.values ?? []).map((v) => v.worklogId).filter((id) => !seen.has(id));
    for (const id of ids) seen.add(id);
    if (ids.length) {
      const res = await fetch(`${JIRA_SITE}/rest/api/3/worklog/list`, {
        method: 'POST',
        headers: { Authorization: jiraAuth(), Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      });
      if (!res.ok) throw new Error(`Jira worklog list HTTP ${res.status}`);
      const listed = await res.json();
      const rows = Array.isArray(listed) ? listed : (listed.worklogs ?? []);
      for (const w of rows) {
        const started = w.started || w.updated;
        const day = utcDay(started);
        const sec = Number(w.timeSpentSeconds) || 0;
        if (!day || Date.parse(started) < sinceMs) continue;
        byDay[day] = (byDay[day] ?? 0) + sec;
        const who = w.author?.displayName || w.updateAuthor?.displayName || 'Unknown';
        byAuthor[who] = (byAuthor[who] ?? 0) + sec;
        totalSeconds += sec;
      }
    }
    if (data.until == null || data.lastPage || !data.nextPage) break;
    since = data.until;
  }
  return { byDay, byAuthor, totalSeconds };
}

function readCloud() {
  const p = join(homedir(), 'Library/Caches/rahul-reset/idx/cloud-briefs/CLOUD-LEDGER.md');
  if (!existsSync(p)) return null;
  return cloudCreditLine(readFileSync(p, 'utf8'));
}

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

export async function collect(nowIso) {
  const days = dayKeys(nowIso, WINDOW_DAYS);
  const sinceDay = days[0];
  const errors = [];
  const merged = fetchMergedPrs(sinceDay);
  const openPrs = fetchOpenPrCount();
  const releases = fetchReleases();
  const actions = fetchBilling();
  let jira;
  try { jira = await fetchJira(sinceDay); }
  catch (e) { errors.push(e instanceof Error ? e.message : 'Jira search failed'); jira = { createdDates: [], doneDates: [], statuses: [], truncated: false }; }
  let worklogs = { byDay: {}, byAuthor: {}, totalSeconds: 0 };
  try { worklogs = await fetchWorklogs(Date.parse(`${sinceDay}T00:00:00Z`)); }
  catch (e) { errors.push(e instanceof Error ? e.message : 'Jira worklog failed'); }
  const asks = [];
  if (actions.minutes == null) asks.push('Confirm whether Actions minutes should stay derived from price, or point at a usage export that includes quantity.');
  if (!readCloud()) asks.push('If a current cloud-credit balance should be on the next ledger, add one dated credit line to the cloud ledger file.');
  if (worklogs.totalSeconds === 0) asks.push('Worklogs are empty. Say if time should keep coming from Jira, or from somewhere else.');
  return {
    generatedAt: nowIso,
    changed: `Fresh ledger for ${sinceDay} to ${days.at(-1)} from GitHub and Jira at build time.`,
    days,
    prs: merged.prs.filter((p) => {
      const d = utcDay(p.mergedAt);
      return d && d >= sinceDay && d <= days.at(-1);
    }),
    openPrs,
    releases,
    actions,
    createdDates: jira.createdDates,
    doneDates: jira.doneDates,
    statuses: jira.statuses,
    truncated: jira.truncated || Boolean(merged.truncated),
    worklogs,
    cloudCredit: readCloud(),
    errors,
    asks,
  };
}

async function main() {
  const nowIso = arg('--now', new Date().toISOString());
  const out = arg('--out', join(homedir(), 'Library/Caches/rahul-reset/idx/research/work-ledger-2026-11-02.html'));
  const stale = arg('--stale', join(homedir(), 'Library/Caches/rahul-reset/idx/research/work-ledger-2026-11-01.html'));
  const data = await collect(nowIso);
  const spec = buildLedgerSpec(data);
  const html = buildReport(spec);
  writeFileSync(out, html);
  if (existsSync(stale)) {
    const newer = out.split('/').pop();
    const before = readFileSync(stale, 'utf8');
    const after = markSuperseded(before, newer);
    if (after !== before) writeFileSync(stale, after);
  }
  console.log(`wrote ${out} (${html.length} bytes)`);
  console.log(`prs ${data.prs.length} openPrs ${data.openPrs} releases ${data.releases.length} created ${data.createdDates.length} done ${data.doneDates.length} statuses ${data.statuses.length} worklogHours ${round1(data.worklogs.totalSeconds / 3600)} actionsGross ${data.actions.gross}`);
  if (data.errors.length) console.log(`errors ${data.errors.join(' | ')}`);
}

if (process.argv[1] && basename(process.argv[1]) === 'ledger.mjs') {
  main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
}
