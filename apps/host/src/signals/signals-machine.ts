import { execFile } from 'node:child_process';

/** The macOS version (`sw_vers -productVersion`), read once in the background with a short limit. Rejects when it cannot be read. */
export function macProductVersion(): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('/usr/bin/sw_vers', ['-productVersion'], { timeout: 3000, encoding: 'utf8' }, (err, out) => (err ? reject(err) : resolve(out.trim())));
  });
}
