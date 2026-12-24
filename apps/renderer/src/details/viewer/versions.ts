import type { ToolCall } from '../../chat/timeline';
import { editPairs, str } from '../../chat/toolSteps';

/** ticket 1899: one earlier state of a file, rebuilt from the chat's own Write and Edit steps. */
export interface FileVersion { n: number; text: string; at: number | null }

/**
 * Every state the chat itself wrote, oldest first, one per answer step. It starts at a Write (the whole text is known then) and applies each Edit
 * after it. An edit whose old text is not there means something else changed the file in between: the versions before it are kept and the
 * chain waits for the next Write, so a version shown is always one that really was on disk.
 */
export function versionsOf(edits: readonly ToolCall[]): FileVersion[] {
  const out: FileVersion[] = [];
  let text: string | null = null;
  for (const c of edits) {
    if (c.isError || c.output === null) continue;
    if (c.name === 'Write') text = str(c.input, 'content') ?? null;
    else if (text !== null) {
      const all = (c.input as { replace_all?: unknown } | null)?.replace_all === true;
      for (const { before: old, after: next } of editPairs(c.name, c.input)) {
        if (text === null) break;
        if (old === '' || !text.includes(old)) { text = null; break; }
        const at: number = text.indexOf(old);
        text = all ? text.split(old).join(next) : `${text.slice(0, at)}${next}${text.slice(at + old.length)}`;
      }
    }
    if (text !== null && text !== out.at(-1)?.text) out.push({ n: out.length + 1, text, at: c.endedAt ?? c.startedAt ?? null });
  }
  return out;
}
