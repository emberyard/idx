// IDX-868: box lifecycle shared by check:remote and remote:box. Every box is created with the full label set and a hard wall-clock TTL,
// every step runs as an async session command (so a 2-minute test run never rides one HTTP request), and every box is registered for
// teardown the moment it exists. Teardown runs on success, failure, Ctrl-C and SIGTERM, retries, and prints the manual kill line if a delete fails.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { boxHourlyUsd, labelsFor } from './lib.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The image every box starts from when no snapshot is used. Daytona builds and caches it by content. */
export function dockerfile(cfg) {
  return [
    `FROM ${cfg.image}`,
    // git for patches and tree checks; jq because the release-script tests drive promote.sh through a fake gh that runs real jq (GitHub's runner has it); the run user owns /work so tests run as a normal user.
    'RUN apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends git ca-certificates openssh-client jq >/dev/null && rm -rf /var/lib/apt/lists/*',
    // Debian's /etc/profile resets PATH for every login shell; GitHub's Ubuntu runner does not, and the host's shell tests rely on the
    // inherited PATH (apps/host/test/shell-runs.test.ts). Drop that block so login shells keep PATH, as on the CI runner.
    `RUN sed -i '/^if \\[ "\\$(id -u)" -eq 0 \\]; then$/,/^export PATH$/d' /etc/profile && ! grep -q '^export PATH$' /etc/profile`,
    `RUN mkdir -p /work/idx /work/logs /work/bin && chown -R ${cfg.runUser}:${cfg.runUser} /work`,
    `RUN corepack enable --install-directory /work/bin pnpm && chown -R ${cfg.runUser}:${cfg.runUser} /work/bin`,
    `USER ${cfg.runUser}`,
    // Pin the repo's pnpm (packageManager) into the image so no box downloads it at run time.
    ...(cfg.pnpmVersion ? [`RUN COREPACK_ENABLE_DOWNLOAD_PROMPT=0 corepack prepare pnpm@${cfg.pnpmVersion} --activate`] : []),
    '',
  ].join('\n');
}

export const BOX_ENV = 'export CI=true FORCE_COLOR=0 NO_COLOR=1 COREPACK_ENABLE_DOWNLOAD_PROMPT=0 PATH=/work/bin:/usr/local/bin:/usr/bin:/bin';

// Every fleet with boxes still to delete. One process-wide handler tears ALL of them down before exiting on Ctrl-C / SIGTERM.
const LIVE = new Set();
let handlersInstalled = false;
function installSignalHandlers(log) {
  if (handlersInstalled) return;
  handlersInstalled = true;
  const onSignal = (sig) => {
    const n = [...LIVE].reduce((a, f) => a + f.boxes.size, 0);
    log(`\n${sig}: tearing down ${n} box(es) before exit...`);
    // Each fleet's owner may finish its own way (table + ledger line) through abortHook; otherwise just tear down.
    Promise.allSettled([...LIVE].map((f) => (f.abortHook ? f.abortHook(sig) : f.teardown(`signal ${sig}`)))).finally(() => process.exit(130));
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
}

export class Fleet {
  constructor({ client, cfg, run, log, ledger }) {
    Object.assign(this, { client, cfg, run, log, ledger });
    this.boxes = new Map(); // id -> { sb, name, role, createdAt, deletedAt, deleteStatus }
    this.tornDown = false;
    LIVE.add(this);
    installSignalHandlers(log);
    // Live marker: remote:sweep treats boxes of a run whose marker is gone (or whose pid is dead) as orphans.
    if (run.dir) writeFileSync(join(run.dir, 'live.json'), JSON.stringify({ pid: process.pid, start: new Date().toISOString() }));
  }

  /** Create one box. `snapshot` name, or the default image. Labels and TTL on every box, no exceptions. */
  async create({ role, purpose, snapshot, ttlMinutes, keepWhenStopped = false }) {
    const { cfg, client, run } = this;
    const name = `idx-${run.id}-${role}`.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 63);
    const labels = labelsFor({ run, role, purpose, ttlMinutes });
    const ovh = client.kind === 'ovh';
    const spec = ovh
      // OVH: the client picks region, flavour and image from the config and the live quota; the labels travel in the instance name.
      ? { name, labels, ttlMinutes, pnpmVersion: cfg.pnpmVersion }
      : {
        name,
        labels,
        // A snapshot carries its own size (the builder's); Daytona refuses resources next to a snapshot.
        ...(snapshot ? {} : { cpu: cfg.box.cpu, memory: cfg.box.memoryGiB, disk: cfg.box.diskGiB }),
        autoStopInterval: cfg.autoStopMinutes,
        // Deleted as soon as it stops (idle or TTL). A snapshot builder must survive its own stop; its TTL still bounds it.
        autoDeleteInterval: keepWhenStopped ? -1 : 0,
        ttlMinutes,
        ...(snapshot ? { snapshot } : { buildInfo: { dockerfileContent: dockerfile(cfg) } }),
      };
    const t0 = Date.now();
    const pending = { name, role, createdAt: new Date().toISOString(), cpu: cfg.box.cpu, memoryGiB: cfg.box.memoryGiB, diskGiB: cfg.box.diskGiB };
    let sb;
    try {
      sb = await client.createSandbox(spec);
    } catch (e) {
      // A failed create can still leave a box behind; find it by name so teardown deletes it.
      try { const left = await client.listSandboxes({ run: run.id }); for (const s of left) if (s.name === name) this.boxes.set(s.id, { ...pending, sb: s, id: s.id }); } catch {}
      throw e;
    }
    // Record the size the box really got (falls back to the config size; never to zero).
    const rec = { ...pending, cpu: sb.cpu || pending.cpu, memoryGiB: sb.memory || pending.memoryGiB, diskGiB: sb.disk || pending.diskGiB, sb, id: sb.id, createMs: Date.now() - t0 };
    if (ovh) {
      rec.timings = sb.timings;
      // Price: the live catalog price, or (unknown) the stated worst case, never zero.
      const known = Number.isFinite(sb.hourlyUsd) && sb.hourlyUsd > 0;
      Object.assign(rec, { provider: 'ovh', region: sb.region, flavor: sb.flavor, image: sb.image, hourlyUsd: known ? sb.hourlyUsd : cfg.ovh.worstCaseHourlyUsd, priceSource: known ? sb.priceInfo?.source : `UNKNOWN (${sb.priceInfo?.reason ?? 'no price'}); worst case ${cfg.ovh.worstCaseHourlyUsd} USD/h used`, priceKnown: known });
    }
    this.boxes.set(sb.id, rec);
    return rec;
  }

  /** Run one shell step inside a box as an async session command; poll until it exits or the deadline passes. */
  async step(rec, name, command, { timeoutSec = 900, cwd = '/work/idx', quiet = false } = {}) {
    const { client } = this;
    const sid = `s-${name}`.replace(/[^a-zA-Z0-9-]/g, '-').slice(0, 60);
    const logFile = `/work/logs/${sid}.log`;
    // A subshell, so an `exit` inside the step ends the step, not the session's shell (that would leave the exit code unrecorded).
    const script = `( ${BOX_ENV}; mkdir -p /work/logs; cd ${cwd} && ${command} ) > ${logFile} 2>&1`;
    const t0 = Date.now();
    let exitCode = null;
    let error = null;
    try {
      await client.createSession(rec.sb, sid);
      const { cmdId } = await client.sessionExec(rec.sb, sid, script);
      const until = t0 + timeoutSec * 1000;
      for (;;) {
        await sleep(1500);
        const c = await client.sessionCommand(rec.sb, sid, cmdId).catch((e) => ({ transient: e }));
        if (c && !c.transient && typeof c.exitCode === 'number') { exitCode = c.exitCode; break; }
        if (Date.now() > until) { error = `timed out after ${timeoutSec}s`; break; }
      }
    } catch (e) {
      error = e.message;
    }
    const ms = Date.now() - t0;
    let tail = '';
    try {
      const buf = await client.download(rec.sb, logFile);
      const text = this.scrub(buf.toString('utf8'));
      if (this.run.dir) writeFileSync(join(this.run.dir, `${rec.role}.${sid}.log`), text);
      tail = text.trim().split('\n').slice(-30).join('\n');
    } catch {}
    const ok = exitCode === 0 && !error;
    return { ok, ms, exitCode, error, tail, quiet };
  }

  /** Plain exec for tiny commands (no session). */
  async exec(rec, command, timeoutSec = 60) {
    const r = await this.client.exec(rec.sb, `${BOX_ENV}; ${command}`, { timeoutSec });
    return { code: r?.exitCode ?? -1, out: this.scrub(r?.result ?? '') };
  }

  scrub(t) {
    let out = String(t);
    for (const s of this.client.secrets) if (s && s.length >= 8) out = out.split(s).join('[secret]');
    return out;
  }

  /** Delete every box this run created, 3 tries each, then confirm by listing the run label. Never pattern kills: exact ids only. */
  async teardown(reason = 'done') {
    if (this.tornDown) return this.teardownResult;
    this.tornDown = true;
    const failed = [];
    // Fault drill (IDX_REMOTE_FAULT=refuse-delete): the first box's deletes are refused, to prove the loud message, the ledger flag
    // and remote:sweep. The box still dies by its own auto-stop and TTL.
    const refuse = process.env.IDX_REMOTE_FAULT === 'refuse-delete' ? [...this.boxes.keys()][0] : null;
    await Promise.all([...this.boxes.values()].map(async (rec) => {
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          if (rec.id === refuse) throw new Error('delete refused (fault drill IDX_REMOTE_FAULT=refuse-delete)');
          rec.deleteStatus = await this.client.deleteSandbox(rec.id);
          rec.deletedAt = new Date().toISOString();
          return;
        } catch (e) {
          rec.deleteError = e.message;
          await sleep(2000 * attempt);
        }
      }
      rec.deleteStatus = 'FAILED';
      rec.deletedAt = new Date().toISOString(); // billing assumed until this moment at least; the ledger flags it
      failed.push(rec);
    }));
    // Deletes are asynchronous: poll up to 45 s until nothing of this run is left. A box whose delete was accepted (desiredState
    // destroyed) but is not gone yet after that is reported, not ignored; a failed list means unknown, never zero.
    let leftover = [];
    for (let i = 0; i < 15; i++) {
      await sleep(3000);
      try {
        leftover = (await this.client.listSandboxes({ run: this.run.id })).filter((s) => !['destroyed'].includes(String(s.state)));
      } catch (e) {
        leftover = null;
      }
      if (leftover && !leftover.length) break;
    }
    const result = { reason, deleted: [...this.boxes.values()].filter((b) => b.deleteStatus !== 'FAILED').length, failed: failed.map((b) => b.id), leftover: leftover?.map((s) => ({ id: s.id, state: s.state })) ?? 'unknown' };
    if (failed.length || leftover === null || leftover.length) {
      const ids = [...new Set([...failed.map((b) => b.id), ...(leftover ?? []).map((s) => s.id)])];
      const provFlag = this.client.kind === 'ovh' ? ' --provider ovh' : '';
      this.log([
        '',
        '!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!',
        `!! TEARDOWN PROBLEM: ${failed.length} delete(s) failed, leftover check: ${leftover === null ? 'could not list (unknown)' : `${leftover.length} still present`}.`,
        '!! These boxes may still be billing. Delete them by exact id:',
        ...ids.map((id) => `!!   pnpm remote:sweep${provFlag} --id ${id} --yes`),
        `!! or list everything of this run: pnpm remote:sweep${provFlag} --run ${this.run.id}`,
        this.client.kind === 'ovh'
          ? '!! An OVH instance bills until it is deleted (a stopped one still bills); `pnpm remote:sweep --provider ovh --yes` deletes everything past its ttl.'
          : '!! Each box also has a hard TTL and auto-stop, so it dies on its own at the latest by its ttl label.',
        '!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!',
      ].join('\n'));
    }
    try { this.client.cleanupLocal?.(); } catch {}
    this.teardownResult = result;
    if (this.run.dir) rmSync(join(this.run.dir, 'live.json'), { force: true });
    LIVE.delete(this);
    return result;
  }

  /** Box records for the ledger (no sandbox objects, no secrets). */
  ledgerBoxes() {
    return [...this.boxes.values()].map((b) => ({
      id: b.id, name: b.name, role: b.role, cpu: b.cpu, memoryGiB: b.memoryGiB, diskGiB: b.diskGiB,
      start: b.createdAt, end: b.deletedAt ?? null, createMs: b.createMs ?? null,
      ...(b.provider === 'ovh' ? { provider: 'ovh', region: b.region, flavor: b.flavor, priceSource: b.priceSource, priceKnown: b.priceKnown } : {}),
      hourlyUsd: b.hourlyUsd ?? boxHourlyUsd(this.cfg, b), deleteStatus: b.deleteStatus ?? 'not attempted', deleteError: b.deleteError ?? undefined,
    }));
  }
}

export function makeRunDir(cfg, runId) {
  const dir = join(cfg.runsDir, runId);
  mkdirSync(dir, { recursive: true });
  return dir;
}
