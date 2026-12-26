import { LAYOUT } from '#config';

/**
 * ticket 217: a project's chat columns. `slots` are the chats on the row, left to right (null = a draft, a new chat
 * nobody has sent into yet); `focus` is the slot the window's keys and actions belong to. The store's
 * `activeSessionByProject` stays the focused chat, so everything built on "the chat in front" keeps working: the
 * slot at `focus` always shows it (`reconcileColumns` keeps the two in step, whichever side moved).
 * `weights` are the columns' relative widths (absent = equal), dragged on the dividers and remembered.
 */
export interface ColumnsState { slots: (string | null)[]; focus: number; weights?: number[] }

/** The mime type a dragged sidebar chat row carries (its id): dropping it on the chat area opens it in a column. */
export const CHAT_DRAG_MIME = 'application/x-chat-row';

/**
 * ticket 1773: the browser hides a drag's data until the drop, so while it is over the chat area the dragged chat's id comes from here
 * (set on dragstart, cleared on dragend). Null = unknown (a drag from another window): the zone then offers to open.
 */
let draggedChat: string | null = null;
export const setDraggedChat = (id: string | null): void => { draggedChat = id; };
export const getDraggedChat = (): string | null => draggedChat;

export const columnsOf = (cols: Record<string, ColumnsState>, projectId: string | null, active: string | null): ColumnsState =>
  (projectId ? cols[projectId] : undefined) ?? { slots: [active], focus: 0 };

const sameState = (a: ColumnsState, b: ColumnsState): boolean =>
  a.focus === b.focus && a.slots.length === b.slots.length && a.slots.every((x, i) => x === b.slots[i])
  && JSON.stringify(a.weights ?? null) === JSON.stringify(b.weights ?? null);

/**
 * Brings a project's columns in line with what changed around them: the chat in front (`active`: a sidebar click, New
 * chat, an archive, a restore) and which chats still exist (`valid`; `null` = not known yet, e.g. the chat list is still
 * loading, so nothing is dropped).
 *
 * - A chat that is gone (archived, deleted, popped out) leaves its slot; the focused slot shows `active`.
 * - `active` already in another slot = that slot takes focus (nothing is replaced); otherwise `active` replaces the
 *   focused slot's chat ("open in the focused column", the same as a single-chat window).
 * - A draft (null) slot is one at most, and a chat sits in one slot at most.
 */
export function reconcileColumns(prev: ColumnsState | undefined, active: string | null, valid: ((id: string) => boolean) | null): ColumnsState {
  const start: ColumnsState = prev && prev.slots.length > 0 ? prev : { slots: [active], focus: 0 };
  let focus = Math.min(Math.max(0, start.focus), start.slots.length - 1);
  const slots = [...start.slots];
  const weights = start.weights && start.weights.length === slots.length ? start.weights : undefined;
  // 1. Where does `active` live? Already in the focused slot, else in another slot (focus moves there), else it replaces the focused one.
  if (slots[focus] !== active) {
    const at = slots.indexOf(active);
    if (at >= 0) focus = at; else slots[focus] = active;
  }
  // 2. Drop what is gone or repeated; the focused slot is never dropped and wins over a repeat.
  const seen = new Set<string | null>([slots[focus] ?? null]);
  const out: (string | null)[] = [];
  const outWeights: number[] = [];
  let outFocus = 0;
  slots.forEach((x, i) => {
    if (i === focus) { outFocus = out.length; }
    else if ((x !== null && valid !== null && !valid(x)) || seen.has(x)) return;
    else seen.add(x);
    out.push(x);
    outWeights.push(weights?.[i] ?? 1);
  });
  const cap = LAYOUT.columns.max;
  const next: ColumnsState = { slots: out.slice(0, cap), focus: Math.min(outFocus, cap - 1) };
  if (weights && next.slots.length > 1) next.weights = outWeights.slice(0, next.slots.length);
  return prev && sameState(prev, next) ? prev : next;
}

/** Which slots are on screen when only `fit` columns fit: a window of `fit` neighbours that always includes the focused one. */
export function visibleSlots(cols: ColumnsState, fit: number): number[] {
  const n = cols.slots.length;
  const shown = Math.max(1, Math.min(fit, n));
  const start = Math.min(Math.max(0, cols.focus - Math.floor(shown / 2)), n - shown);
  return Array.from({ length: shown }, (_, i) => start + i);
}

/** `chat` added as a new column right of the focused one and focused (a chat already on the row is only focused). Full row: the farthest other column is replaced. */
export function withChatInColumn(cols: ColumnsState, chat: string | null, fit: number = LAYOUT.columns.perRow): ColumnsState {
  const existing = cols.slots.findIndex((x) => x === chat);
  if (existing >= 0) return { ...cols, focus: existing };
  const slots = [...cols.slots];
  let weights = cols.weights && cols.weights.length === slots.length ? [...cols.weights] : undefined;
  let at = Math.min(cols.focus + 1, slots.length);
  if (slots.length >= Math.min(LAYOUT.columns.max, Math.max(fit, LAYOUT.columns.perRow))) {
    // Replace the slot farthest from the focus (ties: the right one), keeping the focused one.
    let far = -1; let dist = -1;
    slots.forEach((_, i) => { const d = Math.abs(i - cols.focus); if (i !== cols.focus && d >= dist) { far = i; dist = d; } });
    slots.splice(far, 1); weights?.splice(far, 1);
    at = Math.min(cols.focus + 1 - (far <= cols.focus ? 1 : 0), slots.length);
  }
  slots.splice(at, 0, chat);
  weights?.splice(at, 0, 1);
  if (weights && weights.length !== slots.length) weights = undefined;
  return { slots, focus: at, ...(weights ? { weights } : {}) };
}

/** Slot `index` closed; the focus moves to its neighbour. The last column never closes (use New chat to start over). */
export function withoutColumn(cols: ColumnsState, index: number): ColumnsState {
  if (cols.slots.length <= 1 || index < 0 || index >= cols.slots.length) return cols;
  const slots = cols.slots.filter((_, i) => i !== index);
  const weights = cols.weights && cols.weights.length === cols.slots.length ? cols.weights.filter((_, i) => i !== index) : undefined;
  const focus = index < cols.focus ? cols.focus - 1 : index === cols.focus ? Math.min(index, slots.length - 1) : cols.focus;
  return { slots, focus, ...(weights ? { weights } : {}) };
}

/** A saved record (untrusted: another build, hand edits) back into columns, per project. */
export function columnsFromSaved(v: unknown, projectIds: readonly string[]): Record<string, ColumnsState> {
  const out: Record<string, ColumnsState> = {};
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return out;
  for (const [pid, raw] of Object.entries(v as Record<string, unknown>)) {
    if (!projectIds.includes(pid) || typeof raw !== 'object' || raw === null) continue;
    const r = raw as { slots?: unknown; focus?: unknown; weights?: unknown };
    if (!Array.isArray(r.slots)) continue;
    const slots = r.slots.filter((x): x is string | null => x === null || (typeof x === 'string' && x !== '')).slice(0, LAYOUT.columns.max);
    if (slots.length < 2) continue; // one column is the default: nothing to remember
    const focus = typeof r.focus === 'number' && Number.isInteger(r.focus) ? Math.min(Math.max(0, r.focus), slots.length - 1) : 0;
    const weights = Array.isArray(r.weights) && r.weights.length === slots.length && r.weights.every((w) => typeof w === 'number' && Number.isFinite(w) && w > 0)
      ? (r.weights as number[]) : undefined;
    out[pid] = { slots, focus, ...(weights ? { weights } : {}) };
  }
  return out;
}

/** What is saved of a window's columns: projects with two or more. */
export function columnsToSaved(cols: Record<string, ColumnsState>): Record<string, ColumnsState> {
  return Object.fromEntries(Object.entries(cols).filter(([, c]) => c.slots.length > 1));
}
