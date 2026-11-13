import { useState } from 'react';
import { TIME_LEDGER, UNITS, USAGE_ACTIVITY } from '#config';
import { ticketUrl, validTrackerBase, worklogSuggestion, type TimeTicketDay } from '@idx/protocol/time-ledger';
import { preload } from '../host/preload';
import { formatDuration } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { ClipboardList, Ellipsis } from 'lucide-react';
import { Button, Card as KitCard, DropdownMenu, EmptyState, IconButton, Input, toast, Tooltip, Truncate } from '../ui';
import { Card } from './parts';

const C = TIME_LEDGER.copy;
const dur = (ms: number): string => (ms < UNITS.secondMs ? '0s' : formatDuration(ms));

/**
 * ticket 732 P3: one suggested worklog per ticket and day, from the measured spans. Your time and agent time stay apart; the comment is one
 * line. Copy puts the text on the clipboard; Open ticket opens the ticket page from the saved address (asked once). There is no Jira token
 * and nothing is posted.
 */
export function WorklogCards({ ticketDays }: { ticketDays: readonly TimeTicketDay[] }) {
  const client = useClient();
  const settings = useAsync(() => client.call('settings.get', {}), [client]);
  const base = settings.data?.trackerBaseUrl ?? '';
  const [asking, setAsking] = useState<{ open: string | null } | null>(null);
  const cards = ticketDays.map(worklogSuggestion).filter((c) => c !== null).slice(0, TIME_LEDGER.worklog.maxCards);
  const open = (key: string, address: string): void => {
    const url = ticketUrl(address, key);
    if (!url) { toast({ title: C.openFailed, tone: 'error' }); return; }
    void preload().openExternal(url);
  };
  const copy = (text: string): void => {
    void navigator.clipboard?.writeText(text).then(() => toast({ title: C.copied }), () => toast({ title: C.copyFailed, tone: 'error' }));
  };
  const save = (address: string, openKey: string | null): void => {
    void client.call('settings.set', { trackerBaseUrl: address }).then(() => { toast({ title: C.trackerSaved }); settings.retry(); if (openKey) open(openKey, address); }, (err: unknown) => { toast({ title: C.openFailed, description: err instanceof Error ? err.message : String(err), tone: 'error' }); });
    setAsking(null);
  };
  return (
    <section className="flex min-w-0 flex-col gap-2" data-worklogs aria-label={C.worklogTitle}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1" data-worklog-tracker data-setting-key="trackerBaseUrl">
        <p className="type-meta text-muted-foreground">{C.worklogBlurb}</p>
        <span className="flex-1" />
        {base
          ? <Tooltip label={base}><span className="min-w-0 truncate type-meta text-muted-foreground">{C.trackerLabel}: <span className="text-foreground">{base}</span></span></Tooltip>
          : <span className="min-w-0 truncate type-meta text-muted-foreground">{C.trackerLabel}: <span className="text-foreground">{C.trackerNotSet}</span></span>}
        <DropdownMenu label={C.worklogTitle} align="end" entries={[{ kind: 'item', id: 'address', label: `${USAGE_ACTIVITY.page.copy.time.ticketAddress}…`, onSelect: () => setAsking({ open: null }) }]}
          trigger={(p) => <IconButton {...p} label={`${C.worklogTitle}: ${USAGE_ACTIVITY.page.copy.time.ticketAddress}`} size="sm" variant="quiet"><Ellipsis /></IconButton>} />
      </div>
      {asking ? <TrackerPrompt initial={base} onSave={(a) => save(a, asking.open)} onCancel={() => setAsking(null)} /> : null}
      {cards.length === 0 ? <div data-worklog-none><EmptyState compact icon={ClipboardList} title={C.worklogNone} /></div> : (
        <div className="grid grid-cols-1 gap-2 @3xl:grid-cols-2 @6xl:grid-cols-3">
          {cards.map((c) => (
            <Card key={`${c.day}:${c.ticketKey}`}>
              <div className="flex min-w-0 flex-col gap-1.5 p-3" data-worklog-card={c.ticketKey} data-day={c.day} data-you-ms={Math.round(c.youMs)} data-agent-ms={Math.round(c.agentMs)}>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="min-w-0 truncate text-sm font-medium">{c.ticketKey}</span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{c.day}</span>
                </div>
                <dl className="grid grid-cols-2 gap-x-3 text-xs">
                  <dt className="text-muted-foreground">{C.worklogYou}</dt>
                  <dd className="text-right font-mono tabular-nums" data-worklog-you>{c.youMs >= TIME_LEDGER.worklog.minMs ? dur(c.youMs) : '—'}{c.reviewMs >= TIME_LEDGER.worklog.minMs ? <span className="text-muted-foreground"> · {C.worklogReview(dur(c.reviewMs))}</span> : null}</dd>
                  <dt className="text-muted-foreground">{C.worklogAgent}</dt>
                  <dd className="text-right font-mono tabular-nums" data-worklog-agent>{c.agentMs >= TIME_LEDGER.worklog.minMs ? dur(c.agentMs) : '—'}</dd>
                </dl>
                <p className="text-xs text-muted-foreground">{C.worklogSuggest}: <span className="font-mono text-foreground">{c.spent}</span></p>
                <Truncate lines={2} text={c.comment} data-worklog-comment className="text-xs" />
                <div className="flex flex-wrap gap-2 pt-0.5">
                  <Button size="sm" variant="secondary" onClick={() => copy(c.copyText)}>{C.copy}</Button>
                  <Button size="sm" variant="secondary" onClick={() => { if (ticketUrl(base, c.ticketKey)) open(c.ticketKey, base); else setAsking({ open: c.ticketKey }); }}>{C.openTicket}</Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </section>
  );
}

function TrackerPrompt({ initial, onSave, onCancel }: { initial: string; onSave: (address: string) => void; onCancel: () => void }) {
  const [text, setText] = useState(initial);
  const ok = validTrackerBase(text.trim());
  return (
    <KitCard size="sm"><form className="flex flex-col gap-2" data-worklog-prompt onSubmit={(e) => { e.preventDefault(); if (ok) onSave(text.trim()); }}>
      <p className="text-sm font-medium">{C.trackerTitle}</p>
      <p className="text-xs text-muted-foreground">{C.trackerBody}</p>
      <Input value={text} onChange={(e) => setText(e.target.value)} placeholder={C.trackerPlaceholder} aria-label={C.trackerLabel} autoFocus spellCheck={false} />
      {text.trim() && !ok ? <p className="text-xs text-error-foreground">{C.trackerInvalid}</p> : null}
      <div className="flex gap-2">
        <Button size="sm" type="submit" disabled={!ok}>{C.trackerSave}</Button>
        <Button size="sm" variant="ghost" type="button" onClick={onCancel}>{C.trackerCancel}</Button>
      </div>
    </form></KitCard>
  );
}
