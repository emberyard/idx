import { USAGE_ACTIVITY } from '#config';
import type { ActivityResult } from '@idx/protocol/observability';
import { useRef, useState } from 'react';
import { Popover } from '../chat/ChatStatus';
import type { Profile } from '../host/rpc';
import { Button, Check, Chip, Field, Input, Select, Tooltip } from '../ui';
import { cliLabel, hasFilters, type ActivityFilters } from '../usage/activityModel';
import { ListFilter } from 'lucide-react';

const C = USAGE_ACTIVITY.copy;
const NONE = '__none';
/** The empty value ("All") is a real choice of the listbox, so it gets a name of its own; the filter model still sees ''. */
const ALL = '__all';
/** ticket 1164 (K3): one filter as the kit `Select` (a trigger and a listbox: type-ahead, Up and Down, Enter, Esc) inside the kit `Field`. */
function Pick({ label, value, options, onChange }: { label: string; value: string; options: readonly { id: string; label: string; disabled?: boolean }[]; onChange: (v: string) => void }) {
  return (
    <Field label={label}>
      {(c) => <Select id={c.id} label={label} size="sm" value={value === '' ? ALL : value} emptyText={C.all} onValueChange={(v) => onChange(v === ALL ? '' : v)}
        options={[{ id: ALL, label: C.all }, ...options]} />}
    </Field>
  );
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
                return <Chip key={c} variant="filter" size="sm" label={cliLabel(c)} selected={picked} testId={`activity-cli-${c}`} onClick={() => set({ cli: picked ? filters.cli.filter((x) => x !== c) : [...filters.cli, c] })} />;
              })}
            </div>
          ) : null}
          <div className="grid grid-cols-2 gap-3">
            <Pick label={C.project} value={filters.project} onChange={(v) => set({ project: v })}
              options={(options?.project ?? []).map((p) => ({ id: p.id || NONE, label: p.name ?? C.unknown.project }))} />
            <Pick label={C.model} value={filters.model} onChange={(v) => set({ model: v })}
              options={(options?.model ?? []).map((m) => ({ id: m || NONE, label: m === '' ? C.unknown.model : m }))} />
            <Pick label={C.colName.account} value={filters.account} onChange={(v) => set({ account: v })}
              options={profiles.map((p) => ({ id: p.id, label: p.label }))} />
            <Pick label={C.billing} value={filters.billing} onChange={(v) => set({ billing: v as ActivityFilters['billing'] })}
              options={[{ id: 'plan', label: C.billingPlan }, { id: 'metered', label: C.billingMetered }]} />
            <Pick label={C.status} value={filters.errorsOnly ? 'error' : filters.status} onChange={(v) => set({ status: v })}
              options={Object.entries(USAGE_ACTIVITY.statusNames).map(([k, v]) => ({ id: k, label: v, disabled: filters.errorsOnly && k !== 'error' }))} />
            <Field label="Ticket">
              {(c) => <Input {...c} size="sm" value={filters.ticket} placeholder="ABC-123" onChange={(e) => set({ ticket: e.target.value })} />}
            </Field>
            <Field label={C.spendLabel}>
              {(c) => <span className="flex items-center gap-1"><span aria-hidden>{C.spendUnit}</span>
                <Input {...c} size="sm" inputMode="decimal" className="tabular-nums" value={filters.minCost} placeholder="0" onChange={(e) => set({ minCost: e.target.value })} /></span>}
            </Field>
          </div>
          <div className="flex flex-col gap-1.5 type-ui">
            {([['errorsOnly', C.errorsOnly, C.errorsOnlyTip], ['bypassOnly', C.bypassOnly, C.bypassOnlyTip], ['longTurns', C.longTurns, C.longTurnsTip(USAGE_ACTIVITY.longTurnMinutes)]] as const).map(([k, label, tip]) => (
              <Tooltip key={k} bare label={tip}><label className="flex items-center gap-2"><Check checked={filters[k]} onChange={(e) => set({ [k]: e.target.checked })} aria-label={label} aria-description={tip} />{label}</label></Tooltip>
            ))}
          </div>
          {on ? <div><Button size="sm" variant="ghost" onClick={onClear}>{C.clear}</Button></div> : null}
        </div>
      </Popover>
    </>
  );
}
