import { FlaskConical, TriangleAlert } from 'lucide-react';
import { AUTO_PARK, LABS, type LabState } from '#config';
import { labAlreadyDrawn, labHeld, labHome, type LabHome } from '@idx/protocol/config-default-on';
import { SETTINGS_LOOK, SETTINGS_PAGES, lookLabelOf } from '@idx/protocol/config-settings-look';
import { useSettingsLook } from './look';
import type { LabRow } from '@idx/protocol/schemas';
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { LAB_EXTRAS, useAutoParkPreview } from './labExtras';
import { useActions, useIdx } from '../store/context';
import type { SettingsSection } from '../store/store';
import { setLab, useLabsStore } from '../store/labs';
import { BetaMark, Check, EmptyState, Switch, TextLink, Truncate } from '../ui';
import { Section, Sections, SettingRow } from './row';

/**
 * ticket 708 / ticket 1165 Settings ▸ Chats ▸ Beta features: one line per registered feature: its name, one line of help, and the Off / Limited / On switch. What it writes and the
 * long words sit behind More. "Limited means…" is said once at the top. The host owns the answer; a flip reaches every window at once (`labs.changed`) and never
 * deletes the feature's data. Words: `LABS.copy`.
 * ticket 1440: Labs lists EVERY switchable Labs feature, so it is never an empty page while its switches sit elsewhere. A feature that also sits on the page it
 * changes (`LAB_HOMES`) is listed under that page's name with a way there; it is the same switch, the same stored value, in both places.
 */
export function LabsSettings() {
  const snapshot = useLabsStore((s) => s.snapshot);
  const load = useLabsStore((s) => s.load);
  const actions = useActions();
  const rows = (snapshot?.features ?? []).filter((f) => !f.retired && !labHeld(f.id));
  const own = rows.filter((f) => labHome(f.id) === 'labs');
  // Grouped in the order of the Settings list, so Labs reads like the list beside it.
  const order = SETTINGS_LOOK.items.map((item) => item.id as string);
  const homes = [...new Set(rows.map((f) => labHome(f.id)).filter((h): h is LabHome => h !== 'labs'))]
    .sort((a, b) => order.indexOf(SETTINGS_PAGES[a].look) - order.indexOf(SETTINGS_PAGES[b].look));
  return (
    <Sections>
      {load === 'unreachable' ? <p role="status" className="type-meta text-muted-foreground"><TriangleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{LABS.copy.unreachable}</p> : null}
      {rows.length === 0 || own.length > 0 ? (
        <Section name={LABS.section} title={LABS.copy.sectionTitle} more={<><span>{LABS.copy.intro}</span> <span>{LABS.copy.limitedNote}</span></>}>
          {rows.length === 0 ? (
            <EmptyState compact icon={FlaskConical} title={LABS.copy.sectionTitle} description={LABS.copy.empty} />
          ) : (
            <ul aria-label={LABS.section}>{own.map((r) => <LabItem key={r.id} row={r} />)}</ul>
          )}
        </Section>
      ) : <p data-labs-intro className="type-meta text-muted-foreground"><span>{LABS.copy.intro}</span> <span>{LABS.copy.limitedNote}</span></p>}
      {homes.map((home) => {
        const page = lookLabelOf(home);
        return (
          <Section key={home} name={LABS.copy.placedSection(page)} more={<TextLink data-lab-open={home} onClick={() => { useSettingsLook.getState().set(SETTINGS_PAGES[home].look); actions.openSettings(home); }}>{LABS.copy.openPage(page)}</TextLink>}>
            <ul aria-label={LABS.copy.placedSection(page)} data-lab-home={home}>{rows.filter((f) => labHome(f.id) === home).map((r) => <LabItem key={r.id} row={r} />)}</ul>
          </Section>
        );
      })}
    </Sections>
  );
}

/** The one line under a row's name: written for each lab in the config, else the first sentence of its words, cut at a word. */
export function labLine(row: LabRow): string {
  const own = LABS.copy.lines[row.id];
  if (own) return own;
  const first = row.what.split(/(?<=\.)\s/)[0] ?? row.what;
  if (first.length <= LABS.copy.lineMax) return first;
  const cut = first.slice(0, LABS.copy.lineMax - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 1))}…`;
}

/** Working labs on the settings page that owns them. Empty until the host has answered, and empty when none live here. */
export function PlacedLabs({ home, name }: { home: LabHome; name?: string }) {
  const snapshot = useLabsStore((s) => s.snapshot);
  const rows = (snapshot?.features ?? []).filter((f) => !f.retired && !labAlreadyDrawn(f.id) && labHome(f.id) === home);
  if (rows.length === 0) return null;
  const list = <ul aria-label={name ?? LABS.section}>{rows.map((r) => <LabItem key={r.id} row={r} />)}</ul>;
  return name ? <Section name={name}>{list}</Section> : list;
}

function LabItem({ row }: { row: LabRow }) {
  const C = LABS.copy;
  // ticket 705: a feature may add a line under its row and ask before it is first turned on (`LAB_EXTRAS`).
  const extra = LAB_EXTRAS[row.id];
  const [asking, setAsking] = useState<LabState | null>(null);
  const move = (next: LabState) => { if (extra?.confirmFirst?.(row, next) && extra.Confirm) setAsking(next); else void setLab({ id: row.id, state: next }); };
  const park = useAutoParkPreview(row, row.state);
  const parkLine = row.id === AUTO_PARK.labId && park ? AUTO_PARK.copy.previewLine(park.length) : '';
  const line = [labLine(row), parkLine].filter(Boolean).join(' ');
  const limitedOn = row.state !== 'off';
  const more = (
    <>
      {row.what.trim() !== line.trim() ? <span className="block"><LabText text={row.what} /></span> : null}
      <span className="mt-1 block">{C.writes}: {row.writes} {C.keepsData}</span>
    </>
  );
  const below = extra?.Detail || row.state === 'limited' ? (
    <div className="flex flex-col gap-2">
      {extra?.Detail ? <extra.Detail row={row} /> : null}
      {row.state === 'limited' ? <LimitedChoice row={row} /> : null}
    </div>
  ) : null;
  return (
    <li data-lab={row.id} data-lab-state={row.state} className="relative">
      <SettingRow label={row.name} mark={<BetaMark labId={row.id} />} help={line} more={more} below={below}>
        <span className="grid grid-cols-[auto_minmax(4rem,auto)] items-center gap-2">
          <Switch aria-label={row.name} checked={row.state !== 'off'} onChange={(e) => move(e.target.checked ? 'on' : 'off')} />
          {limitedOn ? <TextLink onClick={() => move('limited')}>Limited to…</TextLink> : null}
        </span>
      </SettingRow>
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
    nodes.push(<TextLink key={n}  onClick={() => actions.openSettings(section)}>{phrase}</TextLink>);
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
  if (row.limited.kind === 'cap') return null; // no lab is limited by a number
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
            <Truncate text={p.name} />
          </li>
        ))}
      </ul>
    </fieldset>
  );
}
