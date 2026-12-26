/**
 * IDX-2057: what the phone's one model sheet lists, from the CLI's own model lists and the host's stars and marks. Pure; the rules (places,
 * uncensored, matching) are the Mac's, from `@idx/protocol`.
 */
import { AGENT_CHOICE_LABEL } from '@idx/protocol/config';
import { COMPOSER_PICKERS } from '@idx/protocol/config-pickers';
import { costOf, placeOf, placeSections, placesOf, providerParts, uncensoredSource, type Place, type UncensoredSource } from '@idx/protocol/model-places';
import { markKey, type Marks, type Stars } from '@idx/protocol/model-picks';
import { rankModels } from '@idx/protocol/model-search';
import { phoneModelChoices } from '@idx/protocol/phone-model';
import type { ModelInfo } from '@idx/protocol/schemas';

export interface ModelItem {
  agent: string;
  /** The CLI's own id; '' = the agent's default. */
  value: string;
  label: string;
  /** The CLI's whole name, provider and all: what says where an OpenCode model runs. */
  full: string;
  /** The id, where the label alone does not tell two long ones apart. */
  detail?: string | undefined;
  local: boolean;
  free: boolean;
  /** OpenCode only: where it runs, in the heading's words. */
  home?: string | undefined;
  uncensored: UncensoredSource | null;
  venice?: ModelInfo['venice'];
  marked?: boolean | undefined;
}

/** One agent's rows: the CLI's own list without billed Cursor models. New chat drops the CLI's "default" alias (it has its own default row). */
export function modelItems(agent: string, models: readonly ModelInfo[], marks: Marks): ModelItem[] {
  return phoneModelChoices(agent, models).map((m) => {
    const row = { value: m.value, label: m.displayName || m.value };
    const place = agent === 'opencode' ? placeOf(row) : undefined;
    const marked = marks[markKey(agent, m.value)];
    const label = place ? providerParts(row).model : row.label;
    const local = place?.kind === 'mac' || m.facts?.local === true;
    return {
      agent, value: m.value, label, full: row.label,
      ...(/[:/]/.test(m.value) && m.value !== label ? { detail: m.value } : {}),
      local, free: place !== undefined && costOf(row, place) === 'free',
      ...(place ? { home: place.label } : {}),
      uncensored: uncensoredSource({ ...row, venice: m.venice, marked }),
      ...(m.venice ? { venice: m.venice } : {}),
      ...(marked !== undefined ? { marked } : {}),
    };
  });
}

const searchRow = (m: ModelItem) => ({
  id: m.value, name: m.label,
  extra: [(AGENT_CHOICE_LABEL as Record<string, string>)[m.agent] ?? m.agent, m.detail ?? '', m.home ?? '', m.uncensored ? 'uncensored' : '', m.local ? 'local' : '', m.free ? 'free' : ''].join(' '),
});

export interface ModelSection { id: string; title?: string | undefined; rows: ModelItem[]; /** "Show all N" of one place. */ more?: { place: string; total: number } | undefined }
export interface ModelSheetList {
  sections: ModelSection[];
  /** OpenCode's filter row: All, then each place with how many it holds now. Empty for every other view. */
  places: Array<{ id: string; label: string; count: number }>;
}

export interface ModelListFacts {
  /** 'fav', or one agent. */
  view: string;
  query: string;
  /** The agents the sheet may offer, in their order (a started chat: its own only). */
  agents: readonly string[];
  items: Readonly<Record<string, readonly ModelItem[]>>;
  stars: Stars;
  place: string;
  uncensoredOnly: boolean;
  open: ReadonlySet<string>;
  /** The model in use: it stays drawn in a short place. */
  selected: { agent: string; value: string } | null;
}

const starred = (agent: string, f: ModelListFacts): ModelItem[] => (f.stars[agent] ?? []).flatMap((id) => {
  const row = f.items[agent]?.find((m) => m.value === id);
  return row ? [row] : [];
});

export function modelSheetList(f: ModelListFacts): ModelSheetList {
  const P = COMPOSER_PICKERS.places;
  const q = f.query.trim();
  const F = COMPOSER_PICKERS.rail.favourites;
  const name = (a: string): string => (AGENT_CHOICE_LABEL as Record<string, string>)[a] ?? a;
  // OpenCode's places and switch narrow OpenCode, also while searching in it.
  const inPlaces = f.view === 'opencode';
  if (!inPlaces && q) {
    // Search crosses every agent, the best matches first, grouped under their agent.
    const found = rankModels(f.agents.flatMap((a) => f.items[a] ?? []), q, searchRow, (m) => ((f.stars[m.agent] ?? []).includes(m.value) ? 2 : 0));
    const order = [...new Set(found.map((m) => m.agent))];
    return { places: [], sections: order.map((a) => ({ id: a, title: name(a), rows: found.filter((m) => m.agent === a) })) };
  }
  if (f.view === 'fav') return { places: [], sections: f.agents.flatMap((a) => { const rows = starred(a, f); return rows.length ? [{ id: a, title: name(a), rows }] : []; }) };
  const all = f.items[f.view] ?? [];
  const kept = (m: ModelItem): boolean => !f.uncensoredOnly || m.uncensored !== null;
  const matched = (q ? rankModels(all, q, searchRow) : [...all]).filter(kept);
  const favourites = q ? [] : starred(f.view, f).filter(kept);
  const fav = new Set(favourites.map((m) => m.value));
  const top = (rows: ModelItem[]): ModelSection[] => (rows.length ? [{ id: 'fav', title: F, rows }] : []);
  if (!inPlaces) {
    const rest = matched.filter((m) => !fav.has(m.value));
    return { places: [], sections: [...top(favourites), ...(rest.length ? [{ id: f.view, title: favourites.length ? name(f.view) : undefined, rows: rest }] : [])] };
  }
  // Where a model runs is read from the id and the CLI's own full name, as on the Mac.
  const byPlace = (rows: readonly ModelItem[]) => rows.map((m) => ({ value: m.value, label: m.full, item: m }));
  const places: Place[] = placesOf(byPlace(all));
  const count = (id: string): number => (id === 'all' ? matched.length : byPlace(matched).filter((r) => placeOf(r).id === id).length);
  const here = f.place === 'all' ? favourites : favourites.filter((m) => byPlace([m]).some((r) => placeOf(r).id === f.place));
  const sections = placeSections(byPlace(matched.filter((m) => !fav.has(m.value))), places, {
    place: f.place, searching: q !== '', open: f.open, inUse: (r) => f.selected?.agent === 'opencode' && f.selected.value === r.value,
  }).map(({ place, cost, rows, total }): ModelSection => ({
    id: `place:${place.id}`, title: cost ? `${place.label} \u00b7 ${cost}` : place.label, rows: rows.map((r) => r.item),
    ...(total !== undefined ? { more: { place: place.id, total } } : {}),
  }));
  return { places: [{ id: 'all', label: P.all, count: count('all') }, ...places.map((p) => ({ id: p.id, label: p.short, count: count(p.id) }))], sections: [...top(here), ...sections] };
}
