import { INTERRUPT } from './config.js';
import type { SendInput } from './driver.js';

/**
 * IDX-1626: messages sent together stay separate. A driver whose agent takes one input per turn (Gemini and Cursor over ACP, the Gemini
 * terminal) gets `SendInput.bundle` and builds ONE prompt from it with `buildBundle`: every message keeps its own thread row and its own pictures,
 * and the prompt marks where each one starts and ends. Everything the wording says lives in `INTERRUPT.bundle`.
 */
export interface BundleItem {
  /** What the thread shows for this message. */
  text: string;
  imagePaths: string[];
  /** What the agent reads for this message (the header and picture note around `text`); equals `text` for a lone message. */
  promptText: string;
}

const clock = (ts: number | undefined): string | null => {
  if (ts === undefined || !Number.isFinite(ts)) return null;
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** The messages of one send: a single item for an ordinary send, one per message for a bundle (two or more). */
export function bundleItems(input: Pick<SendInput, 'text' | 'imagePaths' | 'bundle'>): BundleItem[] {
  const b = input.bundle;
  if (b === undefined || b.length < 2) return [{ text: input.text, imagePaths: [...(input.imagePaths ?? [])], promptText: input.text }];
  let seen = 0;
  return b.map((m, i) => {
    const imagePaths = [...(m.imagePaths ?? [])];
    const lines = [i === 0 ? `${INTERRUPT.bundle.intro(b.length)}\n\n` : '', INTERRUPT.bundle.header(i + 1, b.length, clock(m.ts)), m.text];
    if (imagePaths.length > 0) lines.push(INTERRUPT.bundle.pictures(seen + 1, seen + imagePaths.length));
    seen += imagePaths.length;
    return { text: m.text, imagePaths, promptText: lines.filter((l) => l !== '').join('\n') };
  });
}

/**
 * Builds the prompt blocks of a send, message by message, so every picture sits inside its own message's section. `build` is the driver's own
 * text + pictures builder. `unread[i]` = the pictures of message i that could not be read.
 */
export async function buildBundle<B>(
  input: Pick<SendInput, 'text' | 'imagePaths' | 'bundle'>,
  build: (text: string, images: string[]) => Promise<{ blocks: B[]; unread: string[] }>,
  images: (item: BundleItem) => string[] = (item) => item.imagePaths,
): Promise<{ items: BundleItem[]; blocks: B[]; unread: string[][] }> {
  const items = bundleItems(input);
  const blocks: B[] = [];
  const unread: string[][] = [];
  for (const item of items) {
    const p = await build(item.promptText, images(item));
    blocks.push(...p.blocks);
    unread.push(p.unread);
  }
  return { items, blocks, unread };
}
