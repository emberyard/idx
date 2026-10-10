import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { HostCommand } from '../paths';
import type { ChildLike } from './supervisor';

/** Spawns the host with stdout/stderr appended to a log file (the host never prints its token). */
export function createHostSpawner(logPath: string): (cmd: HostCommand) => ChildLike {
  mkdirSync(dirname(logPath), { recursive: true });
  const out = createWriteStream(logPath, { flags: 'a' });
  return (cmd) => {
    const child = spawn(cmd.command, cmd.args, {
      env: { ...process.env, ...cmd.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout?.pipe(out, { end: false });
    child.stderr?.pipe(out, { end: false });
    return child;
  };
}
