#!/usr/bin/env node
// IDX-508: EXPLICIT "Publish to Confluence". Never run by anything else: no script, hook, test or app code calls it.
//   node scripts/report-kit/publish-confluence.mjs <report.html> <pageId> [--send] [--site <https://x.atlassian.net>] [--email <you>]
// Appends a short summary section (title, TL;DR, KPI tiles, a note naming the report file) to the END of an existing page through
// the Atlassian REST API. Dry run by default: prints what it would send and touches no network. `--send` does it.
// The token comes from ~/.atlassian-token: either JSON {"site","email","token"} or the bare token (then pass --site and --email,
// or set ATLASSIAN_SITE / ATLASSIAN_EMAIL). The token is never printed, logged or put in a URL.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Mirror of REPORT_TOOLS.publish in packages/protocol/src/config.ts (a test keeps them equal). */
export const PUBLISH = { tokenFile: '.atlassian-token', maxKpis: 8, maxTldr: 5 };

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const text = (s) => decode(s.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();

/** Reads the summary out of a built report (the kit's own markup). */
export function summaryOf(html) {
  const title = text((html.match(/<title>([\s\S]*?)<\/title>/i) || [, ''])[1]);
  const tldrBlock = (html.match(/<div class="tldr">([\s\S]*?)<\/div>/i) || [, ''])[1];
  const tldr = [...tldrBlock.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => text(m[1])).slice(0, PUBLISH.maxTldr);
  const kpis = [...html.matchAll(/<div class="tile"><div class="k">([\s\S]*?)<\/div><div class="v">([\s\S]*?)<\/div>(?:<div class="d[^"]*">([\s\S]*?)<\/div>)?<\/div>/g)]
    .map((m) => ({ label: text(m[1]), value: text(m[2]), note: m[3] ? text(m[3]) : '' })).slice(0, PUBLISH.maxKpis);
  const time = decode((html.match(/<meta name="report-time" content="([^"]*)"/i) || [, ''])[1]);
  if (!title || !tldr.length) throw new Error('this does not look like a report built with the report kit (no title or TL;DR found)');
  return { title, tldr, kpis, time };
}

/** The section to append, in Confluence storage format. The heading carries the title and time, so the same report is not added twice. */
export function sectionFor(sum, fileName) {
  const heading = `Report summary: ${sum.title}${sum.time ? ` (${sum.time})` : ''}`;
  const kpis = sum.kpis.length
    ? `<table><tbody><tr><th>Measure</th><th>Value</th><th>Note</th></tr>${sum.kpis.map((k) => `<tr><td>${esc(k.label)}</td><td>${esc(k.value)}</td><td>${esc(k.note)}</td></tr>`).join('')}</tbody></table>`
    : '';
  const xhtml = `<h2>${esc(heading)}</h2><ul>${sum.tldr.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>${kpis}<p>Full report: ${esc(fileName)} (kept by the person who built it; this is a summary).</p>`;
  return { heading, xhtml };
}

export function readCredentials(env = process.env, flags = {}, file = join(homedir(), PUBLISH.tokenFile)) {
  let raw;
  try { raw = readFileSync(file, 'utf8').trim(); } catch { throw new Error(`no token file at ~/${PUBLISH.tokenFile}`); }
  let c = {};
  if (raw.startsWith('{')) { try { c = JSON.parse(raw); } catch { throw new Error(`~/${PUBLISH.tokenFile} looks like JSON but does not parse`); } } else c = { token: raw };
  const site = (flags.site || env.ATLASSIAN_SITE || c.site || '').replace(/\/+$/, '');
  const email = flags.email || env.ATLASSIAN_EMAIL || c.email || '';
  const token = c.token || '';
  if (!token) throw new Error(`~/${PUBLISH.tokenFile} has no token`);
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(site)) throw new Error('the Atlassian site must be an https address like https://your-team.atlassian.net (--site, ATLASSIAN_SITE or "site" in the token file)');
  if (!email) throw new Error('the Atlassian email is missing (--email, ATLASSIAN_EMAIL or "email" in the token file)');
  return { site, email, token };
}

const scrub = (msg, secrets) => secrets.filter(Boolean).reduce((m, s) => m.split(s).join('[hidden]'), String(msg));

/**
 * Appends the section to the page. With send=false nothing is read from the network. Returns { sent, lines } where lines is what to print.
 * `fetchImpl` is injectable for tests.
 */
export async function publish({ html, fileName, pageId, send = false, creds, fetchImpl = globalThis.fetch }) {
  if (!/^\d+$/.test(String(pageId))) throw new Error('the page id is the number in the page address, like 123456789');
  const section = sectionFor(summaryOf(html), fileName);
  const url = creds ? `${creds.site}/wiki/rest/api/content/${pageId}` : `https://<your-site>/wiki/rest/api/content/${pageId}`;
  const lines = [
    `page: ${pageId}`,
    `would: GET ${url}?expand=body.storage,version, then PUT it back with this section added at the end`,
    `section heading: ${section.heading}`,
    'section (storage format):',
    section.xhtml,
    'token: used only in the Authorization header, never printed',
  ];
  if (!send) return { sent: false, lines: [...lines, '', 'DRY RUN: nothing was sent. Add --send to publish.'] };
  if (!creds) throw new Error('--send needs credentials');
  const auth = 'Basic ' + Buffer.from(`${creds.email}:${creds.token}`).toString('base64');
  const secrets = [creds.token, auth, Buffer.from(`${creds.email}:${creds.token}`).toString('base64')];
  const headers = { Authorization: auth, Accept: 'application/json', 'Content-Type': 'application/json' };
  try {
    const got = await fetchImpl(`${url}?expand=body.storage,version`, { headers });
    if (!got.ok) throw new Error(`Confluence said ${got.status} when reading the page`);
    const page = await got.json();
    const old = page.body?.storage?.value ?? '';
    if (old.includes(esc(section.heading))) throw new Error('this report is already on the page (same heading); nothing was changed');
    const put = await fetchImpl(url, {
      method: 'PUT', headers,
      body: JSON.stringify({ id: String(pageId), type: page.type || 'page', title: page.title, version: { number: (page.version?.number ?? 0) + 1, message: 'Report summary appended' }, body: { storage: { value: old + section.xhtml, representation: 'storage' } } }),
    });
    if (!put.ok) throw new Error(`Confluence said ${put.status} when saving the page`);
    return { sent: true, lines: [...lines, '', `SENT: appended to page ${pageId}`] };
  } catch (e) {
    throw new Error(scrub(e.message, secrets));
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const take = (flag) => { const i = args.indexOf(flag); if (i < 0) return undefined; const v = args[i + 1]; args.splice(i, 2); return v; };
  const send = args.includes('--send');
  if (send) args.splice(args.indexOf('--send'), 1);
  const site = take('--site');
  const email = take('--email');
  const [report, pageId] = args;
  if (!report || !pageId) { console.error('usage: node scripts/report-kit/publish-confluence.mjs <report.html> <pageId> [--send] [--site <url>] [--email <you>]'); process.exit(2); }
  try {
    const creds = send ? readCredentials(process.env, { site, email }) : undefined;
    const { lines } = await publish({ html: readFileSync(report, 'utf8'), fileName: report.replace(/^.*\//, ''), pageId, send, creds });
    console.log(lines.join('\n'));
  } catch (e) {
    console.error(`publish failed: ${e.message}`);
    process.exit(1);
  }
}
