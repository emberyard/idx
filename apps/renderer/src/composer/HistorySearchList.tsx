import { COMPOSER } from '#config';
import { History } from 'lucide-react';
import { useMemo } from 'react';
import { Card, Listbox, type ListboxOption } from '../ui';
import { AnchoredLayer } from '../ui/AnchoredLayer';
import { type HistoryHit, promptLabel } from './historySearch';
import { size } from '@idx/tokens';

export const HISTORY_SEARCH_ID = 'composer-history-search';

/** Ticket 352: the Ctrl+R list, above the message box in the same place as the @ and / menus (opening it never moves the layout). */
export function HistorySearchList({ hits, active, onActive, onPick }: { hits: readonly HistoryHit[]; active: number; onActive(i: number): void; onPick(i: number): void }) {
  const options = useMemo<ListboxOption[]>(() => hits.map((h, i) => {
    const { label, more } = promptLabel(h.text);
    return { id: String(i), label, icon: <History aria-hidden />, ...(more > 0 ? { description: COMPOSER.historyMoreLines(more) } : {}) };
  }), [hits]);
  return (
    <AnchoredLayer side="top" gap={8}>{(room) => (
    <Card variant="raised" padded={false} data-composer-history style={{ maxHeight: room === undefined ? undefined : Math.min(room, Number.parseFloat(size['composer-max'])) }} className="max-h-composer-max overflow-y-auto overscroll-contain shadow-menu">
      <Listbox id={HISTORY_SEARCH_ID} label={COMPOSER.historySearchLabel} options={options} activeId={options[active] ? String(active) : null}
        onActiveChange={(id) => onActive(Number(id))} onSelect={(id) => onPick(Number(id))} emptyText={COMPOSER.historySearchEmpty} />
    </Card>
    )}</AnchoredLayer>
  );
}
