#!/usr/bin/env node
// IDX-233: pinned vs latest versions of the CLIs IDX drives. Read-only, no tokens, no sign-in: only public registry reads
// (npm registry + the Antigravity CLI GitHub releases). Run it as a step of the release checklist (docs/DEVELOPING.md "Release").
//
//   pnpm check:harness-versions            print the table (exit 0 even when something is newer)
//   pnpm check:harness-versions --strict   exit 1 when a latest stable release is newer than what IDX is verified against
//   GITHUB_TOKEN=... raises the GitHub API rate limit (not needed for one run)
//
// Pinned values: Agent SDK = packages/adapter-claude/package.json; Claude Code range and agy = HARNESS_VERIFIED and Gemini
// range = GEMINI_CLI.verified in packages/protocol/src/config.ts. A newer release is a prompt to re-verify (gate + live
// harnesses with the fake drivers), never a reason to bump blindly. A release younger than a day is also flagged: pnpm's
// minimumReleaseAge refuses to install it.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(`${root}${p}`, 'utf8');
const strict = process.argv.includes('--strict');
const config = read('packages/protocol/src/config.ts');
const grab = (re, what) => { const m = re.exec(config); if (!m) throw new Error(`cannot find ${what} in packages/protocol/src/config.ts`); return m; };

const sdkPin = JSON.parse(read('packages/adapter-claude/package.json')).dependencies['@anthropic-ai/claude-agent-sdk'];
const cc = grab(/claudeCode:\s*\{\s*min:\s*'([^']+)',\s*max:\s*'([^']+)'/, 'HARNESS_VERIFIED.claudeCode');
const gem = grab(/verified:\s*\{\s*min:\s*'([^']+)',\s*max:\s*'([^']+)'\s*\}/, 'GEMINI_CLI.verified');
const agyPin = grab(/\n\s*agy:\s*'([^']+)',/, 'HARNESS_VERIFIED.agy')[1];

const num = (v) => { const m = /^(\d+)\.(\d+)\.(\d+)/.exec(v ?? ''); return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null; };
const cmp = (a, b) => { const x = num(a), y = num(b); if (!x || !y) return 0; for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1; return 0; };

async function getJson(url) {
  const headers = { accept: 'application/json', 'user-agent': 'idx-check-harness-versions' };
  if (url.includes('api.github.com') && process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}
const npm = async (name) => {
  const d = await getJson(`https://registry.npmjs.org/${name}`);
  return { tags: d['dist-tags'], time: d.time };
};
const ageHours = (iso) => (iso ? (Date.now() - Date.parse(iso)) / 3_600_000 : undefined);
const ageText = (iso) => { const h = ageHours(iso); return h === undefined ? '?' : h < 48 ? `${Math.round(h)}h old` : `${Math.round(h / 24)}d old`; };
const local = (bin, args = ['--version']) => {
  try { return /\d+\.\d+\.\d+\S*/.exec(execFileSync(bin, args, { encoding: 'utf8', timeout: 8000, stdio: ['ignore', 'pipe', 'ignore'] }))?.[0] ?? '-'; } catch { return '-'; }
};

const rows = [];
const problems = [];
async function row(label, pinned, installed, fn) {
  try { rows.push({ label, pinned, installed, ...(await fn()) }); } catch (e) { rows.push({ label, pinned, installed, latest: '?', other: String(e.message ?? e), status: 'lookup failed' }); problems.push(label); }
}

await row('Claude Code CLI', `${cc[1]} to ${cc[2]}`, local('claude'), async () => {
  const { tags, time } = await npm('@anthropic-ai/claude-code');
  const stable = tags.stable ?? tags.latest;
  const status = cmp(stable, cc[2]) > 0 ? 'NEWER than verified' : cmp(tags.latest, cc[2]) > 0 ? 'ok (latest channel ahead)' : 'ok';
  return { latest: `${stable} stable`, other: `latest ${tags.latest} (${ageText(time[tags.latest])}), next ${tags.next ?? '-'}`, status };
});
await row('Claude Agent SDK (TS)', sdkPin, '-', async () => {
  const { tags, time } = await npm('@anthropic-ai/claude-agent-sdk');
  const newer = cmp(tags.latest, sdkPin) > 0;
  const h = ageHours(time[tags.latest]);
  return { latest: tags.latest, other: ageText(time[tags.latest]), status: newer ? (h !== undefined && h < 24 ? 'NEWER, under 1 day old (pnpm will refuse it)' : 'NEWER than pinned') : 'ok' };
});
await row('Gemini CLI', `${gem[1]} to ${gem[2]}`, local('gemini'), async () => {
  const { tags, time } = await npm('@google/gemini-cli');
  return { latest: `${tags.latest} stable`, other: `preview ${tags.preview} (${ageText(time[tags.preview])}), nightly ${tags.nightly}`, status: cmp(tags.latest, gem[2]) > 0 ? 'NEWER than verified' : cmp(tags.preview, gem[2]) > 0 ? 'ok (preview ahead)' : 'ok' };
});
await row('Antigravity CLI (agy)', agyPin, local('agy'), async () => {
  const rel = await getJson('https://api.github.com/repos/google-antigravity/antigravity-cli/releases/latest');
  const latest = String(rel.tag_name).replace(/^v/, '');
  return { latest, other: ageText(rel.published_at), status: cmp(latest, agyPin) > 0 ? 'NEWER than verified' : 'ok' };
});

const cols = [['Tool', 'label'], ['IDX verified / pinned', 'pinned'], ['Installed here', 'installed'], ['Latest', 'latest'], ['Also', 'other'], ['Status', 'status']];
const width = cols.map(([h, k]) => Math.max(h.length, ...rows.map((r) => String(r[k] ?? '').length)));
const line = (cells) => cells.map((c, i) => String(c).padEnd(width[i])).join('  ');
console.log(`IDX harness versions, checked ${new Date().toISOString().slice(0, 16)}Z`);
console.log(line(cols.map(([h]) => h)));
console.log(line(width.map((w) => '-'.repeat(w))));
for (const r of rows) console.log(line(cols.map(([, k]) => r[k] ?? '')));
const newer = rows.filter((r) => /NEWER/.test(r.status));
console.log(newer.length ? `\n${newer.length} newer than verified: re-run the gate and the live harnesses before bumping (see docs/DEVELOPING.md Release).` : '\nAll verified ranges cover the latest stable releases.');
if (problems.length) console.log(`Lookup failed for: ${problems.join(', ')} (offline or rate limited).`);
if (strict && (newer.length || problems.length)) process.exit(1);
