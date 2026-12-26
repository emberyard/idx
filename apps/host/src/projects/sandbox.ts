import { cp, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { QUICK_CHAT_FOLDER_SLUG_MAX, QUICK_CHAT_FOLDER_WORDS, QUICK_CHAT_ID_LENGTH, QUICK_CHAT_NAME_PREFIX, SANDBOX_SLUG_MAX } from '@idx/protocol/config';
import { hideSecrets } from '@idx/protocol/secret-mask';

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

const ID_ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';

function shortId(random: () => number): string {
  let id = '';
  for (let i = 0; i < QUICK_CHAT_ID_LENGTH; i++) id += ID_ALPHABET[Math.floor(random() * ID_ALPHABET.length)] ?? 'x';
  return id;
}

/** `chat-<short id>`: the generated name of a quick chat until its first prompt titles it. */
export function quickChatName(random: () => number = Math.random): string {
  return `${QUICK_CHAT_NAME_PREFIX}-${shortId(random)}`;
}

/**
 * IDX-61: the folder of a quick chat started from a prompt, readable in Finder and the terminal:
 * `2026-10-13-fix-the-login-redirect-k3m9qa` (local date, the prompt's first words, a short id so two
 * chats with the same opening never collide). A prompt with no usable words gives `<date>-chat-<id>`.
 */
export function quickChatFolderName(prompt: string, now: Date, random: () => number = Math.random): string {
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const words = prompt.replace(/\s+/g, ' ').trim().split(' ').slice(0, QUICK_CHAT_FOLDER_WORDS).join(' ');
  const raw = sandboxSlug(words.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')).replace(/[._]+/g, '-').replace(/-+/g, '-');
  const slug = raw === 'sandbox' && !/sandbox/i.test(words) ? QUICK_CHAT_NAME_PREFIX
    : raw.slice(0, QUICK_CHAT_FOLDER_SLUG_MAX).replace(/-+$/, '') || QUICK_CHAT_NAME_PREFIX;
  return `${date}-${slug}-${shortId(random)}`;
}

/**
 * A whitespace-collapsed excerpt of a prompt, at most `max` characters (the list preview; titles use chat-title.ts), cut at a
 * word boundary when one is reasonably close, with an ellipsis when cut. Empty when there is no text.
 */
export function titleFromPrompt(text: string, max: number): string {
  const flat = hideSecrets(text).replace(/\s+/g, ' ').trim();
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
