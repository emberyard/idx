import type { UUID } from 'node:crypto';
import { readFile as fsReadFile } from 'node:fs/promises';
import { extname } from 'node:path';
import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';

const MEDIA_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' } as const;
type ImageMediaType = (typeof MEDIA_TYPES)[keyof typeof MEDIA_TYPES];

export class UnsupportedImageError extends Error { name = 'UnsupportedImageError'; }
export type ReadFileFn = (path: string) => Promise<Buffer>;

export function mediaTypeFor(path: string): ImageMediaType {
  const ext = extname(path).toLowerCase();
  const type = (MEDIA_TYPES as Record<string, ImageMediaType | undefined>)[ext];
  if (type === undefined) throw new UnsupportedImageError(`Unsupported image type "${ext}" for ${path}`);
  return type;
}

/**
 * IDX-689: every message IDX sends is typed by the person, so it says so (`origin: { kind: 'human' }`). Without it the CLI treats the
 * message as unattributed (docs, SDKUserMessage `priority`, read 28 Oct 2026): Send now (`priority: 'now'`) then interrupts the turn
 * instead of moving a running shell command or sub-agent to the background and reading the message in the same turn (CLI 2.1.286+).
 */
const HUMAN = { kind: 'human' } as const;

/**
 * A picture that cannot be read at send time (a temporary screenshot cleaned up, a Retry after a restart) is left out and its path
 * is added to `unread`; the text still goes, like the other drivers. An unsupported picture type still throws.
 */
export async function buildUserMessage(args: {
  uuid: UUID; text: string; imagePaths: readonly string[]; readFile?: ReadFileFn | undefined; unread?: string[] | undefined;
}): Promise<SDKUserMessage> {
  const read: ReadFileFn = args.readFile ?? ((p) => fsReadFile(p));
  const loaded = await Promise.all(args.imagePaths.map(async (path) => {
    const media_type = mediaTypeFor(path);
    try {
      return { type: 'image' as const, source: { type: 'base64' as const, media_type, data: (await read(path)).toString('base64') } };
    } catch {
      args.unread?.push(path);
      return null;
    }
  }));
  const images = loaded.filter((x): x is NonNullable<typeof x> => x !== null);
  if (images.length === 0) {
    return { type: 'user', message: { role: 'user', content: args.text }, parent_tool_use_id: null, uuid: args.uuid, origin: HUMAN };
  }
  const textBlocks = args.text.length > 0 ? [{ type: 'text' as const, text: args.text }] : [];
  return { type: 'user', message: { role: 'user', content: [...textBlocks, ...images] }, parent_tool_use_id: null, uuid: args.uuid, origin: HUMAN };
}
