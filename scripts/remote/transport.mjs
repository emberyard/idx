// IDX-868: how the code reaches a box, and the check that it arrived intact.
//   snapshot (default): box starts from a prebuilt base (repo at an origin/main commit, node_modules and pnpm store warm);
//                       we upload only a binary patch from that base to the worktree and install only if the lockfile changed.
//   upload (fallback):  we upload the whole packed worktree and install cold.
// Either way the box ends by hashing its tree (`git add -A && git write-tree`) and the run fails unless it equals the tree hash
// computed on this Mac. So a run is always tied to: commit + exact worktree tree hash (+ patch hash), and a stale base cannot slip through.
// No repository credentials ever enter a box on these two paths.

export const CODE = '/work/idx';

/** Shell that hashes the box's tree with the same rules as the Mac's temporary index. */
export const TREE_CMD = `cd ${CODE} && git add -A . >/dev/null 2>&1 && git write-tree`;

function ensureTree(got, want) {
  const t = String(got ?? '').trim().split('\n').at(-1);
  if (t !== want) throw new Error(`the code in the box does not match this worktree (box tree ${t || 'none'}, expected ${want}); refusing to test the wrong code`);
}

export const FANOUT_PORT = 8080;

/**
 * Upload transport. The Mac's upstream link is the bottleneck when every box gets its own copy (6 x 16 MB took 8-42 s each,
 * measured 2026-11-04), so with `fanout` the Mac uploads ONCE to a seed box, which serves the file on one port; the other boxes fetch it
 * inside the datacenter through a signed preview URL (bound to that port, expires in 5 min, revoked once everyone has it; no credential
 * of ours enters a box) and check its sha256. Any box whose fetch fails falls back to a direct upload.
 */
export async function prepareUpload(fleet, rec, payload, { seed = null, fetchFrom = null } = {}) {
  const t = {};
  let t0 = Date.now();
  let got = false;
  if (fetchFrom) {
    try {
      const url = await fetchFrom; // resolves when the seed is serving; rejects if it failed
      const r = await fleet.client.exec(rec.sb, `curl -fsS --retry 3 --retry-delay 1 -o /work/payload.tgz "$IDX_PAYLOAD_URL" && sha256sum /work/payload.tgz | cut -c1-64`, { timeoutSec: 120, env: { IDX_PAYLOAD_URL: url } });
      got = r?.exitCode === 0 && String(r.result).trim().split('\n').at(-1) === payload.sha256;
      t.fetchedFromSeed = got;
    } catch {
      got = false;
    }
    t.fetchMs = Date.now() - t0;
    t0 = Date.now();
  }
  if (!got) {
    await fleet.client.upload(rec.sb, '/work/payload.tgz', payload.bytes);
    t.uploadMs = Date.now() - t0;
  }
  if (seed) await seed(rec); // start serving before this box spends time unpacking and installing
  t0 = Date.now();
  const x = await fleet.exec(rec, `cd ${CODE} && tar -xzf /work/payload.tgz && git init -q && git config user.email box@idx.invalid && git config user.name box && ${TREE_CMD}`, 120);
  if (x.code !== 0) throw new Error(`unpack failed: ${x.out.slice(-400)}`);
  ensureTree(x.out, payload.tree);
  t.unpackMs = Date.now() - t0;
  const inst = await fleet.step(rec, 'install', 'pnpm install --frozen-lockfile', { timeoutSec: 600 });
  t.installMs = inst.ms;
  if (!inst.ok) throw new Error(`install failed:\n${inst.tail}`);
  return t;
}

/** Start a tiny static server for /work/payload.tgz on the seed box and return a signed URL for it. */
export async function servePayload(fleet, rec, { expiresInSeconds = 300 } = {}) {
  const js = `require('http').createServer((q,s)=>{const f='/work/payload.tgz';s.setHeader('content-length',require('fs').statSync(f).size);require('fs').createReadStream(f).pipe(s)}).listen(${FANOUT_PORT})`;
  await fleet.client.createSession(rec.sb, 's-serve');
  await fleet.client.sessionExec(rec.sb, 's-serve', `node -e "${js}" > /work/logs/serve.log 2>&1`);
  const ready = await fleet.exec(rec, `for i in $(seq 1 50); do curl -fsS -o /dev/null http://127.0.0.1:${FANOUT_PORT}/ && exit 0; sleep 0.1; done; exit 1`, 30);
  if (ready.code !== 0) throw new Error('seed box could not serve the payload');
  const s = await fleet.client.signedPreviewUrl(rec.id, FANOUT_PORT, expiresInSeconds);
  fleet.client.secrets.push(s.token); // scrubbed from every log line like the API key
  return { url: s.url, token: s.token };
}

/** Snapshot transport: apply the patch on the warm base, verify the tree, install only when the lockfile moved. */
export async function prepareSnapshot(fleet, rec, payload) {
  const t = {};
  let t0 = Date.now();
  if (payload.rawBytes > 0) await fleet.client.upload(rec.sb, '/work/patch.diff.gz', payload.bytes);
  t.uploadMs = Date.now() - t0;
  t0 = Date.now();
  const apply = payload.rawBytes > 0
    ? `cd ${CODE} && gunzip -f /work/patch.diff.gz && git apply --binary --whitespace=nowarn /work/patch.diff && rm /work/patch.diff && `
    : `cd ${CODE} && `;
  const x = await fleet.exec(rec, `${apply}${TREE_CMD}`, 120);
  if (x.code !== 0) throw new Error(`patch did not apply on the snapshot base: ${x.out.slice(-400)}`);
  ensureTree(x.out, payload.tree);
  t.applyMs = Date.now() - t0;
  if (payload.lockfileChanged) {
    const inst = await fleet.step(rec, 'install', 'pnpm install --frozen-lockfile --prefer-offline', { timeoutSec: 600 });
    t.installMs = inst.ms;
    if (!inst.ok) throw new Error(`install failed:\n${inst.tail}`);
  } else {
    t.installMs = 0;
  }
  return t;
}

/**
 * Pull transports (measured for comparison, not used by default): the box fetches from GitHub over HTTPS with a token passed ONLY in
 * this one request's environment as GIT_CONFIG_* variables (not argv, not disk). Deploy keys would be read-only per repo, but the org
 * has them disabled. `ref` = a branch head, or a hidden refs/idx/check/<run> commit.
 */
export async function preparePull(fleet, rec, { repo, ref, commit, token, tree }) {
  const t = {};
  let t0 = Date.now();
  const cmd = [
    `cd ${CODE} && git init -q && git config user.email box@idx.invalid && git config user.name box`,
    `git fetch -q --no-tags --depth=1 https://github.com/${repo}.git ${ref}`,
    `git checkout -q ${commit} && ${TREE_CMD}`,
  ].join(' && ');
  const env = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader', GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}` };
  const r = await fleet.client.exec(rec.sb, `export PATH=/work/bin:/usr/local/bin:/usr/bin:/bin; ${cmd}`, { timeoutSec: 180, env });
  const out = fleet.scrub(r?.result ?? '');
  if (r?.exitCode !== 0) throw new Error(`fetch failed: ${out.slice(-400)}`);
  if (tree) ensureTree(out, tree);
  t.cloneMs = Date.now() - t0;
  t0 = Date.now();
  const inst = await fleet.step(rec, 'install', 'pnpm install --frozen-lockfile', { timeoutSec: 600 });
  t.installMs = inst.ms;
  if (!inst.ok) throw new Error(`install failed:\n${inst.tail}`);
  return t;
}
