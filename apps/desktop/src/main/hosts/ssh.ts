import { spawn, type ChildProcess } from 'node:child_process';

const LONG_HEX = /[A-Za-z0-9._~-]{32,}/g;

/** Drop anything that looks like a connection token before it can be shown. */
export function redactSecrets(text: string): string {
  return text.replace(LONG_HEX, '[redacted]');
}

export interface SshResult { code: number | null; stdout: string; stderr: string }

export function runCommand(argv: readonly string[], timeoutMs: number): Promise<SshResult> {
  return new Promise((resolve) => {
    const child = spawn(argv[0] ?? 'ssh', argv.slice(1), { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => { child.kill('SIGTERM'); }, timeoutMs);
    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8'); });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: null, stdout: '', stderr: redactSecrets(String(err)) });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr: redactSecrets(stderr) });
    });
  });
}

export function spawnForward(argv: readonly string[]): ChildProcess {
  return spawn(argv[0] ?? 'ssh', argv.slice(1), { stdio: 'ignore' });
}
