import { spawn, type SpawnOptions } from 'node:child_process';
import { REMOTE_HOST } from '@idx/protocol/config-remote-host';
import { argvWithoutDetach } from '@idx/protocol/remote-host';
import { checkHealth } from './health.js';

export interface DetachRequest {
  execPath: string;
  execArgv: readonly string[];
  script: string;
  argv: readonly string[];
  address: string;
  port: number;
  spawnFn?: typeof spawn;
  timeoutMs?: number;
  pollMs?: number;
}

/** Spawn the host without `--detach`, wait until /health answers, then the parent can exit. The child keeps running. */
export async function detachAndWait(req: DetachRequest): Promise<{ ok: true } | { ok: false; message: string }> {
  if (req.port === 0) return { ok: false, message: REMOTE_HOST.copy.detachPort };
  const spawnFn = req.spawnFn ?? spawn;
  const args = [...req.execArgv, req.script, ...argvWithoutDetach(req.argv)];
  const child = spawnFn(req.execPath, args, { detached: true, stdio: 'ignore' } satisfies SpawnOptions);
  child.unref();
  const timeoutMs = req.timeoutMs ?? REMOTE_HOST.detachTimeoutMs;
  const pollMs = req.pollMs ?? REMOTE_HOST.healthPollMs;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const health = await checkHealth(req.address, req.port, Math.min(REMOTE_HOST.healthTimeoutMs, pollMs + 50));
    if (health.ok) return { ok: true };
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  if (child.pid) { try { process.kill(child.pid, 'SIGTERM'); } catch { /* already gone */ } }
  return { ok: false, message: REMOTE_HOST.copy.detachSlow };
}
