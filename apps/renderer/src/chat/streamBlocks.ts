/**
 * Splits a streaming markdown reply into blocks that can no longer change and a tail that still grows.
 * A block ends at a blank line outside a code fence. Completed blocks are parsed once (memoised by their
 * text); only the tail is re-rendered as the reply streams, so the per-frame cost stays flat as it grows.
 */
export interface StreamBlocks {
  /** Complete blocks, each a standalone markdown chunk. */
  done: string[];
  /** The block still being written (may be empty). */
  tail: string;
  /** The tail sits inside an unclosed ``` / ~~~ fence: show it as plain code until the fence closes. */
  tailInFence: boolean;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

export interface StreamGrowth { text: string; done: string[]; tail: string; tailInFence: boolean }

export function splitStreamBlocks(text: string, growth?: StreamGrowth | null): StreamBlocks {
  // A token that does not end a line only lengthens the tail. Completed blocks stay the same strings.
  // `growth` is per reply, so two chats streaming at once do not share a tail.
  if (growth && text.startsWith(growth.text) && !text.slice(growth.text.length).includes('\n')) {
    const tail = growth.tail + text.slice(growth.text.length);
    growth.text = text;
    growth.tail = tail;
    return { done: growth.done, tail, tailInFence: growth.tailInFence };
  }
  const fresh = splitFresh(text);
  if (growth) { growth.text = text; growth.done = fresh.done; growth.tail = fresh.tail; growth.tailInFence = fresh.tailInFence; }
  return fresh;
}

function splitFresh(text: string): StreamBlocks {
  const done: string[] = [];
  const lines = text.split('\n');
  let start = 0;
  let fence: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const f = FENCE.exec(line)?.[1];
    if (f) {
      if (fence === null) fence = f[0]!;
      else if (f[0] === fence) fence = null;
      continue;
    }
    // A blank line ends a block only when what follows is not still part of it. The last line can still
    // grow, so a block closes only on a blank line that has a line after it.
    if (fence === null && line.trim() === '' && i < lines.length - 1) {
      const block = lines.slice(start, i).join('\n');
      if (block.trim() !== '') done.push(block);
      start = i + 1;
    }
  }
  return { done, tail: lines.slice(start).join('\n'), tailInFence: fence !== null };
}
