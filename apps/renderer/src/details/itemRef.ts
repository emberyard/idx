import { DETAILS } from '#config';
/**
 * ticket 257: what the Details panel shows is a REFERENCE into the stored transcript, never a copy: a kind and the id the folds
 * already use (an Agent call's tool_use id). Content is resolved when it is shown, so a restart, a resume or an archive loses
 * nothing, and an id whose messages are gone reads "no longer available".
 *
 * First slice: `agent`. Later phases add output, diff, plan, todos, file, image, web, mcp on the same shape.
 */
export type ItemKind = 'agent';
export interface ItemRef { kind: ItemKind; id: string }

export const itemKey = (r: ItemRef): string => `${r.kind}:${r.id}`;
export const sameItem = (a: ItemRef | null | undefined, b: ItemRef | null | undefined): boolean => !!a && !!b && a.kind === b.kind && a.id === b.id;

const KINDS: readonly string[] = ['agent'];
/** A reference read back from storage (untrusted): the shape or null. */
export function parseItemRef(v: unknown): ItemRef | null {
  if (!v || typeof v !== 'object') return null;
  const { kind, id } = v as Record<string, unknown>;
  return typeof kind === 'string' && KINDS.includes(kind) && typeof id === 'string' && id.length > 0 && id.length < DETAILS.itemIdMaxChars ? { kind: kind as ItemKind, id } : null;
}
