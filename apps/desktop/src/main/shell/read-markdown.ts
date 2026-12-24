import { open, realpath } from 'node:fs/promises';
import { extname } from 'node:path';
import { FILES } from '@idx/protocol/config';
import { VIEWER } from '@idx/protocol/config-viewer';
import type { MarkdownRead } from '../../shared/bridge';

const READS: ReadonlySet<string> = new Set(VIEWER.readsOutside);

/**
 * IDX-917, IDX-1899: the text of a report, note or table that lives outside every project (a research note in a cache folder), so the viewer can
 * show it as a page. Read only, the kinds of `VIEWER.readsOutside` only, one regular file, at most FILES.readMaxBytes. Anything else is null.
 */
export async function readMarkdown(abs: string): Promise<MarkdownRead | null> {
  if (!abs.startsWith('/') || abs.includes('\0') || !READS.has(extname(abs).toLowerCase())) return null;
  let fh: Awaited<ReturnType<typeof open>> | undefined;
  try {
    const real = await realpath(abs);
    // The link's own name is not enough: `note.md` -> `~/.ssh/id_rsa` must not come back as text.
    if (!READS.has(extname(real).toLowerCase())) return null;
    fh = await open(real, 'r');
    const s = await fh.stat();
    if (!s.isFile()) return null;
    if (s.size > FILES.readMaxBytes) return { kind: 'too_large', size: s.size };
    const cap = FILES.readMaxBytes + 1;
    const buf = Buffer.alloc(cap);
    const { bytesRead } = await fh.read(buf, 0, cap, 0);
    if (bytesRead > FILES.readMaxBytes) return { kind: 'too_large', size: bytesRead };
    return { kind: 'text', text: buf.subarray(0, bytesRead).toString('utf8') };
  } catch { return null; } finally { await fh?.close(); }
}
