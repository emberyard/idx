// Ticket 1863: launchd never trims its job's output file. It holds the file open for appending, so the file is rewritten in place
// (same inode): launchd's next write lands at the new end. A rename would leave it writing to the old file.
import { closeSync, openSync, readSync, statSync, writeFileSync } from 'node:fs';

/** Cuts `file` to at most its last `keepBytes` bytes, from a line start. False when there was nothing to do. */
export function trimLog(file, keepBytes) {
  let size;
  try { size = statSync(file).size; } catch { return false; }
  if (size <= keepBytes) return false;
  const tail = Buffer.alloc(keepBytes);
  const fd = openSync(file, 'r');
  let n;
  try { n = readSync(fd, tail, 0, keepBytes, size - keepBytes); } finally { closeSync(fd); }
  const nl = tail.indexOf(10);
  writeFileSync(file, tail.subarray(nl >= 0 && nl < n - 1 ? nl + 1 : 0, n));
  return true;
}
