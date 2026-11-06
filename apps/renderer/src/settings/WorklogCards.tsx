import { useState } from 'react';
import { TIME_LEDGER, UNITS } from '#config';
import { ticketUrl, validTrackerBase, worklogSuggestion, type TimeTicketDay } from '@idx/protocol/time-ledger';
import { preload } from '../host/preload';
import { formatDuration } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { ClipboardList } from 'lucide-react';
import { Button, EmptyState, Input, toast } from '../ui';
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
      <h3 className="section-title">{C.worklogTitle}</h3>
      <p className="text-xs text-muted-foreground">{C.worklogBlurb}</p>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" data-worklog-tracker>
        <span>{C.trackerLabel}:</span>
        <span className="min-w-0 truncate font-mono text-foreground" title={base}>{base || C.trackerNotSet}</span>
        <Button size="sm" variant="ghost" onClick={() => setAsking({ open: null })}>{base ? C.trackerChange : C.trackerSave}</Button>
      </div>
      {asking ? <TrackerPrompt initial={base} onSave={(a) => save(a, asking.open)} onCancel={() => setAsking(null)} /> : null}
      {cards.length === 0 ? <div data-worklog-none><EmptyState compact icon={ClipboardList} title={C.worklogNone} /></div> : (
        <div className="grid grid-cols-1 gap-2 @3xl:grid-cols-2 @6xl:grid-cols-3">
          {cards.map((c) => (
            <Card key={`${c.day}:${c.ticketKey}`}>
              <div className="flex min-w-0 flex-col gap-1.5 p-3" data-worklog-card={c.ticketKey} data-day={c.day} data-you-ms={Math.round(c.youMs)} data-agent-ms={Math.round(c.agentMs)}>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="min-w-0 truncate text-sm font-semibold">{c.ticketKey}</span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{c.day}</span>
                </div>
                <dl className="grid grid-cols-2 gap-x-3 text-xs">
                  <dt className="text-muted-foreground">{C.worklogYou}</dt>
                  <dd className="text-right font-mono tabular-nums" data-worklog-you>{c.youMs >= TIME_LEDGER.worklog.minMs ? dur(c.youMs) : '—'}{c.reviewMs >= TIME_LEDGER.worklog.minMs ? <span className="text-subtle-foreground"> · {C.worklogReview(dur(c.reviewMs))}</span> : null}</dd>
                  <dt className="text-muted-foreground">{C.worklogAgent}</dt>
                  <dd className="text-right font-mono tabular-nums" data-worklog-agent>{c.agentMs >= TIME_LEDGER.worklog.minMs ? dur(c.agentMs) : '—'}</dd>
                </dl>
                <p className="text-2xs text-subtle-foreground">{C.worklogSuggest}: <span className="font-mono text-foreground">{c.spent}</span></p>
                <p className="line-clamp-2 text-xs" title={c.comment} data-worklog-comment>{c.comment}</p>
                <div className="flex flex-wrap gap-2 pt-0.5">
                  <Button size="sm" variant="outline" onClick={() => copy(c.copyText)}>{C.copy}</Button>
                  <Button size="sm" variant="outline" onClick={() => { if (ticketUrl(base, c.ticketKey)) open(c.ticketKey, base); else setAsking({ open: c.ticketKey }); }}>{C.openTicket}</Button>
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
    <form className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3" data-worklog-prompt onSubmit={(e) => { e.preventDefault(); if (ok) onSave(text.trim()); }}>
      <p className="text-sm font-medium">{C.trackerTitle}</p>
      <p className="text-xs text-muted-foreground">{C.trackerBody}</p>
      <Input value={text} onChange={(e) => setText(e.target.value)} placeholder={C.trackerPlaceholder} aria-label={C.trackerLabel} autoFocus spellCheck={false} />
      {text.trim() && !ok ? <p className="text-xs text-error-foreground">{C.trackerInvalid}</p> : null}
      <div className="flex gap-2">
        <Button size="sm" type="submit" disabled={!ok}>{C.trackerSave}</Button>
        <Button size="sm" variant="ghost" type="button" onClick={onCancel}>{C.trackerCancel}</Button>
      </div>
    </form>
  );
}
