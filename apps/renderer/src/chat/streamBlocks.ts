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

const FENCE_LINE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

export interface StreamGrowth { text: string; done: string[]; tail: string; tailInFence: boolean }

export function splitStreamBlocks(text: string, growth?: StreamGrowth | null): StreamBlocks {
  // A token that does not end a line only lengthens the tail. Completed blocks stay the same strings.
  // `growth` is per reply, so two chats streaming at once do not share a tail.
  if (growth && text.startsWith(growth.text)) {
    const extra = text.slice(growth.text.length);
    // A fence closes on its own line. One more backtick can finish that line without a newline, so the tail is parsed again.
    if (!extra.includes('\n') && !(growth.tailInFence && /[`~]/.test(extra))) {
      const tail = growth.tail + extra;
      growth.text = text;
      growth.tail = tail;
      return { done: growth.done, tail, tailInFence: growth.tailInFence };
    }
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
    const m = FENCE_LINE.exec(line);
    if (m) {
      const marker = m[1]!;
      const rest = m[2] ?? '';
      // CommonMark: a fence closes only on the same mark, at least as long, with nothing else on the line.
      if (fence === null) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length && rest.trim() === '') fence = null;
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

/**
 * ticket 1499: a link still being written ("… and a [link](https://exa") shows only its words until its ")" arrives. Its raw address
 * used to be drawn as text, wrapped the line, and then the line folded back when the link closed: the reply jumped a line up and
 * down once per link while it streamed (live:motion, layout shift 0.19). An image still being written shows nothing yet. Inside an
 * inline code span nothing is changed.
 */
export function hidePartialLink(tail: string): string {
  const m = /(!?)\[([^[\]\n]*)\]\([^()\s]*$/.exec(tail);
  if (!m) return tail;
  const before = tail.slice(0, m.index);
  if ((before.match(/`/g) ?? []).length % 2 === 1) return tail;
  return before + (m[1] ? '' : m[2]);
}
