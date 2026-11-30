import { spawn } from 'node:child_process';
import { SNAPSHOTS, UNITS } from '@idx/protocol/config';
import { gitReadEnv } from '../git/safe-git.js';

/** What the project's own git says about one line. */
export interface CommittedLine { id: string; author: string; date: number; summary: string }

/**
 * IDX-684: the project's own `git blame` for a line that is older than the snapshots. Read-only: the file's content comes from the
 * snapshot (`--contents -`), nothing is written to the folder, the index or any ref (`GIT_OPTIONAL_LOCKS=0`). Null when the folder
 * is not a git work tree, git fails or is slow, or the line is not committed ("not committed yet" is `'uncommitted'`).
 */
export async function committedBlame(workTree: string, rel: string, content: Buffer, line: number): Promise<CommittedLine | 'uncommitted' | null> {
  const base: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith('GIT_')) base[k] = v;
  Object.assign(base, { GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_LITERAL_PATHSPECS: '1', LC_ALL: 'C' });
  // IDX-1411: the folder's clean / textconv / fsmonitor programs never run for a host blame (the snapshot bytes arrive on stdin).
  const env = await gitReadEnv(workTree, base);
  if (env === null) return null;
  return new Promise((done) => {
    let child;
    try {
      child = spawn('git', ['blame', '--porcelain', '--no-textconv', '--contents', '-', '-L', `${line},${line}`, '--', rel], { cwd: workTree, env, stdio: ['pipe', 'pipe', 'ignore'] });
    } catch { done(null); return; }
    const out: Buffer[] = [];
    const timer = setTimeout(() => child.kill('SIGKILL'), SNAPSHOTS.gitTimeoutMs);
    child.stdout.on('data', (b: Buffer) => out.push(b));
    child.on('error', () => { clearTimeout(timer); done(null); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) { done(null); return; }
      const text = Buffer.concat(out).toString('utf8');
      const id = /^([0-9a-f]{40,64}) /.exec(text)?.[1];
      if (!id) { done(null); return; }
      if (/^0+$/.test(id)) { done('uncommitted'); return; }
      const field = (name: string): string => new RegExp(`^${name} (.*)$`, 'm').exec(text)?.[1] ?? '';
      done({ id, author: field('author'), date: Number(field('author-time')) * UNITS.secondMs, summary: field('summary') });
    });
    child.stdin.on('error', () => undefined);
    child.stdin.end(content);
  });
}
