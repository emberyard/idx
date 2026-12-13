import { DETAILS } from '#config';
/**
 * ticket 257: what the Details panel shows is a REFERENCE into the stored transcript, never a copy: a kind and the id the folds
 * already use (a tool call's tool_use id). Content is resolved when it is shown, so a restart, a resume or an archive loses
 * nothing, and an id whose messages are gone reads "no longer available".
 *
 * Kinds: `agent` (an Agent call), `output` (a long or failed tool result), `diff` (an Edit / Write call), `plan` (ExitPlanMode),
 * `todos` (the chat's checklist; its one id is `DETAILS.todosLatestId`, so it updates in place), `file` (an absolute path: Preview, Source, Changes),
 * `job` (ticket 1410: a background job's log, by its task id; the host reads the job's own file, live while it runs), `reply` (ticket 1724: a finished background agent's report, by its thread row's id).
 */
export const ITEM_KINDS = ['agent', 'output', 'diff', 'plan', 'todos', 'file', 'job', 'reply'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
export interface ItemRef { kind: ItemKind; id: string }

export const itemKey = (r: ItemRef): string => `${r.kind}:${r.id}`;
export const sameItem = (a: ItemRef | null | undefined, b: ItemRef | null | undefined): boolean => !!a && !!b && a.kind === b.kind && a.id === b.id;

const KINDS: readonly string[] = ITEM_KINDS;
/** A reference read back from storage (untrusted): the shape or null. */
export function parseItemRef(v: unknown): ItemRef | null {
  if (!v || typeof v !== 'object') return null;
  const { kind, id } = v as Record<string, unknown>;
  return typeof kind === 'string' && KINDS.includes(kind) && typeof id === 'string' && id.length > 0 && id.length < DETAILS.itemIdMaxChars ? { kind: kind as ItemKind, id } : null;
}
