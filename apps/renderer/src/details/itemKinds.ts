import { DETAILS } from '#config';
import type { TimelineItem, ToolCall } from '../chat/timeline';
import { CHAT_LINKS } from '#config';
import { resolveMentioned, sentFiles } from '../chat/links';
import { editPairs, mcpName, str } from '../chat/toolSteps';
import { isLongOutput } from './outputFacts';
import type { ItemKind, ItemRef } from './itemRef';

/**
 * ticket 261/262: which tool calls earn an Open button (design: only items that are long, live, structured or files; a one-line Read or a
 * 3-line Bash stays a plain row), and how a reference finds its call again in the transcript.
 */
export function kindOfCall(call: ToolCall): Exclude<ItemKind, 'agent'> | null {
  const { name } = call;
  if (name === DETAILS.planTool) return 'plan';
  if (name === DETAILS.todoTool) return 'todos';
  if (DETAILS.diffTools.includes(name)) return editPairs(name, call.input).length > 0 ? 'diff' : null;
  if (DETAILS.outputTools.includes(name) || mcpName(name) !== null) {
    if (call.output === null) return null;
    return isLongOutput(call) ? 'output' : null;
  }
  return null;
}

/** The reference a tool step opens: a Todo step always opens the chat's one checklist. */
export function refOfCall(call: ToolCall): ItemRef | null {
  const kind = kindOfCall(call);
  if (!kind) return null;
  return { kind, id: kind === 'todos' ? DETAILS.todosLatestId : call.id };
}

export interface FoundCall { call: ToolCall; live: boolean }

/** Every tool call in the loaded transcript, in thread order: work steps, sub-agent calls and their steps. */
export function allCalls(items: readonly TimelineItem[]): FoundCall[] {
  const out: FoundCall[] = [];
  for (const it of items) {
    if (it.kind === 'work') for (const e of it.entries) { if (e.kind === 'tool') out.push({ call: e.call, live: it.live }); }
    else if (it.kind === 'shell') out.push({ call: it.call, live: it.part.status === 'running' });
    else if (it.kind === 'agent') {
      out.push({ call: it.call, live: it.live });
      for (const e of it.steps) { if (e.kind === 'tool') out.push({ call: e.call, live: it.live }); }
    }
  }
  return out;
}

/** The file a call edited or wrote (absolute), or null. */
export const editedPath = (call: ToolCall): string | null =>
  DETAILS.diffTools.includes(call.name) ? str(call.input, 'file_path') ?? str(call.input, 'notebook_path') ?? null : null;

/** Every file the chat wrote, edited or sent, absolute, in thread order, each once. */
export function chatFiles(items: readonly TimelineItem[], root: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (p: string | null) => { if (p && !seen.has(p)) { seen.add(p); out.push(p); } };
  for (const { call } of allCalls(items)) {
    add(editedPath(call));
    if (call.name === CHAT_LINKS.sendFileTool && call.output !== null && !call.isError) for (const f of sentFiles(call.input)?.files ?? []) add(resolveMentioned(root, f));
  }
  return out;
}

/** The edit calls that touched one file, oldest first (the Changes tab). */
export const editsOf = (items: readonly TimelineItem[], path: string): ToolCall[] =>
  allCalls(items).map((c) => c.call).filter((c) => editedPath(c) === path);

export const findCall = (items: readonly TimelineItem[], id: string): FoundCall | undefined => allCalls(items).find((c) => c.call.id === id);
