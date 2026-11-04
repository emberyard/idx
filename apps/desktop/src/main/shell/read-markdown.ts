import { readFile, stat } from 'node:fs/promises';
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
  try {
    const s = await stat(abs);
    if (!s.isFile()) return null;
    if (s.size > FILES.readMaxBytes) return { kind: 'too_large', size: s.size };
    return { kind: 'text', text: await readFile(abs, 'utf8') };
  } catch { return null; }
}
