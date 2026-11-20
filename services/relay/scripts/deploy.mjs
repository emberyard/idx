/**
 * Checked deploy for the IDX relay.
 *
 * Refuses a dirty tree. A real production deploy also requires an exact git
 * tag. `--staging` deploys the staging Worker from a clean commit that is
 * not tagged. Tests and `wrangler deploy --dry-run` always run first.
 * Nothing is uploaded unless `--yes` is present.
 *
 * This file does not call Cloudflare unless you pass `--yes`.
 */

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const MAC = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

export function parseArgs(argv) {
  const out = { staging: false, yes: false, help: false, unknown: [] };
  for (const arg of argv) {
    if (arg === '--staging') out.staging = true;
    else if (arg === '--yes') out.yes = true;
    else if (arg === '--help' || arg === '-h') out.help = true;
    else out.unknown.push(arg);
  }
  return out;
}

/**
 * @param {{ dirty: boolean, exactTag: string | null, staging: boolean, yes: boolean, unknown?: string[] }} input
 */
export function assess(input) {
  if (input.unknown && input.unknown.length > 0) {
    return { ok: false, code: 'unknown-arg', reason: `Unknown argument: ${input.unknown.join(' ')}` };
  }
  if (input.dirty) {
    return { ok: false, code: 'dirty', reason: 'The git tree is not clean. Commit or discard changes before deploying.' };
  }
  if (!input.staging && !input.exactTag) {
    return {
      ok: false,
      code: 'untagged',
      reason: 'Production deploy requires a clean tree at a tagged commit. Pass --staging to deploy the staging Worker from this commit.',
    };
  }
  const env = input.staging ? 'staging' : 'production';
  const name = env === 'staging' ? 'idx-relay-staging' : 'idx-relay';
  return {
    ok: true,
    code: 'ready',
    env,
    name,
    tag: input.exactTag,
    deploy: Boolean(input.yes),
  };
}

export function planText(decision) {
  if (!decision.ok) return `Refused (${decision.code}): ${decision.reason}`;
  const lines = [
    `Plan: deploy ${decision.name} (--env ${decision.env})`,
    decision.tag ? `Tag: ${decision.tag}` : 'Tag: none (staging)',
    'Then: unit tests, wrangler deploy --dry-run, then upload only with --yes.',
    decision.deploy ? 'Action: upload, then smoke-check /health and an unsigned device socket.' : 'Action: stop after the dry run. Pass --yes to upload.',
  ];
  return lines.join('\n');
}

/**
 * Smoke check against an already-deployed origin.
 * Health must be 200. A device WebSocket with no bearer must be refused.
 * @param {string} origin http(s) origin, no trailing slash
 * @param {{ fetch: typeof fetch, connect: (url: string) => Promise<{ refused: boolean, detail: string }> }} net
 */
export async function smoke(origin, net) {
  const health = await net.fetch(`${origin}/health`);
  if (health.status !== 200) {
    throw new Error(`health returned ${health.status}`);
  }
  const body = await health.json();
  if (!body || body.ok !== true || body.service !== 'idx-relay') {
    throw new Error('health body was not { ok: true, service: "idx-relay" }');
  }
  const wsUrl = origin.replace(/^http/, 'ws') + `/v1/dev/${MAC}`;
  const socket = await net.connect(wsUrl);
  if (!socket.refused) {
    throw new Error(`unsigned device socket was accepted (${socket.detail})`);
  }
  return { health: body, socket: socket.detail };
}

export function workerOrigin(deployOutput, envName) {
  const matches = [...deployOutput.matchAll(/https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev/g)].map((m) => m[0]);
  const named = envName === 'staging' ? 'idx-relay-staging' : 'idx-relay';
  const hit = matches.find((url) => url.includes(`://${named}.`));
  return hit ?? matches[0] ?? null;
}

function run(cmd, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

async function gitFacts(cwd) {
  const status = await run('git', ['status', '--porcelain'], cwd);
  if (status.code !== 0) throw new Error(status.stderr || 'git status failed');
  const tag = await run('git', ['describe', '--exact-match', '--tags', 'HEAD'], cwd);
  return {
    dirty: status.stdout.trim().length > 0,
    exactTag: tag.code === 0 ? tag.stdout.trim() : null,
  };
}

export async function connectUnsigned(url) {
  const WS = globalThis.WebSocket;
  if (!WS) throw new Error('This Node has no global WebSocket');
  return new Promise((resolve) => {
    let settled = false;
    const finish = (refused, detail) => {
      if (settled) return;
      settled = true;
      resolve({ refused, detail });
    };
    let ws;
    try {
      ws = new WS(url);
    } catch (err) {
      finish(true, err instanceof Error ? err.message : String(err));
      return;
    }
    const timer = setTimeout(() => {
      try { ws.close(); } catch { /* already closed */ }
      finish(false, 'still open after 5s');
    }, 5_000);
    ws.addEventListener('open', () => {
      clearTimeout(timer);
      try { ws.close(); } catch { /* ignore */ }
      finish(false, 'open');
    });
    ws.addEventListener('error', () => {
      clearTimeout(timer);
      finish(true, 'error');
    });
    ws.addEventListener('close', (ev) => {
      clearTimeout(timer);
      const code = ev.code;
      finish(code !== 1000, `close ${code}`);
    });
  });
}

export async function main(argv, io = {}) {
  const cwd = io.cwd ?? fileURLToPath(new URL('..', import.meta.url));
  const log = io.log ?? ((line) => console.log(line));
  const exec = io.exec ?? ((cmd, args) => run(cmd, args, cwd));
  const facts = io.facts ?? await gitFacts(cwd);
  const args = parseArgs(argv);
  if (args.help) {
    log('Usage: node scripts/deploy.mjs [--staging] [--yes]');
    return { ok: true, code: 'help', deployed: false };
  }
  const decision = assess({ ...facts, staging: args.staging, yes: args.yes, unknown: args.unknown });
  log(planText(decision));
  if (!decision.ok) return { ...decision, deployed: false };

  const tests = await exec('pnpm', ['test']);
  log(tests.stdout);
  if (tests.stderr) log(tests.stderr);
  if (tests.code !== 0) return { ok: false, code: 'tests', reason: 'Unit tests failed.', deployed: false };

  const dry = await exec('pnpm', ['exec', 'wrangler', 'deploy', '--dry-run', '--env', decision.env]);
  log(dry.stdout);
  if (dry.stderr) log(dry.stderr);
  if (dry.code !== 0) return { ok: false, code: 'dry-run', reason: 'wrangler deploy --dry-run failed.', deployed: false };

  if (!decision.deploy) return { ok: true, code: 'planned', deployed: false, env: decision.env };

  const deployed = await exec('pnpm', ['exec', 'wrangler', 'deploy', '--env', decision.env]);
  log(deployed.stdout);
  if (deployed.stderr) log(deployed.stderr);
  if (deployed.code !== 0) return { ok: false, code: 'deploy', reason: 'wrangler deploy failed.', deployed: false };

  const origin = workerOrigin(`${deployed.stdout}\n${deployed.stderr}`, decision.env);
  if (!origin) return { ok: false, code: 'origin', reason: 'Deploy succeeded but no workers.dev URL was found.', deployed: true };
  const net = io.net ?? { fetch: globalThis.fetch, connect: connectUnsigned };
  await smoke(origin, net);
  log(`Smoke check passed for ${origin}`);
  return { ok: true, code: 'deployed', deployed: true, env: decision.env, origin };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).then((result) => {
    if (!result.ok) process.exit(1);
  }).catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
