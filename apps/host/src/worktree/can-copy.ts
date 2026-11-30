/** A folder can be copied only when it is a work tree with a current revision. Anything else answers on its own. */

export type GitProbe = (cwd: string, args: readonly string[]) => Promise<string>;

export async function projectCanBeCopied(git: GitProbe, path: string): Promise<boolean> {
  try {
    const inside = (await git(path, ['rev-parse', '--is-inside-work-tree'])).trim();
    if (inside !== 'true') return false;
    const sha = (await git(path, ['rev-parse', '--verify', 'HEAD'])).trim();
    return sha.length > 0;
  } catch {
    return false;
  }
}
