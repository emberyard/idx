import { execFile } from 'node:child_process';

/** The path the supervisor spawns (`paths.ts` resolveHostCommand): `<app>/node_modules/@idx/host/dist/main.js`. */
export const HOST_ENTRY_MARK = '@idx/host/dist/main.js';

/** IDX-1411: does the process command line name the IDX host entry? Pure, for tests. */
export function isHostCommandLine(command: string): boolean {
  return command.includes(HOST_ENTRY_MARK);
}

/**
 * IDX-1411: is `pid` really an IDX host (`ps -o command= -p <pid>` names the host entry)? host.json is a file any process of this user can
 * write, so a pid read from it is never signalled unless this says yes. Any failure (no such pid, ps missing, timeout) is "no".
 */
export function isHostProcess(pid: number): Promise<boolean> {
  return new Promise((resolve) => {
    if (!Number.isInteger(pid) || pid <= 0) { resolve(false); return; }
    execFile('ps', ['-o', 'command=', '-p', String(pid)], { timeout: 3000 }, (err, stdout) => {
      resolve(err === null && isHostCommandLine(stdout));
    });
  });
}
