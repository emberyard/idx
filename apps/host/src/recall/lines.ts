import { open } from 'node:fs/promises';
import { RECALL } from '@idx/protocol/config-recall';

/**
 * IDX-920: reads a file line by line from a byte offset, in fixed chunks, never holding more than one chunk plus one line. A line longer
 * than `maxLineBytes` (a pasted image, a huge tool result) is skipped without being kept. Only complete lines are handed out: a last line
 * with no newline yet (a CLI still writing it) is left for the next pass, and the returned offset is where that line starts.
 * The file is opened for reading only ('r'); nothing is ever written.
 */
const NEWLINE = '\n'.charCodeAt(0);

export interface LineRead {
  /** Byte offset just after the last complete line read (where the next pass starts). */
  offset: number;
  /** Lines skipped for being longer than the limit. */
  skipped: number;
}

export async function readLinesFrom(
  file: string,
  from: number,
  onLine: (line: string) => void | Promise<void>,
  opts: { chunkBytes?: number; maxLineBytes?: number; untilBytes?: number } = {},
): Promise<LineRead> {
  const chunkBytes = opts.chunkBytes ?? RECALL.limits.chunkBytes;
  const maxLine = opts.maxLineBytes ?? RECALL.limits.maxLineBytes;
  const fh = await open(file, 'r');
  try {
    const end = opts.untilBytes ?? (await fh.stat()).size;
    const buf = Buffer.allocUnsafe(chunkBytes);
    let pos = from;
    /** The bytes of the line being collected (only while it is under the limit). */
    let parts: Buffer[] = [];
    let partBytes = 0;
    let tooLong = false;
    let skipped = 0;
    let committed = from;
    while (pos < end) {
      const { bytesRead } = await fh.read(buf, 0, Math.min(chunkBytes, end - pos), pos);
      if (bytesRead <= 0) break;
      let i = 0;
      while (i < bytesRead) {
        const nl = buf.indexOf(NEWLINE, i);
        const stop = nl === -1 || nl >= bytesRead ? bytesRead : nl;
        const len = stop - i;
        if (!tooLong) {
          if (partBytes + len > maxLine) { tooLong = true; parts = []; partBytes = 0; }
          else if (len > 0) { parts.push(Buffer.from(buf.subarray(i, stop))); partBytes += len; }
        }
        if (stop === bytesRead) { i = bytesRead; break; }
        // A complete line ends at `stop`.
        if (tooLong) skipped++;
        else if (partBytes > 0) await onLine(Buffer.concat(parts, partBytes).toString('utf8'));
        committed = pos + stop + 1;
        parts = [];
        partBytes = 0;
        tooLong = false;
        i = stop + 1;
      }
      pos += bytesRead;
    }
    return { offset: committed, skipped };
  } finally {
    await fh.close();
  }
}

/** Reads the first `bytes` of a file (for a cheap "was it replaced?" check and for headers). Read-only. */
export async function readHead(file: string, bytes: number): Promise<string> {
  const fh = await open(file, 'r');
  try {
    const buf = Buffer.alloc(bytes);
    const { bytesRead } = await fh.read(buf, 0, bytes, 0);
    return buf.subarray(0, bytesRead).toString('utf8');
  } finally {
    await fh.close();
  }
}
