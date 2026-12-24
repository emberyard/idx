import { INTERRUPT, PHONE_CHAT_V2, PHONE_CHAT_LAB_ID } from '@idx/protocol/config';
import { phoneLabFromSnapshot } from '@idx/protocol/config-phone-v2';
import type { Message, Permission } from '@idx/protocol/schemas';

/** IDX-746 P6: pure helpers behind the phone's Chat v2 screen (no React, no platform). */

export type Risk = 'low' | 'medium' | 'high';

/** The Mac's judge level as the phone shows it. No level reads as medium: a confirm sheet, never claimed to be low. */
export function riskOf(p: Pick<Permission, 'risk'>): Risk {
  const level = p.risk?.level;
  return level ? PHONE_CHAT_V2.riskOf[level] : 'medium';
}

/** High risk used to be a press-and-hold. It now shares the confirm sheet with medium (`allowPath`). */
export const needsHold = (p: Pick<Permission, 'risk'>): boolean => riskOf(p) === 'high';

/** Low risk: Allow waits on an Undo toast. Medium, high, and an unrated request: a confirm sheet that shows the command. */
export function allowPath(p: Pick<Permission, 'risk'>): 'undo' | 'confirm' {
  return riskOf(p) === 'low' ? 'undo' : 'confirm';
}

/**
 * Whether Chat v2 is on for this chat's project. No snapshot yet (or `labs.get` failed) stays Off.
 * A snapshot that omits the finished row is On. Limited still means only the chosen projects.
 */
export function chatV2On(rows: ReadonlyArray<{ id: string; state: string; projects: readonly string[] }> | null | undefined, projectId: string | null | undefined): boolean {
  return phoneLabFromSnapshot(rows, PHONE_CHAT_LAB_ID, { limited: 'projects', projectId: projectId ?? null });
}

export interface DiffLine { kind: 'add' | 'del' | 'ctx'; text: string }
export interface DiffView { file: string; added: number; removed: number; lines: DiffLine[] }

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const rec = (v: unknown): Record<string, unknown> | undefined => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : undefined);
const split = (t: string): string[] => (t === '' ? [] : t.replace(/\n$/, '').split('\n'));

/**
 * The change a file tool asks for, as a read-only diff: Edit (old -> new), MultiEdit (each edit), Write (all new). It shows the
 * tool's own strings and never reads a file. Not a file tool, or an input that does not fit = null.
 */
export function diffOf(name: string, input: unknown): DiffView | null {
  if (!PHONE_CHAT_V2.editTools.includes(name)) return null;
  const i = rec(input);
  if (!i) return null;
  const file = str(i.file_path) ?? str(i.notebook_path) ?? str(i.path) ?? '';
  const lines: DiffLine[] = [];
  const edit = (oldS: string | undefined, newS: string | undefined) => {
    for (const t of split(oldS ?? '')) lines.push({ kind: 'del', text: t });
    for (const t of split(newS ?? '')) lines.push({ kind: 'add', text: t });
  };
  if (name === 'MultiEdit' && Array.isArray(i.edits)) {
    for (const e of i.edits) { const r = rec(e); if (r) edit(str(r.old_string), str(r.new_string)); }
  } else if (name === 'Write') {
    edit(undefined, str(i.content));
  } else if (name === 'NotebookEdit') {
    edit(undefined, str(i.new_source));
  } else {
    edit(str(i.old_string), str(i.new_string));
  }
  if (lines.length === 0) return null;
  return { file, added: lines.filter((l) => l.kind === 'add').length, removed: lines.filter((l) => l.kind === 'del').length, lines };
}

/** The last `max` lines of an output (the end of a test run is what matters), with how many were left out above. */
export function tail(output: string, max: number = PHONE_CHAT_V2.outputMaxLines): { lines: string[]; hidden: number } {
  const all = output.replace(/\s+$/, '').split('\n');
  if (output.trim() === '') return { lines: [], hidden: 0 };
  return all.length <= max ? { lines: all, hidden: 0 } : { lines: all.slice(-max), hidden: all.length - max };
}

export type ToolState = 'running' | 'done' | 'failed';
/** IDX-1899: the Mac sent only the end of this output: how big all of it is, and how to ask for it (`session.toolOutput`). */
export interface OutputCut { lines: number; chars: number; failure?: string | undefined; ask: { id: string; messageId: string; toolUseId: string } }
export interface ToolCardData { id: string; name: string; input: unknown; state: ToolState; output: string; diff: DiffView | null; cut?: OutputCut }

/** The cut of one tool result, with the ids that fetch the rest; undefined when all of it is here. */
export function cutOf(m: Pick<Message, 'id' | 'sessionId'>, p: Message['parts'][number]): OutputCut | undefined {
  return p.type === 'tool_result' && p.cut ? { ...p.cut, ask: { id: m.sessionId, messageId: m.id, toolUseId: p.id } } : undefined;
}

/** Every tool call in a message list with its result (the result row is a later `tool` message, matched by id). */
export function toolCardsOf(messages: readonly Message[]): Map<string, ToolCardData> {
  const results = new Map<string, { output: string; isError: boolean; cut: OutputCut | undefined }>();
  for (const m of messages) for (const p of m.parts) if (p.type === 'tool_result' && p.streaming !== true) results.set(p.id, { output: p.output, isError: p.isError && !INTERRUPT.cliNote.test(p.output) /* he stopped it: that is not a step that failed */, cut: cutOf(m, p) });
  // A background helper's call is answered at once ("launched"); its task row says whether it still runs. The newest row wins.
  const tasks = new Map<string, string>();
  for (const m of messages) for (const p of m.parts) if (p.type === 'task' && p.toolUseId) tasks.set(p.toolUseId, p.status);
  const out = new Map<string, ToolCardData>();
  for (const m of messages) {
    for (const p of m.parts) {
      if (p.type !== 'tool_use') continue;
      const r = results.get(p.id);
      const task = tasks.get(p.id);
      out.set(p.id, { id: p.id, name: p.name, input: p.input, state: task === 'running' ? 'running' : task === 'failed' ? 'failed' : r ? (r.isError ? 'failed' : 'done') : 'running', output: r?.output ?? '', diff: diffOf(p.name, p.input), ...(r?.cut ? { cut: r.cut } : {}) });
    }
  }
  return out;
}
