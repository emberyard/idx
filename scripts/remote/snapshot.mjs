// IDX-868: the warm base for the snapshot transport, and `pnpm remote:snapshot` (build | list | prune).
// A builder box gets the origin/main tree by UPLOAD (no GitHub credentials anywhere), runs `pnpm install`, commits the tree locally,
// stops, and is captured as a cold container snapshot named idx-gate-<commit12>-<lock8>-<image6>. Run boxes start from it in seconds.
// Refresh rules: a run uses the newest ready snapshot whose lockfile matches the worktree's; if none, or if origin/main moved past it,
// a refresh is built (in the background after a run, or now with --refresh). Correctness never depends on the base being new:
// the patch carries every difference and the box's tree hash must equal the worktree's.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { CODE, TREE_CMD } from './transport.mjs';
import { dockerfile } from './boxes.mjs';
import { stageTree, tarOfTree } from './payload.mjs';
import { gzipSync } from 'node:zlib';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const h = (s, n) => createHash('sha256').update(s).digest('hex').slice(0, n);

export function lockHash(root, rev) {
  try { return h(execFileSync('git', ['-C', root, 'show', `${rev}:pnpm-lock.yaml`], { maxBuffer: 1 << 28 }), 8); } catch { return null; }
}
export const worktreeLockHash = (root, readFile) => h(readFile(`${root}/pnpm-lock.yaml`), 8);
export const imageHash = (cfg) => h(dockerfile(cfg), 6);

export function snapshotName(cfg, commit, lock) {
  return `${cfg.snapshotPrefix}-${commit.slice(0, 12)}-${lock}-${imageHash(cfg)}`;
}

/** Pure: parse a snapshot name back. */
export function parseSnapshotName(cfg, name) {
  const m = new RegExp(`^${cfg.snapshotPrefix}-([0-9a-f]{12})-([0-9a-f]{8})-([0-9a-f]{6})$`).exec(name ?? '');
  return m ? { commit12: m[1], lock: m[2], image: m[3] } : null;
}

/** Pure: pick the base for a run. Prefers origin/main's own snapshot, then the newest with the same lockfile and image. */
export function chooseSnapshot(cfg, snaps, { originMain12, lock }) {
  const ours = snaps
    .map((s) => ({ ...s, meta: parseSnapshotName(cfg, s.name) }))
    .filter((s) => s.meta && s.meta.image === imageHash(cfg) && String(s.state) === 'active')
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const exact = ours.find((s) => s.meta.commit12 === originMain12 && s.meta.lock === lock);
  if (exact) return { snap: exact, fresh: true, lockMatch: true };
  const sameLock = ours.find((s) => s.meta.lock === lock);
  if (sameLock) return { snap: sameLock, fresh: false, lockMatch: true };
  return { snap: ours[0] ?? null, fresh: false, lockMatch: false };
}

/** Build a snapshot of `rev` (default origin/main). Returns { name, buildMs, ... }. The builder box is deleted whatever happens. */
export async function buildSnapshot({ fleet, cfg, root, rev = 'origin/main', log }) {
  const commit = execFileSync('git', ['-C', root, 'rev-parse', rev], { encoding: 'utf8' }).trim();
  const lock = lockHash(root, commit);
  const name = snapshotName(cfg, commit, lock);
  const existing = (await fleet.client.listSnapshots(name)).find((s) => s.name === name);
  if (existing && String(existing.state) === 'active') return { name, reused: true, commit };
  if (existing) await fleet.client.deleteSnapshot(existing.id); // a failed or half-built one
  const t0 = Date.now();
  const { tree } = stageTree(root, cfg, commit);
  const gz = gzipSync(tarOfTree(root, tree), { level: 6 });
  log(`snapshot: building ${name} (base ${commit.slice(0, 12)}, ${(gz.length / 1e6).toFixed(1)} MB)`);
  const rec = await fleet.create({ role: 'snapbuild', purpose: 'snapshot', ttlMinutes: 30, keepWhenStopped: true });
  await fleet.client.upload(rec.sb, '/work/base.tgz', gz);
  const x = await fleet.exec(rec, `cd ${CODE} && tar -xzf /work/base.tgz && rm /work/base.tgz && git init -q && git config user.email box@idx.invalid && git config user.name box && ${TREE_CMD}`, 180);
  if (x.code !== 0 || x.out.trim().split('\n').at(-1) !== tree) throw new Error(`snapshot base unpack failed or tree mismatch: ${x.out.slice(-300)}`);
  const inst = await fleet.step(rec, 'install', 'pnpm install --frozen-lockfile', { timeoutSec: 900 });
  if (!inst.ok) throw new Error(`snapshot install failed:\n${inst.tail}`);
  // Commit the base so `git add -A` in run boxes only stats changed files; warm vitest/tsc caches are not kept (they are not deterministic).
  const c = await fleet.exec(rec, `cd ${CODE} && git commit -q -m base && git status --porcelain | wc -l`, 120);
  if (c.code !== 0) throw new Error(`snapshot commit failed: ${c.out.slice(-300)}`);
  await fleet.client.stopSandbox(rec.id);
  await fleet.client.waitState(rec.id, ['stopped'], 300_000);
  await fleet.client.snapshotFromSandbox(rec.id, name);
  // Wait for the snapshot to become usable.
  const until = Date.now() + 15 * 60_000;
  for (;;) {
    const s = (await fleet.client.listSnapshots(name)).find((x) => x.name === name);
    if (s && String(s.state) === 'active') break;
    if (s && ['error', 'build_failed'].includes(String(s.state))) throw new Error(`snapshot ${name} failed: ${s.errorReason ?? 'no reason'}`);
    if (Date.now() > until) throw new Error(`snapshot ${name} not active after 15 min (state ${s?.state ?? 'missing'})`);
    await sleep(3000);
  }
  return { name, reused: false, commit, lock, buildMs: Date.now() - t0, installMs: inst.ms, bytes: gz.length };
}

/** Keep the newest `cfg.snapshotKeep` of ours; delete older ones by exact id. */
export async function pruneSnapshots(client, cfg, { dryRun = false } = {}) {
  const ours = (await client.listSnapshots(cfg.snapshotPrefix)).filter((s) => parseSnapshotName(cfg, s.name))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const drop = ours.slice(cfg.snapshotKeep);
  for (const s of drop) if (!dryRun) await client.deleteSnapshot(s.id);
  return { kept: ours.slice(0, cfg.snapshotKeep).map((s) => s.name), dropped: drop.map((s) => s.name) };
}
