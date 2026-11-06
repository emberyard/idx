import { COMPOSER } from '#config';
import { History } from 'lucide-react';
import { useMemo, useRef } from 'react';
import { Listbox, type ListboxOption, useAvailableHeight } from '../ui';
import { type HistoryHit, promptLabel } from './historySearch';
import { size } from '@idx/tokens';

export const HISTORY_SEARCH_ID = 'composer-history-search';

/** Ticket 352: the Ctrl+R list, above the message box in the same place as the @ and / menus (opening it never moves the layout). */
export function HistorySearchList({ hits, active, onActive, onPick }: { hits: readonly HistoryHit[]; active: number; onActive(i: number): void; onPick(i: number): void }) {
  const box = useRef<HTMLDivElement>(null);
  const room = useAvailableHeight(box, 'top');
  const maxHeight = room === null ? undefined : Math.min(room, Number.parseFloat(size['composer-max']));
  const options = useMemo<ListboxOption[]>(() => hits.map((h, i) => {
    const { label, more } = promptLabel(h.text);
    return { id: String(i), label, icon: <History aria-hidden />, ...(more > 0 ? { description: `+${more} ${more === 1 ? 'line' : 'lines'}` } : {}) };
  }), [hits]);
  return (
    <div ref={box} data-composer-history style={{ maxHeight }} className="bg-popover absolute inset-x-0 bottom-full z-30 mb-2 max-h-composer-max overflow-y-auto overscroll-contain rounded-xl border border-border shadow-none">
      <Listbox id={HISTORY_SEARCH_ID} label="Earlier prompts" options={options} activeId={options[active] ? String(active) : null}
        onActiveChange={(id) => onActive(Number(id))} onSelect={(id) => onPick(Number(id))} emptyText={COMPOSER.historySearchEmpty} />
    </div>
  );
}
