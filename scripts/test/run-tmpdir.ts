import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * ticket 1867: each test run gets its own temp folder (workers inherit TMPDIR), and only that folder is removed at the end, passing or
 * failing. Tests that forget to clean up can no longer fill the disk. The name is short because unix socket paths have a length limit.
 */
export default function setup(): () => void {
  const before = process.env.TMPDIR;
  const own = mkdtempSync(join(tmpdir(), 'it-'));
  process.env.TMPDIR = own;
  return () => {
    if (before === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = before;
    rmSync(own, { recursive: true, force: true, maxRetries: 3 });
  };
}
