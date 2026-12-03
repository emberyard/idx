// IDX-1623: the OVHcloud Public Cloud client behind `--provider ovh`. It offers the same small surface the Daytona client offers
// (createSandbox, listSandboxes, deleteSandbox, usage, exec, sessions, upload, download), so Fleet, check:remote, remote:box and
// remote:sweep need no second code path for the steps themselves. An OVH box is a plain instance reached over SSH:
//   - API shapes were read from the live schema (https://ca.api.ovh.com/1.0/cloud.json, 2026-12-03): POST /cloud/project/{id}/instance
//     takes flavorId, imageId, name, region, userData, networks[{networkId}]; GET /cloud/project/{id}/quota; DELETE .../instance/{id}.
//   - Requests are signed as documented: "$1$" + sha1(secret+consumerKey+method+url+body+timestamp), timestamp from GET /auth/time.
//   - OVH instances carry no labels, so the labels live in the NAME: idx--<ticket>--<agent>--<purpose>--<run>--<role>--<ttl epoch s>.
//     Only instances whose name starts with `idx--` are ever listed, changed or deleted; the project may hold other work.
//   - No box gets an API key or any token. A throw-away ed25519 key (made per box on this machine, deleted with it) is the only way in.
// Keys and the consumer key live only in memory and pass through `scrub` before any message is shown.
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scrub } from './daytona.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const NAME_PREFIX = 'idx--';
export const READY_FILE = '/var/lib/idx-ready';
export const FAILED_FILE = '/var/lib/idx-bootstrap-failed';

export class OvhError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

const clean = (v) => String(v ?? 'none').replace(/--+/g, '-').replace(/[^A-Za-z0-9.-]/g, '-').slice(0, 40) || 'none';

/** Labels -> instance name. Parsed back by `parseName`. The ttl is an epoch in seconds so a sweep needs no clock parsing. */
export function nameFor(labels, ttlEpochSec) {
  return [NAME_PREFIX.slice(0, -2), clean(labels.ticket), clean(labels.agent), clean(labels.purpose), clean(labels.run), clean(labels.role), String(ttlEpochSec)].join('--');
}

export function parseName(name) {
  if (!String(name ?? '').startsWith(NAME_PREFIX)) return null;
  const p = String(name).split('--');
  if (p.length !== 7) return null;
  const ttlSec = Number(p[6]);
  return { project: 'idx', ticket: p[1], agent: p[2], purpose: p[3], run: p[4], role: p[5], ttl: Number.isFinite(ttlSec) ? new Date(ttlSec * 1000).toISOString().replace(/\.\d+Z$/, 'Z') : 'none' };
}

const STATE = { ACTIVE: 'started', BUILD: 'building', BUILDING: 'building', ERROR: 'error', SHUTOFF: 'stopped', STOPPED: 'stopped', DELETING: 'destroyed', DELETED: 'destroyed', SOFT_DELETED: 'destroyed' };
export const mapState = (s) => STATE[String(s)] ?? String(s ?? 'unknown').toLowerCase();

/** Pure: one catalog addon -> hourly price in USD, or an explicit unknown. Tax is added (worst case for the credit). */
export function priceFromCatalog(catalog, planCode, fx) {
  const addon = (catalog?.addons ?? []).find((a) => a.planCode === planCode);
  const pr = (addon?.pricings ?? []).find((p) => (p.capacities ?? []).includes('consumption'));
  const cur = catalog?.locale?.currencyCode;
  if (!pr || !Number.isFinite(pr.price) || !cur) return { known: false, reason: `no consumption price for ${planCode} in the catalog` };
  const perUsd = fx?.perUsd?.[cur];
  if (!(perUsd > 0)) return { known: false, reason: `no exchange rate for ${cur}` };
  const native = pr.price / 1e8; // the catalog quotes 1e-8 of the currency unit
  const taxRate = Number(catalog.locale.taxRate) || 0;
  const nativeWithTax = native * (1 + taxRate / 100);
  return {
    known: true, currency: cur, nativeHourly: native, nativeHourlyWithTax: nativeWithTax, taxRate, hourlyUsd: nativeWithTax / perUsd,
    billing: addon.consumptionConfiguration?.prorataUnit ?? 'unknown', source: `OVH public catalog (${catalog.locale.subsidiary}), tax included, fx ${cur} ${perUsd}/USD checked ${fx.checkedAt}`,
  };
}

/**
 * Pure: how many boxes fit now across the allowed regions, from the live quota. Unknown quota = only what our own limit allows,
 * and the note says so (never "plenty").
 */
export function ovhCapacity(cfg, { quota, ourRunning = 0, need }) {
  const ownRoom = cfg.ovh.maxConcurrentBoxes - ourRunning;
  const rows = (quota ?? []).filter((r) => cfg.ovh.regions.includes(r.region));
  if (!rows.length) return { canStart: Math.max(0, Math.min(need, ownRoom)), quotaKnown: false, note: 'OVH quota unreadable; using only our own box limit', perRegion: {} };
  const perRegion = {};
  let fit = 0;
  for (const r of rows) {
    const i = r.instance ?? {};
    const byInst = Number(i.maxInstances) - Number(i.usedInstances);
    const byCores = Math.floor((Number(i.maxCores) - Number(i.usedCores)) / cfg.box.cpu);
    const byRam = Math.floor((Number(i.maxRam) - Number(i.usedRAM)) / (cfg.box.memoryGiB * 1024));
    const n = [byInst, byCores, byRam].every(Number.isFinite) ? Math.max(0, Math.min(byInst, byCores, byRam)) : 0;
    perRegion[r.region] = n;
    fit += n;
  }
  return { canStart: Math.max(0, Math.min(need, ownRoom, fit)), quotaKnown: true, fit, perRegion, note: `room for ${fit} box(es) in ${rows.map((r) => r.region).join('/')}` };
}

export function shq(v) { return `'${String(v).replace(/'/g, `'\\''`)}'`; }

/** The cloud-init document: our key, then a bootstrap that installs git, jq, Node and pnpm and marks the box ready. */
export function userData({ publicKey, user, nodeMajor, pnpmVersion }) {
  const script = [
    '#!/bin/bash',
    'set -eu',
    `trap 'touch ${FAILED_FILE}' ERR`,
    'export DEBIAN_FRONTEND=noninteractive',
    // A prebuilt image (ovh.imageId) already has everything: mark ready and stop.
    `if command -v node >/dev/null && command -v make >/dev/null && [ -x /work/bin/pnpm ]; then touch ${READY_FILE}; exit 0; fi`,
    'apt-get -o DPkg::Lock::Timeout=180 update -qq',
    'apt-get -o DPkg::Lock::Timeout=180 install -y -qq --no-install-recommends git ca-certificates jq curl xz-utils openssh-client build-essential python3 >/dev/null',
    'case "$(uname -m)" in x86_64) A=linux-x64;; aarch64) A=linux-arm64;; *) exit 1;; esac',
    `base=https://nodejs.org/dist/latest-v${nodeMajor}.x`,
    'line=$(curl -fsSL "$base/SHASUMS256.txt" | grep "$A.tar.xz\\$")',
    'file=$(echo "$line" | awk \'{print $2}\'); sum=$(echo "$line" | awk \'{print $1}\')',
    'cd /tmp && curl -fsSLO "$base/$file" && echo "$sum  $file" | sha256sum -c - >/dev/null',
    'tar -xJf "/tmp/$file" -C /usr/local --strip-components=1 && rm -f "/tmp/$file"',
    `mkdir -p /work/idx /work/logs /work/bin /work/sess && chown -R ${user}:${user} /work`,
    'corepack enable --install-directory /work/bin pnpm',
    ...(pnpmVersion ? [`su ${user} -c "COREPACK_ENABLE_DOWNLOAD_PROMPT=0 PATH=/work/bin:/usr/local/bin:/usr/bin:/bin corepack prepare pnpm@${pnpmVersion} --activate"`] : []),
    `touch ${READY_FILE}`,
    '',
  ].join('\n');
  const indented = script.split('\n').map((l) => `      ${l}`).join('\n');
  return [
    '#cloud-config',
    'ssh_pwauth: false',
    'ssh_authorized_keys:',
    `  - ${publicKey.trim()}`,
    'write_files:',
    '  - path: /usr/local/sbin/idx-bootstrap.sh',
    '    permissions: "0755"',
    '    content: |',
    indented,
    'runcmd:',
    '  - [ bash, -c, "/usr/local/sbin/idx-bootstrap.sh > /var/log/idx-bootstrap.log 2>&1 || true" ]',
    '',
  ].join('\n');
}

export function createOvhClient({ appKey, appSecret, consumerKey, apiBase, projectId, cfg, fetchImpl = fetch, sshRun = null, log = () => {} }) {
  const secrets = [appKey, appSecret, consumerKey];
  const base = apiBase.replace(/\/+$/, '');
  let timeDelta = null;
  const boxes = new Map(); // id -> { ip, keyDir, ctlDir, user }
  const cache = {};

  async function call(method, path, { body, timeoutMs = 60_000, okStatuses = [] } = {}) {
    if (timeDelta === null) {
      const r = await fetchImpl(`${base}/auth/time`);
      timeDelta = Number(await r.text()) - Math.floor(Date.now() / 1000);
    }
    const url = `${base}${path}`;
    const payload = body === undefined ? '' : JSON.stringify(body);
    const ts = String(Math.floor(Date.now() / 1000) + timeDelta);
    const sig = `$1$${createHash('sha1').update([appSecret, consumerKey, method, url, payload, ts].join('+')).digest('hex')}`;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, {
        method,
        headers: { 'X-Ovh-Application': appKey, 'X-Ovh-Consumer': consumerKey, 'X-Ovh-Timestamp': ts, 'X-Ovh-Signature': sig, 'Content-Type': 'application/json' },
        body: payload || undefined,
        signal: ctl.signal,
      });
      const text = await res.text();
      if (!res.ok && !okStatuses.includes(res.status)) throw new OvhError(scrub(`${method} ${path} -> ${res.status} ${text.slice(0, 300)}`, secrets), res.status);
      let data = null;
      if (text) { try { data = JSON.parse(text); } catch { data = text; } }
      return { status: res.status, data };
    } catch (e) {
      if (e instanceof OvhError) throw e;
      throw new OvhError(scrub(`${method} ${path} failed: ${e?.name === 'AbortError' ? `timed out after ${timeoutMs / 1000}s` : e?.message}`, secrets), 0);
    } finally { clearTimeout(timer); }
  }
  const api = (method, path, opts) => call(method, path, opts).then((r) => r.data);
  const P = `/cloud/project/${projectId}`;

  async function catalogPrice() {
    if (cache.price) return cache.price;
    try {
      const me = await api('GET', '/me');
      const cat = await api('GET', `/order/catalog/public/cloud?ovhSubsidiary=${encodeURIComponent(me.ovhSubsidiary)}`);
      cache.price = priceFromCatalog(cat, `${cfg.ovh.flavor}.consumption`, cfg.ovh.fx);
    } catch (e) { cache.price = { known: false, reason: `catalog unreadable: ${e.message.slice(0, 120)}` }; }
    return cache.price;
  }

  async function pickRegion() {
    const quota = await api('GET', `${P}/quota`);
    const cap = ovhCapacity(cfg, { quota, need: 1 });
    const best = Object.entries(cap.perRegion ?? {}).sort((a, b) => b[1] - a[1])[0];
    if (best && best[1] > 0) return best[0];
    if (!cap.quotaKnown) return cfg.ovh.regions[0];
    throw new OvhError('no allowed OVH region has room for another instance', 0);
  }

  async function resolveIds(region) {
    const key = `ids:${region}`;
    if (cache[key]) return cache[key];
    const flavors = await api('GET', `${P}/flavor?region=${encodeURIComponent(region)}`);
    const fl = flavors.find((f) => f.name === cfg.ovh.flavor && f.available && f.osType === 'linux');
    if (!fl) throw new OvhError(`flavor ${cfg.ovh.flavor} is not available in ${region}`, 0);
    const images = await api('GET', `${P}/image?region=${encodeURIComponent(region)}&osType=linux`);
    const im = cfg.ovh.imageId ? images.find((i) => i.id === cfg.ovh.imageId) : images.find((i) => i.name === cfg.ovh.image && i.status === 'active' && i.visibility === 'public');
    if (!im) throw new OvhError(`image ${cfg.ovh.imageId || cfg.ovh.image} is not available in ${region}`, 0);
    const nets = await api('GET', `${P}/network/public`);
    const ext = nets.find((n) => (n.regions ?? []).some((r) => r.region === region && r.status === 'ACTIVE'));
    if (!ext) throw new OvhError(`no active public network in ${region}`, 0);
    return (cache[key] = { flavor: fl, image: im, networkId: ext.id });
  }

  // ---- SSH (the OVH box is a plain instance) ----
  function sshArgs(rec) {
    return ['-i', join(rec.keyDir, 'k'), '-o', 'IdentitiesOnly=yes', '-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=/dev/null', '-o', 'LogLevel=ERROR',
      '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', '-o', 'ServerAliveInterval=15', '-o', 'ControlMaster=auto', '-o', `ControlPath=${rec.ctlDir}/%C`, '-o', 'ControlPersist=120',
      `${rec.user}@${rec.ip}`];
  }
  function runSsh(rec, remoteArgs, { input, timeoutMs = 120_000, binary = false } = {}) {
    if (sshRun) return sshRun(rec, remoteArgs, { input, timeoutMs, binary });
    return new Promise((resolve) => {
      const c = spawn('ssh', [...sshArgs(rec), ...remoteArgs], { stdio: ['pipe', 'pipe', 'pipe'] });
      const out = [];
      const err = [];
      const timer = setTimeout(() => { c.kill('SIGKILL'); }, timeoutMs);
      c.stdout.on('data', (d) => out.push(d));
      c.stderr.on('data', (d) => err.push(d));
      c.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, out: Buffer.alloc(0), err: Buffer.from(String(e.message)) }); });
      c.on('close', (code, sig) => { clearTimeout(timer); resolve({ code: sig ? -9 : code, out: Buffer.concat(out), err: Buffer.concat(err) }); });
      c.stdin.on('error', () => {});
      c.stdin.end(input ?? undefined);
    });
  }
  const rec = (sb) => { const r = boxes.get(sb.id); if (!r) throw new OvhError(`no connection details for instance ${sb.id}`, 0); return r; };
  const text = (b) => scrub(b.toString('utf8'), secrets);

  function makeKey() {
    const keyDir = mkdtempSync(join(tmpdir(), 'idx-ovh-'));
    const ctlDir = mkdtempSync(join('/tmp', 'idxc-'));
    execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'idx-throwaway', '-f', join(keyDir, 'k')], { stdio: 'ignore' });
    return { keyDir, ctlDir, publicKey: readFileSync(join(keyDir, 'k.pub'), 'utf8') };
  }
  const dropKey = (r) => { for (const d of [r?.keyDir, r?.ctlDir]) if (d) rmSync(d, { recursive: true, force: true }); };

  return {
    kind: 'ovh',
    secrets,
    target: cfg.ovh.regions[0],
    price: catalogPrice,
    /** Live credit balances (read only): [{ name, value, currency, expires }]. */
    async creditBalances() {
      const names = await api('GET', '/me/credit/balance');
      const out = [];
      for (const n of names ?? []) {
        const b = await api('GET', `/me/credit/balance/${encodeURIComponent(n)}`);
        out.push({ name: n, value: b?.amount?.value ?? null, currency: b?.amount?.currencyCode ?? null, expires: (b?.expiring ?? []).map((e) => e.expirationDate).sort()[0] ?? null });
      }
      return out;
    },
    quota: () => api('GET', `${P}/quota`),

    /** Create one instance and wait until SSH answers and cloud-init says ready. */
    async createSandbox(spec, { waitMs = 600_000 } = {}) {
      const tStart = Date.now();
      const region = await pickRegion();
      const ids = await resolveIds(region);
      const price = await catalogPrice();
      const key = makeKey();
      const ttlSec = Math.floor(Date.parse(spec.labels.ttl) / 1000);
      const name = nameFor(spec.labels, ttlSec);
      const body = {
        name, region, flavorId: ids.flavor.id, imageId: ids.image.id, networks: [{ networkId: ids.networkId }],
        userData: userData({ publicKey: key.publicKey, user: ids.image.user, nodeMajor: cfg.ovh.nodeMajor, pnpmVersion: spec.pnpmVersion }),
      };
      const created = await api('POST', `${P}/instance`, { body, timeoutMs: 120_000 });
      const id = created.id;
      const until = Date.now() + waitMs;
      const r = { ip: null, user: ids.image.user, keyDir: key.keyDir, ctlDir: key.ctlDir };
      boxes.set(id, r);
      let inst = created;
      for (;;) {
        const ip = (inst.ipAddresses ?? []).find((a) => a.version === 4 && a.type === 'public')?.ip;
        if (inst.status === 'ACTIVE' && ip) { r.ip = ip; break; }
        if (['ERROR', 'DELETED'].includes(inst.status)) throw new OvhError(`instance ${id} is ${inst.status}`, 0);
        if (Date.now() > until) throw new OvhError(`instance ${id} was not ACTIVE with a public IPv4 in ${waitMs / 1000}s (last ${inst.status})`, 0);
        await sleep(3000);
        inst = await api('GET', `${P}/instance/${id}`);
      }
      const sb = {
        id, name, state: 'started', region, cpu: ids.flavor.vcpus, memory: Math.round(ids.flavor.ram / 1024), disk: ids.flavor.disk, ip: r.ip, labels: spec.labels,
        flavor: ids.flavor.name, image: ids.image.name, hourlyUsd: price.known ? price.hourlyUsd : null, priceInfo: price,
      };
      // SSH + cloud-init ready.
      const tActive = Date.now();
      for (;;) {
        const x = await runSsh(r, ['test -f ' + READY_FILE + ' && echo ready || { test -f ' + FAILED_FILE + ' && echo failed || echo wait; }'], { timeoutMs: 30_000 });
        const said = x.out.toString('utf8').trim();
        if (x.code === 0 && said === 'ready') { sb.timings = { apiMs: tActive - tStart, bootMs: tActive - tStart, bootstrapMs: Date.now() - tActive }; break; }
        if (x.code === 0 && said === 'failed') {
          const l = await runSsh(r, ['tail -n 20 /var/log/idx-bootstrap.log'], { timeoutMs: 30_000 });
          throw new OvhError(`box bootstrap failed:\n${text(l.out)}`, 0);
        }
        if (Date.now() > until) throw new OvhError(`instance ${id} was not ready (ssh + bootstrap) in ${waitMs / 1000}s`, 0);
        await sleep(4000);
      }
      return sb;
    },
    getSandbox: (id) => api('GET', `${P}/instance/${encodeURIComponent(id)}`),

    /** Only instances named idx--... are ever returned; `labels` are matched against the ones in the name. */
    async listSandboxes(labels) {
      const all = await api('GET', `${P}/instance`);
      const out = [];
      for (const i of Array.isArray(all) ? all : []) {
        const l = parseName(i.name);
        if (!l) continue;
        if (labels && Object.entries(labels).some(([k, v]) => l[k] !== v && !(k === 'run' && String(v).replace(/-s$/, '') === l.run))) continue;
        out.push({ id: i.id, name: i.name, state: mapState(i.status), labels: l, region: i.region, createdAt: i.created, cpu: i.flavor?.vcpus, memory: i.flavor ? Math.round(i.flavor.ram / 1024) : undefined, disk: i.flavor?.disk, flavor: i.flavor?.name });
      }
      return out;
    },

    /** DELETE .../instance/{id}. Refuses any instance that is not ours by name. 404 = already gone. */
    async deleteSandbox(id) {
      const got = await call('GET', `${P}/instance/${encodeURIComponent(id)}`, { okStatuses: [404] });
      if (got.status === 404) { dropKey(boxes.get(id)); boxes.delete(id); return 'gone'; }
      if (!parseName(got.data?.name)) throw new OvhError(`refusing to delete ${id}: its name does not start with ${NAME_PREFIX}`, 0);
      const r = await call('DELETE', `${P}/instance/${encodeURIComponent(id)}`, { okStatuses: [404], timeoutMs: 60_000 });
      dropKey(boxes.get(id)); boxes.delete(id);
      return r.status === 404 ? 'gone' : 'deleted';
    },
    stopSandbox: () => { throw new OvhError('a stopped OVH instance still bills; delete it instead', 0); },
    setLabels: () => { throw new OvhError('OVH instances carry no labels; they live in the name', 0); },
    /** Shaped like Daytona's usage so nothing else changes: here the live per-region quota. */
    usage: async () => ({ ovhQuota: await api('GET', `${P}/quota`) }),
    listSnapshots: async () => [],

    exec: async (sb, command, { cwd, env, timeoutSec = 120 } = {}) => {
      const lines = [];
      for (const [k, v] of Object.entries(env ?? {})) lines.push(`export ${k}=${shq(v)}`);
      if (cwd) lines.push(`cd ${shq(cwd)}`);
      lines.push(command);
      const x = await runSsh(rec(sb), ['bash', '-s'], { input: lines.join('\n'), timeoutMs: (timeoutSec + 15) * 1000 });
      return { exitCode: x.code, result: text(x.out) + text(x.err) };
    },
    createSession: async () => ({}),
    sessionExec: async (sb, sessionId, command) => {
      const cmdId = `${sessionId}-${randomBytes(4).toString('hex')}`;
      const f = `/work/sess/${cmdId}`;
      const input = [
        'mkdir -p /work/sess', `cat > ${f}.sh <<'IDX_EOF'`, command, 'IDX_EOF',
        `nohup bash -c 'bash ${f}.sh; echo $? > ${f}.exit' </dev/null >/dev/null 2>&1 &`, 'echo started', '',
      ].join('\n');
      const x = await runSsh(rec(sb), ['bash', '-s'], { input, timeoutMs: 60_000 });
      if (x.code !== 0 || !x.out.toString('utf8').includes('started')) throw new OvhError(`could not start the step: ${text(x.err).slice(-200)}`, 0);
      return { cmdId };
    },
    sessionCommand: async (sb, _sessionId, cmdId) => {
      const x = await runSsh(rec(sb), [`cat /work/sess/${cmdId}.exit 2>/dev/null || true`], { timeoutMs: 30_000 });
      if (x.code !== 0) throw new OvhError('ssh poll failed', 0); // transient for the caller
      const s = x.out.toString('utf8').trim();
      return s === '' ? {} : { exitCode: Number(s) };
    },
    upload: async (sb, path, bytes) => {
      const x = await runSsh(rec(sb), [`cat > ${shq(path)}`], { input: bytes, timeoutMs: 600_000 });
      if (x.code !== 0) throw new OvhError(`upload to ${path} failed: ${text(x.err).slice(-200)}`, 0);
    },
    download: async (sb, path) => {
      const x = await runSsh(rec(sb), [`cat ${shq(path)}`], { timeoutMs: 300_000 });
      if (x.code !== 0) throw new OvhError(`download ${path} failed`, x.code);
      return x.out;
    },
    signedPreviewUrl: () => { throw new OvhError('fan-out is not used on OVH (upload goes straight to each box)', 0); },
    expireSignedPreviewUrl: async () => {},
    cleanupLocal: () => { for (const r of boxes.values()) dropKey(r); boxes.clear(); },
  };
}

