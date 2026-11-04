// IDX-868: the ONE table of defaults for remote runs (check:remote, remote:box, remote:sweep, remote:snapshot, remote:report).
// Anyone can raise a number without touching code: put the same key in the user config file (see `configPath`), or `--set key=value`
// on the command line for one run. `pnpm remote:config --reset` removes the user file (a copy is kept) and you are back on this table.
// Nothing personal lives here: the ledger goes to the OS cache folder, and the API key comes from DAYTONA_API_KEY or a command you name.
import { existsSync, readFileSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { join } from 'node:path';

export const DEFAULTS = Object.freeze({
  // Provider and machine. Daytona caps one container sandbox at 4 vCPU / 8 GiB (measured 2026-11-04); 4 GiB was as fast as 8 for every gate job.
  provider: 'daytona',
  apiUrl: 'https://app.daytona.io/api',
  target: 'us',
  image: 'node:22-bookworm',
  box: { cpu: 4, memoryGiB: 4, diskGiB: 10 },
  runUser: 'node', // tests run as a normal user: root ignores file permissions and breaks a few host tests
  // Live prices, billed per second. Re-read from https://www.daytona.io/pricing and update `ratesCheckedAt` when they change.
  rates: { vcpuHour: 0.0504, memGiBHour: 0.0162, diskGiBHour: 0.000108, freeDiskGiB: 5 },
  ratesCheckedAt: '2026-11-04',
  ratesSource: 'https://www.daytona.io/pricing',
  // How the code reaches the box: 'upload' (packed worktree; measured fastest with fan-out, needs nothing prebuilt) or 'snapshot'
  // (prebuilt base + patch; slower to start: a fresh snapshot is pulled to each runner, measured 2026-11-04).
  transport: 'upload',
  uploadFanout: true, // upload once to the first box; the others fetch it from there inside the datacenter (signed, expiring URL)
  snapshotPrefix: 'idx-gate',
  snapshotKeep: 2,
  // Gate layout: one box for checks/typecheck/build, one for the non-renderer tests, and N renderer shards.
  rendererShards: 4,
  splitTests: true,
  // Guards. Generous on purpose; raise them in the user config.
  maxConcurrentBoxes: 20, // 80 of the 100 vCPU org quota; the rest stays free for experiments
  quotaHeadroomVcpu: 0, // extra vCPU to keep free on top of maxConcurrentBoxes
  queueWaitMaxMin: 30, // how long a run waits for free boxes before it gives up
  runCostCapUsd: 1,
  dailySoftUsd: 10,
  dailyHardUsd: 25, // needs --override-daily-cap to go past
  // Auto-shutdown: TTL = expected duration x ttlFactor, at least ttlMinMinutes. Expected duration = rolling median of the last runs of that purpose.
  ttlFactor: 2.5,
  ttlMinMinutes: 10,
  autoStopMinutes: 10, // a box idle this long stops (and is then deleted)
  expectedSeconds: { gate: 200, only: 120, box: 600, capture: 900, experiment: 900, snapshot: 300 },
  medianWindow: 20,
  // Where things go. Empty = the OS cache folder (see paths()).
  ledgerPath: '',
  runsDir: '',
  // Optional command that prints the API key (plain, or JSON with api_key / api_url / organization_id). Argv list, no shell.
  keyCommand: [],
  // Optional: the shared report kit folder (with build.mjs). Empty = the repo's scripts/report-kit.
  reportKitDir: '',
  // Files never sent to a box, on top of .gitignore: design screenshots and doc media (about 79 MB of the 108 MB tree; no test or
  // build reads them). The 9 images under apps/ stay: the icon, packaging and phone-build tests read them.
  excludeGlobs: ['docs/design/**', ...['png', 'jpg', 'jpeg', 'gif', 'webp', 'icns', 'mp4', 'mov', 'webm', 'pdf'].map((x) => `docs/**/*.${x}`)],
  secretFileGlobs: ['**/.env', '**/.env.*', '**/*.pem', '**/*.key', '**/*.p12', '**/*.p8', '**/id_rsa*', '**/id_ed25519*', '**/.npmrc', '**/.netrc'],
  // Baselines for the report (measured 2026-11-04 on the same commit): GitHub's full PR gate and a full local run on the Mac.
  // GitHub: 443 s on 0d41f55 (4 Nov 2026, 11:03:11 -> 11:10:34 UTC); lane C measured 489 s on f7b07a7 the same morning.
  baselines: { githubGateSeconds: 443, githubMeasuredAt: '2026-11-04', localGateSeconds: null, localGateNote: 'not measured end to end on the Mac yet' },
});

export function cacheRoot() {
  if (process.env.XDG_CACHE_HOME) return join(process.env.XDG_CACHE_HOME, 'idx');
  return platform() === 'darwin' ? join(homedir(), 'Library', 'Caches', 'idx') : join(homedir(), '.cache', 'idx');
}

export function configPath() {
  if (process.env.IDX_REMOTE_CONFIG) return process.env.IDX_REMOTE_CONFIG;
  const base = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  return join(base, 'idx', 'remote.json');
}

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
function merge(a, b) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b ?? {})) out[k] = isObj(v) && isObj(a[k]) ? merge(a[k], v) : v;
  return out;
}

/** Parse `key=value` / `a.b=value` overrides; numbers and booleans are typed. */
export function parseSets(list) {
  const out = {};
  for (const s of list) {
    const i = s.indexOf('=');
    if (i < 1) throw new Error(`--set needs key=value, got "${s}"`);
    const path = s.slice(0, i).split('.');
    let v = s.slice(i + 1);
    if (/^-?\d+(\.\d+)?$/.test(v)) v = Number(v);
    else if (v === 'true' || v === 'false') v = v === 'true';
    let o = out;
    for (const p of path.slice(0, -1)) o = o[p] ??= {};
    o[path.at(-1)] = v;
  }
  return out;
}

/** Defaults < user config file < env < --set. Unknown keys are refused so a typo cannot silently do nothing. */
export function loadConfig({ sets = [], file = configPath(), env = process.env } = {}) {
  let user = {};
  if (existsSync(file)) {
    try { user = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { throw new Error(`cannot read ${file}: ${e.message}`); }
  }
  const fromEnv = {};
  if (env.DAYTONA_API_URL) fromEnv.apiUrl = env.DAYTONA_API_URL;
  if (env.DAYTONA_TARGET) fromEnv.target = env.DAYTONA_TARGET;
  if (env.IDX_REMOTE_LEDGER) fromEnv.ledgerPath = env.IDX_REMOTE_LEDGER;
  const over = parseSets(sets);
  for (const k of [...Object.keys(user), ...Object.keys(over)]) {
    if (k.startsWith('_')) continue; // comments
    if (!(k in DEFAULTS)) throw new Error(`unknown remote setting "${k}" (in ${k in over ? '--set' : file}); known: ${Object.keys(DEFAULTS).join(', ')}`);
  }
  const cfg = merge(merge(merge(DEFAULTS, user), fromEnv), over);
  return { ...cfg, ...paths(cfg), configFile: file, userConfig: existsSync(file) };
}

export function paths(cfg) {
  const root = join(cacheRoot(), 'remote-runs');
  return {
    ledgerPath: cfg.ledgerPath || join(root, 'ledger.jsonl'),
    runsDir: cfg.runsDir || join(root, 'runs'),
  };
}
