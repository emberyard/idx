import { open, realpath } from 'node:fs/promises';
import { extname } from 'node:path';
import { FILES } from '@idx/protocol/config';
import type { MarkdownRead } from '../../shared/bridge';

const MARKDOWN_EXT: ReadonlySet<string> = new Set(['.md', '.markdown', '.mdx']);

/**
 * IDX-917: the text of a markdown note that lives outside every project (a research note in a cache folder), so Details can show it
 * as a page. Read only, markdown extensions only, one regular file, at most FILES.readMaxBytes. Anything else is null.
 */
export async function readMarkdown(abs: string): Promise<MarkdownRead | null> {
  if (!abs.startsWith('/') || abs.includes('\0') || !MARKDOWN_EXT.has(extname(abs).toLowerCase())) return null;
  let fh: Awaited<ReturnType<typeof open>> | undefined;
  try {
    const real = await realpath(abs);
    // The link's own name is not enough: `note.md` -> `~/.ssh/id_rsa` must not come back as text.
    if (!MARKDOWN_EXT.has(extname(real).toLowerCase())) return null;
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
