import { DETAILS } from '#config';
import type { TimelineItem, ToolCall } from '../chat/timeline';
import { editPairs, mcpName } from '../chat/toolSteps';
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
    else if (it.kind === 'agent') {
      out.push({ call: it.call, live: it.live });
      for (const e of it.steps) { if (e.kind === 'tool') out.push({ call: e.call, live: it.live }); }
    }
  }
  return out;
}

export const findCall = (items: readonly TimelineItem[], id: string): FoundCall | undefined => allCalls(items).find((c) => c.call.id === id);
