import { HOOK_BLOCK } from '#config';
import type { NoticePart, ToolCall } from './timeline';

/** ticket 313: what a hook said when it refused a tool call. */
export interface HookBlock {
  /** "PreToolUse" */
  event: string;
  /** The tool the hook blocked ("Agent"), when it says. */
  tool: string | null;
  /** The hook's file name ("require_subtask.sh"), when it says. */
  file: string | null;
  /** The hook's own message. */
  message: string;
}

const RESULT = new RegExp(HOOK_BLOCK.resultPattern);

/** "/repo/.claude/require_subtask.sh --strict" → "require_subtask.sh"; "" → null. */
export function hookFileName(command: string | null | undefined): string | null {
  const c = (command ?? '').trim();
  if (c === '') return null;
  const tail = c.split('/').pop() ?? c;
  const tokens = tail.trim().split(/\s+/);
  const file = tokens.find((t) => /\.[A-Za-z0-9]+$/.test(t)) ?? tokens[0];
  return file ? file.replace(/^["']|["']$/g, '') : null;
}

/** A tool result that is a hook's refusal ("PreToolUse:Agent hook error: [<command>]: <message>"), else null. */
export function parseHookDenial(output: string | null | undefined): HookBlock | null {
  if (!output) return null;
  const m = RESULT.exec(output);
  if (!m) return null;
  return { event: m[1]!, tool: m[2] ?? null, file: hookFileName(m[3]), message: (m[4] ?? '').trim() };
}

/** A tool call a hook of the user's refused (an error result with the hook's text): blocked, not failed. */
export const isHookDenied = (call: Pick<ToolCall, 'isError' | 'output'>): boolean => call.isError && parseHookDenial(call.output) !== null;

/** A "Blocked by <event> hook" notice from the CLI (the only hook notice with the warning tone). */
export const isHookBlockNotice = (p: NoticePart): boolean => p.kind === 'hook' && p.tone === 'warning';

/** The notice's hook name ("PreToolUse:Agent", first line of its detail) and message (the rest). */
export function blockOfNotice(p: NoticePart): HookBlock {
  const lines = (p.detail ?? '').split('\n');
  const named = /^([A-Za-z]+)(?::([\w.*|-]+))?$/.exec(lines[0]?.trim() ?? '');
  const rest = (named ? lines.slice(1) : lines).join('\n').trim();
  const titled = /^Blocked by (\w+) hook/.exec(p.title);
  // The message may itself carry the CLI's "[<command>]:" prefix.
  const inner = /^\[([^\]]*)\]:?\s*([\s\S]*)$/.exec(rest);
  return { event: named?.[1] ?? titled?.[1] ?? 'hook', tool: named?.[2] ?? null, file: hookFileName(inner?.[1]), message: (inner ? inner[2]! : rest).trim() };
}

/** Two block notices say the same thing (same title and text): one row with a count. */
export const sameBlock = (a: NoticePart, b: NoticePart): boolean => isHookBlockNotice(a) && isHookBlockNotice(b) && a.title === b.title && (a.detail ?? '') === (b.detail ?? '');
