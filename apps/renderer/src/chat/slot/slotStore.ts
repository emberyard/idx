import { create } from 'zustand';

/*
 * ticket 1949: the one slot above the message box. Everything that wants to stand there registers under its chat with a rank; one is drawn, the
 * others are one line each with Show. Nothing is dropped: a loser stays mounted (hidden), so what was typed or picked in it is kept.
 */

/** The order of the design: what the person just opened, a request, a blocker, what to do next, one quiet line. */
export const SLOT_RANK = { opened: 0, request: 1, blocker: 2, next: 3, quiet: 4 } as const;
export type SlotRank = keyof typeof SLOT_RANK;

export interface SlotEntry { /** Rank then order within it: smaller wins. */ at: number; line: string; /** When it first registered (set by putSlot). */ seq?: number }
export type SlotEntries = Readonly<Record<string, SlotEntry>>;

export const slotAt = (rank: SlotRank, order = 0): number => SLOT_RANK[rank] * 100 + order;

/** Among the things the person just opened, the newest wins, whatever their order. */
const justOpened = (at: number): boolean => at < SLOT_RANK.request * 100;
const beats = (a: SlotEntry, b: SlotEntry): boolean => (justOpened(a.at) && justOpened(b.at) ? (a.seq ?? Infinity) > (b.seq ?? Infinity) : a.at < b.at);
let registered = 0;

/** The one drawn: what the person pressed Show on, else the newest of what they just opened, else the best rank, the first registered among equals. */
export function slotWinner(entries: SlotEntries, picked: string | undefined): string | undefined {
  if (picked !== undefined && entries[picked]) return picked;
  let best: string | undefined;
  for (const [key, e] of Object.entries(entries)) if (best === undefined || beats(e, entries[best]!)) best = key;
  return best;
}

interface SlotState {
  chats: Readonly<Record<string, SlotEntries>>;
  picked: Readonly<Record<string, string>>;
}
export const useSlotStore = create<SlotState>(() => ({ chats: {}, picked: {} }));

const without = <T,>(map: Readonly<Record<string, T>>, key: string): Record<string, T> => { const { [key]: _gone, ...rest } = map; return rest; };

export function putSlot(chat: string, key: string, entry: SlotEntry): void {
  useSlotStore.setState((s) => {
    const before = s.chats[chat] ?? {};
    const old = before[key];
    if (old && old.at === entry.at && old.line === entry.line) return s;
    // Something new that outranks what was asked for takes the place again.
    const shown = s.picked[chat] === undefined ? undefined : before[s.picked[chat]!];
    const next: SlotEntry = { ...entry, seq: old?.seq ?? ++registered };
    const picked = !old && shown && beats(next, shown) ? without(s.picked, chat) : s.picked;
    return { chats: { ...s.chats, [chat]: { ...before, [key]: next } }, picked };
  });
}

export function dropSlot(chat: string, key: string): void {
  useSlotStore.setState((s) => {
    const rest = without(s.chats[chat] ?? {}, key);
    return { chats: Object.keys(rest).length === 0 ? without(s.chats, chat) : { ...s.chats, [chat]: rest }, picked: s.picked[chat] === key ? without(s.picked, chat) : s.picked };
  });
}

export function showSlot(chat: string, key: string): void {
  useSlotStore.setState((s) => ({ picked: { ...s.picked, [chat]: key } }));
}
