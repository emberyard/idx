import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HEADLESS, SECRETS, type HeadlessSecretMode } from '@idx/protocol/config';
import type { SecretsProvision } from './secret-store.js';

export interface ToolResult { code: number | null; stdout: string; stderr: string; missing?: boolean }
/** Runs `secret-tool <args>` with `input` on stdin (the key never goes on argv or in the env). */
export type SecretToolRun = (args: string[], input?: string) => Promise<ToolResult>;

export const runSecretTool: SecretToolRun = (args, input) => new Promise((resolve) => {
  let stdout = '';
  let stderr = '';
  let settled = false;
  const done = (r: ToolResult): void => { if (!settled) { settled = true; clearTimeout(timer); resolve(r); } };
  const child = spawn(HEADLESS.secretTool.binary, args, { stdio: ['pipe', 'pipe', 'pipe'] });
  const timer = setTimeout(() => { child.kill('SIGKILL'); done({ code: null, stdout, stderr: `${stderr}timed out` }); }, HEADLESS.secretTool.timeoutMs);
  child.stdout.on('data', (d: Buffer) => { stdout += d.toString('utf8'); });
  child.stderr.on('data', (d: Buffer) => { stderr += d.toString('utf8'); });
  child.on('error', (err: NodeJS.ErrnoException) => { done({ code: null, stdout, stderr: err.message, missing: err.code === 'ENOENT' }); });
  child.on('close', (code) => { done({ code, stdout, stderr }); });
  child.stdin.on('error', () => undefined);
  child.stdin.end(input ?? '');
});

export interface HeadlessKeyDeps {
  root: string;
  mode: HeadlessSecretMode;
  platform?: string | undefined;
  run?: SecretToolRun | undefined;
  /** The loud warning when keys fall back to the key file (main prints it to stderr and the host log). */
  warn: (message: string) => void;
}

const attrs = (root: string): string[] => ['service', HEADLESS.secretTool.service, HEADLESS.secretTool.rootAttribute, root];
const decode = (text: string): Buffer | null => {
  const key = Buffer.from(text.trim(), 'base64');
  return key.length === SECRETS.keyBytes ? key : null;
};

type Lookup = { found: Buffer } | { absent: true } | { unreachable: string };

async function lookup(run: SecretToolRun, root: string): Promise<Lookup> {
  const r = await run(['lookup', ...attrs(root)]);
  if (r.missing) return { unreachable: HEADLESS.copy.whyNoSecretTool };
  if (r.code === 0) {
    const key = decode(r.stdout);
    return key ? { found: key } : { unreachable: 'the Secret Service item is not a 32-byte key' };
  }
  // `secret-tool lookup` exits 1 with nothing on stderr when the service answered but holds no such item.
  if (r.code === 1 && r.stderr.trim() === '') return { absent: true };
  return { unreachable: `${HEADLESS.copy.whyNoSecretService}: ${r.stderr.trim().split('\n')[0] ?? ''}`.replace(/: $/, '') };
}

/** Reads (or makes, owner-only) the fallback key file; a file other users can read is tightened to 0600 first. */
function keyFileProvision(root: string, why: string, warn: (m: string) => void): SecretsProvision {
  const file = join(root, HEADLESS.keyFile);
  let fresh = false;
  let key: Buffer | null;
  if (existsSync(file)) {
    if ((statSync(file).mode & HEADLESS.othersModeBits) !== 0) { chmodSync(file, SECRETS.fileMode); warn(`${file} was readable by other users; it is now owner-only (0600)`); }
    key = decode(readFileSync(file, 'utf8'));
    if (!key) return { unavailable: `${file} is not a ${SECRETS.keyBytes}-byte base64 key, so the host will not save keys. Move it away to start a new key store.` };
  } else {
    key = randomBytes(SECRETS.keyBytes);
    writeFileSync(file, key.toString('base64'), { mode: SECRETS.fileMode, flag: 'wx' });
    fresh = true;
  }
  const message = HEADLESS.copy.keyfile(file, why);
  warn(`WARNING: ${message}`);
  return { key, state: 'keyfile', fresh, message };
}

/**
 * IDX-701 B1: the secrets data key of a headless host (no desktop to unwrap it with safeStorage). Order for `auto`:
 * the Secret Service item for this data folder → an existing key file (kept, so keys saved earlier stay readable) →
 * a new key stored in the Secret Service → a new key file with a loud warning. Never plaintext in idx.db: the file
 * holds only the data key, and the state says `keyfile` so Settings shows the warning. `secret-service` mode fails
 * closed when the service does not answer; `keyfile` mode skips the service.
 */
export async function headlessSecretsKey(d: HeadlessKeyDeps): Promise<SecretsProvision> {
  const platform = d.platform ?? process.platform;
  const run = d.run ?? runSecretTool;
  if (d.mode === 'keyfile') return keyFileProvision(d.root, HEADLESS.copy.whyKeyfileChosen, d.warn);
  if (platform !== 'linux') {
    if (d.mode === 'secret-service') return { unavailable: HEADLESS.copy.secretServiceRequired };
    return keyFileProvision(d.root, HEADLESS.copy.whyNotLinux, d.warn);
  }
  const first = await lookup(run, d.root);
  if ('found' in first) return { key: first.found, state: 'secret-service', message: HEADLESS.copy.secretService };
  if ('unreachable' in first) {
    if (d.mode === 'secret-service') return { unavailable: `${HEADLESS.copy.secretServiceRequired} (${first.unreachable})` };
    return keyFileProvision(d.root, first.unreachable, d.warn);
  }
  if (d.mode === 'auto' && existsSync(join(d.root, HEADLESS.keyFile))) return keyFileProvision(d.root, 'a key file from an earlier start is kept', d.warn);
  const key = randomBytes(SECRETS.keyBytes);
  const stored = await run(['store', `--label=${HEADLESS.secretTool.label} (${d.root})`, ...attrs(d.root)], key.toString('base64'));
  const back = stored.code === 0 ? await lookup(run, d.root) : null;
  if (back && 'found' in back && back.found.equals(key)) return { key, state: 'secret-service', fresh: true, message: HEADLESS.copy.secretService };
  const why = `${HEADLESS.copy.whyNoSecretService}: could not store the key${stored.stderr.trim() ? ` (${stored.stderr.trim().split('\n')[0]})` : ''}`;
  if (d.mode === 'secret-service') return { unavailable: `${HEADLESS.copy.secretServiceRequired} (${why})` };
  return keyFileProvision(d.root, why, d.warn);
}
