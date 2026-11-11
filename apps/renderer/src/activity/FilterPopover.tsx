import { USAGE_ACTIVITY } from '#config';
import type { ActivityResult } from '@idx/protocol/observability';
import { useRef, useState, type ReactNode } from 'react';
import { Popover } from '../chat/ChatStatus';
import { cn } from '../lib/cn';
import type { Profile } from '../host/rpc';
import { Button, Check } from '../ui';
import { cliLabel, hasFilters, type ActivityFilters } from '../usage/activityModel';
import { ListFilter } from 'lucide-react';

const C = USAGE_ACTIVITY.copy;
const NONE = '__none';
const FIELD = 'h-control-sm min-w-0 w-full rounded-control border border-border bg-background px-2 type-ui text-foreground focus-ring';

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="flex min-w-0 flex-col gap-1 type-meta text-muted-foreground">{label}{children}</label>;
}

/** ticket 1165: the Breakdown's filters in one popover (the old Activity panel's selects). Active filters show as chips under the headline. */
export function FilterButton({ filters, set, options, profiles, onClear }: { filters: ActivityFilters; set: (p: Partial<ActivityFilters>) => void; options: ActivityResult['options'] | undefined; profiles: readonly Profile[]; onClear: () => void }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const on = hasFilters(filters);
  const clis = [...new Set([...(options?.cli ?? []), ...filters.cli])];
  return (
    <>
      <Button ref={anchor} size="sm" variant="secondary" aria-haspopup="dialog" aria-expanded={open} data-testid="activity-filter-button" onClick={() => setOpen(!open)}>
        <ListFilter aria-hidden className="size-icon-sm" />{USAGE_ACTIVITY.page.copy.cost.filter}{on ? <span className="size-1.5 rounded-full bg-foreground/70" aria-label={USAGE_ACTIVITY.page.copy.cost.filterOn} /> : null}
      </Button>
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} label={USAGE_ACTIVITY.page.copy.cost.filter}>
        <div data-testid="activity-filter-panel" className="flex flex-col gap-3 p-2">
          {clis.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={C.cli}>
              <span className="type-meta text-muted-foreground">{C.cli}</span>
              {clis.map((c) => {
                const picked = filters.cli.includes(c);
                return <button key={c} type="button" aria-pressed={picked} data-activity-cli={c} onClick={() => set({ cli: picked ? filters.cli.filter((x) => x !== c) : [...filters.cli, c] })}
                  className={cn('h-control-xs rounded-full border px-2.5 type-caption transition-quick focus-ring', picked ? 'border-foreground/40 bg-overlay-selected text-foreground' : 'border-border bg-background state-fill')}>{cliLabel(c)}</button>;
              })}
            </div>
          ) : null}
          <div className="grid grid-cols-2 gap-3">
            <Field label={C.project}>
              <select aria-label={C.project} className={FIELD} value={filters.project} onChange={(e) => set({ project: e.target.value })}>
                <option value="">{C.all}</option>
                {(options?.project ?? []).map((p) => <option key={p.id || NONE} value={p.id || NONE}>{p.name ?? C.unknown.project}</option>)}
              </select>
            </Field>
            <Field label={C.model}>
              <select aria-label={C.model} className={FIELD} value={filters.model} onChange={(e) => set({ model: e.target.value })}>
                <option value="">{C.all}</option>
                {(options?.model ?? []).map((m) => <option key={m || NONE} value={m || NONE}>{m === '' ? C.unknown.model : m}</option>)}
              </select>
            </Field>
            <Field label={C.colName.account}>
              <select aria-label={C.colName.account} className={FIELD} value={filters.account} onChange={(e) => set({ account: e.target.value })}>
                <option value="">{C.all}</option>
                {profiles.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
            </Field>
            <Field label={C.billing}>
              <select aria-label={C.billing} className={FIELD} value={filters.billing} onChange={(e) => set({ billing: e.target.value as ActivityFilters['billing'] })}>
                <option value="">{C.all}</option><option value="plan">{C.billingPlan}</option><option value="metered">{C.billingMetered}</option>
              </select>
            </Field>
            <Field label={C.status}>
              <select aria-label={C.status} className={FIELD} value={filters.errorsOnly ? 'error' : filters.status} onChange={(e) => set({ status: e.target.value })}>
                <option value="">{C.all}</option>
                {Object.entries(USAGE_ACTIVITY.statusNames).map(([k, v]) => <option key={k} value={k} disabled={filters.errorsOnly && k !== 'error'}>{v}</option>)}
              </select>
            </Field>
            <Field label="Ticket">
              <input aria-label="Ticket" className={FIELD} value={filters.ticket} placeholder="ABC-123" onChange={(e) => set({ ticket: e.target.value })} />
            </Field>
            <Field label={C.spendLabel}>
              <span className="flex items-center gap-1"><span aria-hidden>{C.spendUnit}</span>
                <input aria-label={C.spendLabel} inputMode="decimal" className={cn(FIELD, 'tabular-nums')} value={filters.minCost} placeholder="0" onChange={(e) => set({ minCost: e.target.value })} /></span>
            </Field>
          </div>
          <div className="flex flex-col gap-1.5 type-ui">
            {([['errorsOnly', C.errorsOnly, C.errorsOnlyTip], ['bypassOnly', C.bypassOnly, C.bypassOnlyTip], ['longTurns', C.longTurns, C.longTurnsTip(USAGE_ACTIVITY.longTurnMinutes)]] as const).map(([k, label, tip]) => (
              <label key={k} className="flex items-center gap-2" title={tip}><Check checked={filters[k]} onChange={(e) => set({ [k]: e.target.checked })} aria-label={label} />{label}</label>
            ))}
          </div>
          {on ? <div><Button size="sm" variant="ghost" onClick={onClear}>{C.clear}</Button></div> : null}
        </div>
      </Popover>
    </>
  );
}
