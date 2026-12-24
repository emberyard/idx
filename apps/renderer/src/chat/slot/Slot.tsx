import { APPROVALS } from '#config';
import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { createContext, type ReactNode, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '../../lib/cn';
import { useReadingWidth } from '../../lib/readingWidth';
import { Button } from '../../ui';
import { dropSlot, putSlot, showSlot, type SlotRank, slotAt, slotWinner, useSlotStore } from './slotStore';

/** The chat whose slot the notices below stand in. Outside a chat there is no slot: they draw where they are. */
export const SlotChat = createContext<string | null>(null);
export const slotChatKey = (sessionId: string | null, projectId: string | null): string => sessionId ?? `draft:${projectId ?? ''}`;

/** False inside a notice that lost its place (a card drawn through a portal hides itself with it). */
const SlotShown = createContext(true);
export const useSlotShown = (): boolean => useContext(SlotShown);

interface ItemProps {
  rank: SlotRank;
  order?: number;
  /** What it says on the winner when it is not the one drawn. */
  line: string;
  /** A function is told whether it is drawn, and, after a swap, only once a press can no longer have been meant for what stood there. */
  children?: ReactNode | ((active: boolean) => ReactNode);
}

export function SlotItem({ rank, order = 0, line, children }: ItemProps) {
  const chat = useContext(SlotChat);
  const key = useId();
  const at = slotAt(rank, order);
  const shown = useSlotStore((s) => {
    if (chat === null) return true;
    const entries = s.chats[chat] ?? {};
    return slotWinner(entries[key] ? entries : { ...entries, [key]: { at, line } }, s.picked[chat]) === key;
  });
  useLayoutEffect(() => { if (chat !== null) putSlot(chat, key, { at, line }); }, [chat, key, at, line]);
  useLayoutEffect(() => () => { if (chat !== null) dropSlot(chat, key); }, [chat, key]);
  // ticket 384: a request that comes into view after waiting behind something else answers no key or press for a moment.
  const waited = useRef(false);
  const [settling, setSettling] = useState(false);
  if (!shown) waited.current = true;
  useEffect(() => {
    if (!shown || !waited.current) return undefined;
    waited.current = false;
    setSettling(true);
    const t = window.setTimeout(() => setSettling(false), APPROVALS.armMs);
    return () => window.clearTimeout(t);
  }, [shown]);
  const active = shown && !settling && !waited.current;
  const swallow = (e: { stopPropagation(): void; preventDefault(): void; target: EventTarget }) => {
    if (!settling || !(e.target as Element).closest?.('button')) return;
    e.stopPropagation();
    e.preventDefault();
  };
  return (
    <div hidden={!shown} data-slot-item={rank} onClickCapture={swallow} onPointerDownCapture={swallow} className="empty:hidden">
      <SlotShown.Provider value={shown}>{typeof children === 'function' ? children(active) : children}</SlotShown.Provider>
    </div>
  );
}

const NONE = {};

/** What lost its place: one line each, with Show. Lines that say the same are one line with a count. */
export function SlotLines({ chat }: { chat: string }) {
  const entries = useSlotStore((s) => s.chats[chat]) ?? NONE;
  const picked = useSlotStore((s) => s.picked[chat]);
  const width = useReadingWidth();
  const winner = slotWinner(entries, picked);
  const lost = new Map<string, { key: string; at: number; n: number }>();
  for (const [key, e] of Object.entries(entries as Record<string, { at: number; line: string }>)) {
    if (key === winner) continue;
    const same = lost.get(e.line);
    if (same) same.n += 1;
    else lost.set(e.line, { key, at: e.at, n: 1 });
  }
  if (lost.size === 0) return null;
  const C = CALM_SCREEN.slot;
  return (
    <ul data-testid="slot-lines" className={cn('mx-auto w-full px-gutter pb-1', width)}>
      {[...lost].sort((a, b) => a[1].at - b[1].at).map(([line, l]) => (
        <li key={line} data-slot-line className="flex min-w-0 items-center gap-2 pl-3 type-meta text-muted-foreground">
          <span className="min-w-0 flex-1 truncate">{l.n > 1 ? C.many(line, l.n) : line}</span>
          <Button size="sm" variant="quiet" aria-label={C.showLabel(line)} onClick={() => showSlot(chat, l.key)}>{C.show}</Button>
        </li>
      ))}
    </ul>
  );
}
