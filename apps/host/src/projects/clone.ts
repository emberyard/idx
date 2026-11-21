import { execFile } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { REMOTE_HOST } from '@idx/protocol/config-remote-host';
import { folderNameOk, gitRemoteUrlOk, repoNameFromUrl } from '@idx/protocol/remote-host';

const execFileAsync = promisify(execFile);

/** Narrower than promisify(execFile) so a test can pass a plain function. */
type GitExec = (
  file: string,
  args: readonly string[],
  options: { timeout: number; cwd: string; windowsHide: boolean },
) => Promise<{ stdout: string; stderr: string }>;

const defaultExec: GitExec = (file, args, options) => execFileAsync(file, [...args], options);

export interface CloneGitOptions {
  url: string;
  parent: string;
  name?: string | undefined;
  timeoutMs?: number;
  exec?: GitExec;
}

/** `git clone` into `parent` on this machine. No shell. The destination stays inside `parent`. */
export async function cloneGitRepo(opts: CloneGitOptions): Promise<string> {
  if (!gitRemoteUrlOk(opts.url)) throw new Error(REMOTE_HOST.copy.cloneFailed);
  if (!isAbsolute(opts.parent)) throw new Error('The parent folder must be an absolute path on this host.');
  const name = opts.name ?? repoNameFromUrl(opts.url);
  if (!folderNameOk(name)) throw new Error('The folder name can use letters, numbers, dots, underscores and dashes.');
  const root = resolve(opts.parent);
  const dest = resolve(join(root, name));
  if (dest !== root && !dest.startsWith(root + sep)) throw new Error('The folder must stay inside the parent folder.');
  mkdirSync(root, { recursive: true });
  const run = opts.exec ?? defaultExec;
  try {
    await run('git', ['clone', '--', opts.url, dest], { timeout: opts.timeoutMs ?? REMOTE_HOST.cloneTimeoutMs, cwd: root, windowsHide: true });
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') throw new Error('git is not available on this host.');
    const message = err instanceof Error ? err.message : '';
    if (/already exists/i.test(message)) throw new Error('That folder already exists on this host.');
    throw new Error(REMOTE_HOST.copy.cloneFailed);
  }
  return dest;
}
