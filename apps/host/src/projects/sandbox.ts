import { cp, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { AUTO_TITLE_MAX_CHARS, QUICK_CHAT_ID_LENGTH, QUICK_CHAT_NAME_PREFIX, SANDBOX_SLUG_MAX } from '@idx/protocol/config';

export function sandboxSlug(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, SANDBOX_SLUG_MAX)
    .replace(/[-.]+$/, '');
  return slug || 'sandbox';
}

export function defaultSandboxName(ts: number): string {
  const d = new Date(ts);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `sandbox-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

const ID_ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';

/** `chat-<short id>`: the generated name of a quick chat until its first prompt titles it. */
export function quickChatName(random: () => number = Math.random): string {
  let id = '';
  for (let i = 0; i < QUICK_CHAT_ID_LENGTH; i++) id += ID_ALPHABET[Math.floor(random() * ID_ALPHABET.length)] ?? 'x';
  return `${QUICK_CHAT_NAME_PREFIX}-${id}`;
}

/**
 * A project name from a first prompt: whitespace collapsed, at most AUTO_TITLE_MAX_CHARS, cut at a
 * word boundary when one is reasonably close, with an ellipsis when cut. Empty when there is no text.
 */
export function titleFromPrompt(text: string, max = AUTO_TITLE_MAX_CHARS): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const space = cut.lastIndexOf(' ');
  const head = (space >= max / 2 ? cut.slice(0, space) : cut).replace(/[\s.,;:!?-]+$/, '');
  return `${head}…`;
}

/** True only for paths strictly inside `root`. Case-insensitive (APFS default). */
export function isSandboxPath(path: string, root: string): boolean {
  const p = path.toLowerCase().replace(/\/+$/, '');
  const r = root.toLowerCase().replace(/\/+$/, '');
  return p.startsWith(`${r}/`) && p.length > r.length + 1;
}

export function uniqueChildPath(root: string, slug: string, taken: (path: string) => boolean): string {
  let candidate = join(root, slug);
  for (let n = 2; taken(candidate); n++) candidate = join(root, `${slug}-${n}`);
  return candidate;
}

export interface MoveOps {
  rename(src: string, dest: string): Promise<void>;
  cp(src: string, dest: string, opts: { recursive: true; errorOnExist: true; force: false; verbatimSymlinks: true }): Promise<void>;
  rm(path: string, opts: { recursive: true; force: true }): Promise<void>;
}

const realOps: MoveOps = { rename, cp, rm };

export async function moveDir(src: string, dest: string, ops: MoveOps = realOps): Promise<void> {
  try {
    await ops.rename(src, dest);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err;
    await ops.cp(src, dest, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });
    await ops.rm(src, { recursive: true, force: true });
  }
}
