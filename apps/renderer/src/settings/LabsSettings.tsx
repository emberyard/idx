import { FlaskConical, TriangleAlert } from 'lucide-react';
import { LAB_STATES, LABS, type LabState } from '#config';
import { labCap } from '@idx/protocol/labs';
import type { LabRow } from '@idx/protocol/schemas';
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { LAB_EXTRAS } from './labExtras';
import { useActions, useIdx } from '../store/context';
import type { SettingsSection } from '../store/store';
import { setLab, useLabsStore } from '../store/labs';
import { Check, EmptyState, Tabs } from '../ui';
import { Card } from './parts';

/**
 * ticket 708 Settings ▸ Labs: one row per registered feature with its Off / Limited / On switch, what it writes and since
 * which version. The host owns the answer; a flip reaches every window at once (`labs.changed`) and never deletes the
 * feature's data. Words: `LABS.copy`.
 */
export function LabsSettings() {
  const snapshot = useLabsStore((s) => s.snapshot);
  const load = useLabsStore((s) => s.load);
  const rows = (snapshot?.features ?? []).filter((f) => !f.retired);
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">{LABS.copy.intro}</p>
      {load === 'unreachable' ? <p role="status" className="text-sm text-muted-foreground"><TriangleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{LABS.copy.unreachable}</p> : null}
      {rows.length === 0 ? (
        <Card><EmptyState compact icon={FlaskConical} title={LABS.section} description={LABS.copy.empty} /></Card>
      ) : (
        <Card>
          <ul aria-label={LABS.section}>{rows.map((r) => <LabItem key={r.id} row={r} />)}</ul>
        </Card>
      )}
    </div>
  );
}

function LabItem({ row }: { row: LabRow }) {
  const C = LABS.copy;
  // ticket 705: a feature may add a line under its row and ask before it is first turned on (`LAB_EXTRAS`).
  const extra = LAB_EXTRAS[row.id];
  const [asking, setAsking] = useState<LabState | null>(null);
  const move = (next: LabState) => { if (extra?.confirmFirst?.(row, next) && extra.Confirm) setAsking(next); else void setLab({ id: row.id, state: next }); };
  return (
    <li data-lab={row.id} data-lab-state={row.state} className="relative flex flex-col gap-2 border-b border-border px-4 py-3 last:border-b-0">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-row-label-min flex-1">
          <p className="text-sm font-medium">{row.name}</p>
          <p className="text-xs break-words text-muted-foreground"><LabText text={row.what} /></p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <Tabs label={row.name} value={row.state} onValueChange={(v) => move(v as LabState)}
            items={LAB_STATES.map((s) => ({ value: s, label: C.stateLabels[s] }))} />
          <p data-lab-limited-hint className="max-w-64 text-right text-xs text-muted-foreground">
            {row.limited.kind === 'cap' ? C.limitedHintCap : C.limitedHintProjects}
          </p>
        </div>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
        <dt className="font-medium">{C.writes}</dt><dd className="break-words">{row.writes}</dd>
        <dt className="sr-only">Version</dt><dd className="col-span-2">{C.since(row.since)} · {C.shipsAs(C.stateLabels[row.ships])} · {C.keepsData}</dd>
      </dl>
      {extra?.Detail ? <extra.Detail row={row} /> : null}
      {row.state === 'limited' ? <LimitedChoice row={row} /> : null}
      {asking && extra?.Confirm ? <extra.Confirm row={row} next={asking} onDone={(ok) => { const next = asking; setAsking(null); if (ok) void setLab({ id: row.id, state: next }); }} /> : null}
    </li>
  );
}

/** Turns a known Settings path in Labs copy into a button that opens that page. Other words stay plain text. */
function LabText({ text }: { text: string }) {
  const actions = useActions();
  const nodes: ReactNode[] = [];
  let rest = text;
  let n = 0;
  while (rest.length > 0) {
    let hit: { at: number; phrase: string; section: SettingsSection } | null = null;
    for (const link of LABS.links) {
      const at = rest.indexOf(link.phrase);
      if (at >= 0 && (hit === null || at < hit.at)) hit = { at, phrase: link.phrase, section: link.section };
    }
    if (!hit) { nodes.push(rest); break; }
    if (hit.at > 0) nodes.push(rest.slice(0, hit.at));
    const { phrase, section } = hit;
    nodes.push(<button key={n} type="button" className="underline" onClick={() => actions.openSettings(section)}>{phrase}</button>);
    n += 1;
    rest = rest.slice(hit.at + phrase.length);
  }
  return <Fragment>{nodes}</Fragment>;
}

/** What Limited means for this row: the chosen projects, or the cap. Kept while Off or On, so switching back restores it. */
function LimitedChoice({ row }: { row: LabRow }) {
  const C = LABS.copy;
  const projectMap = useIdx((s) => s.projects);
  const projects = useMemo(() => Object.values(projectMap).filter((p) => !p.archived).sort((a, b) => a.name.localeCompare(b.name)), [projectMap]);
  if (row.limited.kind === 'cap') {
    const { min, max, unit } = row.limited;
    const cap = labCap(row);
    return (
      <label className="flex items-center gap-2 text-xs">
        <span>{C.limitedCap(cap, unit)}</span>
        <input type="range" aria-label={C.limitedCap(cap, unit)} min={min} max={max} value={cap} className="accent-primary"
          onChange={(e) => void setLab({ id: row.id, cap: Number(e.target.value) })} />
      </label>
    );
  }
  const chosen = new Set(row.projects);
  const toggle = (id: string, on: boolean) => {
    const next = on ? [...row.projects, id] : row.projects.filter((p) => p !== id);
    void setLab({ id: row.id, projects: next });
  };
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="text-xs font-medium">{C.limitedProjects}</legend>
      {chosen.size === 0 ? <p className="text-xs text-muted-foreground">{C.limitedProjectsNone}</p> : null}
      <ul aria-label={C.choose} className="flex max-h-licence-text-max flex-col overflow-y-auto">
        {projects.map((p) => (
          <li key={p.id} className="flex min-w-0 items-center gap-1 text-sm">
            <Check checked={chosen.has(p.id)} aria-label={p.name} onChange={(e) => toggle(p.id, e.target.checked)} />
            <span className="min-w-0 truncate" title={p.name}>{p.name}</span>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}
