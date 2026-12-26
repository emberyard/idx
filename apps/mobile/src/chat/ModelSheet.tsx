import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { has, modelItems, modelSheetList, type Connection, type ModelItem } from '@idx/phone-core';
import { AGENT_CHOICE_LABEL, MODELS, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { COMPOSER_PICKERS } from '@idx/protocol/config-pickers';
import { namedUncensored } from '@idx/protocol/model-places';
import type { PickChange } from '@idx/protocol/model-picks';
import { applyChange } from '@idx/protocol/model-picks';
import { compactModelName } from '@idx/protocol/model-search';
import type { ModelInfo } from '@idx/protocol/schemas';
import { PHONE_GRID } from '@idx/tokens';
import { BrandMark, isBrandIcon } from '../BrandMark';
import { Chip, HeldMenu, heldOnly, Icon, menuAccess, Press, SearchField, T, TextButton, type MenuItem } from '../kit';
import { ProviderMark, providerMarkFor } from '../ProviderMark';
import { useShotMenu } from '../shotFixture';
import { useApp } from '../store';
import { HAIRLINE, HIT, SPACE, TYPE, useTheme } from '../theme';

const P = PHONE_NATIVE.picker;
const PL = COMPOSER_PICKERS.places;
const U = COMPOSER_PICKERS.uncensored;
const V = COMPOSER_PICKERS.venice;
const FAV = 'fav';
/** A row's name keeps this much of a long model id. */
const NAME_MAX = 64;

/** Kept per connection, so the sheet opens with the lists it already read. */
const lists = new WeakMap<Connection, Map<string, ModelInfo[]>>();

/** The CLI's own model list of each account, asked while `ids` names it (the Mac answers from its memory; no agent is started). */
export function useAccountModels(conn: Connection, online: boolean, ids: readonly string[]): Readonly<Record<string, ModelInfo[]>> {
  const key = ids.join('\n');
  const [, setRead] = useState(0);
  useEffect(() => {
    if (!online) return undefined;
    let live = true;
    for (const id of key.split('\n').filter(Boolean)) {
      void conn.call('account.models', { id }).then((r) => {
        lists.set(conn, (lists.get(conn) ?? new Map<string, ModelInfo[]>()).set(id, r.models));
        if (live) setRead((n) => n + 1);
      }, () => undefined);
    }
    return () => { live = false; };
  }, [conn, online, key]);
  const held = lists.get(conn);
  return Object.fromEntries(ids.flatMap((id) => { const m = held?.get(id); return m ? [[id, m]] : []; }));
}

export interface ModelSheetParts { header: ReactNode; body: ReactNode; footer: ReactNode }

/**
 * IDX-2057: the one model sheet of New chat and of a chat: agents as a row of icon and word (Favourites first), the chosen agent's
 * favourites then its other models, OpenCode's places and Uncensored fixed above, search at the bottom across every agent.
 * Returns the three parts a `Sheet` holds.
 */
export function useModelSheet({ conn, online, visible, agents, items, selected, onAgent, onPick, picking, defaultRow, testRow }: {
  conn: Connection; online: boolean; visible: boolean;
  /** The agents offered. A started chat names its own only: there is no agent row then. */
  agents: readonly string[];
  /** Each agent's rows, already cut to what this chat may use. */
  items: Readonly<Record<string, readonly ModelItem[]>>;
  selected: { agent: string; value: string } | null;
  /** New chat: an agent was chosen on the row, so its last used model is chosen with it. */
  onAgent?: ((agent: string) => void) | undefined;
  onPick: (agent: string, value: string) => void;
  /** The model on its way to the Mac. */
  picking?: string | null | undefined;
  /** New chat: the agent's own default is a row. */
  defaultRow?: boolean | undefined;
  /** The test id of a row. */
  testRow: (value: string) => string;
}): ModelSheetParts {
  const { c } = useTheme();
  const picks = useApp((x) => x.picks);
  const starsHere = useApp((x) => x.compat === null || has(x.compat, 'model.picks'));
  const own = selected?.agent ?? agents[0] ?? FAV;
  const [view, setView] = useState(own);
  const [query, setQuery] = useState('');
  const [place, setPlace] = useState('all');
  const [uncensoredOnly, setUncensoredOnly] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const [failed, setFailed] = useState(false);
  // Every opening starts at the agent in use, with nothing typed or filtered (pictures may ask for an agent, words or a place).
  const shot = useShotMenu((x) => x.models);
  useEffect(() => { if (visible) { setView(shot?.view ?? own); setQuery(shot?.query ?? ''); setPlace(shot?.place ?? 'all'); setUncensoredOnly(false); setOpen(new Set()); setFailed(false); } }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps
  const single = agents.length < 2 && onAgent === undefined;
  const shownView = single ? agents[0] ?? FAV : view;

  /** Shown at once; the Mac's answer is the list. What it did not save goes back, and says so. */
  const change = useCallback((ch: PickChange) => {
    const before = useApp.getState().picks;
    if (!before) return;
    setFailed(false);
    useApp.setState({ picks: applyChange(before, ch) });
    const call = ch.kind === 'star' ? conn.call('modelPicks.setStar', { agent: ch.agent as never, model: ch.model, on: ch.on }) : conn.call('modelPicks.setMark', { agent: ch.agent as never, model: ch.model, mark: ch.mark });
    void call.then((next) => useApp.setState({ picks: next }), () => { useApp.setState({ picks: before }); setFailed(true); });
  }, [conn]);

  const stars = picks?.starred ?? {};
  const list = modelSheetList({ view: shownView, query, agents, items, stars, place, uncensoredOnly, open, selected });
  const canChange = online && starsHere && picks !== null;
  const searching = query.trim() !== '';

  const row = (m: ModelItem, first: boolean) => {
    const isStar = (stars[m.agent] ?? []).includes(m.value);
    const on = selected?.agent === m.agent && selected.value === m.value;
    const mark = m.value ? providerMarkFor(m.agent, m.value) : null;
    const name = compactModelName(m.label, NAME_MAX);
    const venice = m.venice?.inputPerM !== undefined && m.venice.outputPerM !== undefined ? V.price(m.venice.inputPerM, m.venice.outputPerM) : null;
    const tag = m.uncensored && !namedUncensored({ value: '', label: m.label }) ? V.uncensoredTag : null;
    const sub = [shownView === FAV ? m.home : m.detail, m.venice?.privacy ? V.privacy[m.venice.privacy] : null, tag].filter(Boolean).join(' \u00b7 ');
    const marks: MenuItem[] = m.agent === 'opencode' && m.value && canChange ? [
      ...(m.uncensored === null ? [{ id: 'mark-yes', title: U.menu.yes, onPress: () => change({ kind: 'mark', agent: m.agent, model: m.value, mark: true }) }] : [{ id: 'mark-no', title: U.menu.no, onPress: () => change({ kind: 'mark', agent: m.agent, model: m.value, mark: false }) }]),
      ...(m.marked !== undefined ? [{ id: 'mark-auto', title: U.menu.auto, onPress: () => change({ kind: 'mark', agent: m.agent, model: m.value, mark: null }) }] : []),
    ] : [];
    return (
      <View key={`${m.agent}:${m.value}`} style={[st.row, first ? null : { borderTopWidth: HAIRLINE, borderTopColor: c.hairline }, online ? null : st.off]}>
        <Press onPress={() => onPick(m.agent, m.value)} disabled={!online} testID={testRow(m.value)} hitSlop={0} style={st.pick} state={{ selected: on, busy: picking === m.value }}
          label={[name, mark?.label, sub, venice, m.uncensored && !tag ? V.uncensoredTag : null].filter(Boolean).join(', ')}
          {...(marks.length > 0 ? { onLongPress: heldOnly, ...menuAccess(marks) } : {})}>
          {mark ? <ProviderMark kind={m.agent} model={m.value} size={16} ink={c['ink-2']} /> : null}
          <View style={st.words}>
            <T style={[TYPE.rowTitle, { color: c['foreground-strong'] }]} numberOfLines={2} cutOk>{name}</T>
            {sub ? <T style={[TYPE.meta, { color: c['ink-3'] }]} numberOfLines={1} ellipsizeMode="middle" cutOk>{sub}</T> : null}
            {venice ? <T style={[TYPE.meta, TYPE.num, { color: c['ink-3'] }]}>{venice}</T> : null}
          </View>
          <View style={st.check}>{on || picking === m.value ? <Icon name="check" color={picking === m.value ? c['ink-3'] : c['foreground-strong']} size={SPACE.lg} /> : null}</View>
          <HeldMenu items={marks} title={name} testID={`${testRow(m.value)}-marks`} />
        </Press>
        {m.value && starsHere && picks ? (
          <Press onPress={() => change({ kind: 'star', agent: m.agent, model: m.value, on: !isStar })} disabled={!canChange} testID={`star-${m.agent}-${m.value}`} hitSlop={0}
            label={isStar ? P.removeStar(name) : P.addStar(name)} state={{ selected: isStar }} style={st.star}>
            <Icon name={isStar ? 'star-on' : 'star'} color={isStar ? c['foreground-strong'] : c['ink-3']} size={SPACE.lg + SPACE.xs} />
          </Press>
        ) : <View style={st.star} />}
      </View>
    );
  };

  // The agent's own default: first in its list, never a favourite.
  const fallback: ModelItem | null = defaultRow && shownView !== FAV && !searching && place === 'all' && !uncensoredOnly
    ? { agent: shownView, value: '', label: PHONE_REMOTE.v2.newChat.modelDefault, full: '', local: false, free: false, uncensored: null } : null;

  const pill = (id: string, label: string, mark?: string) => (
    <Chip key={id} testID={`model-agent-${id}`} label={label} on={view === id} {...(mark && isBrandIcon(mark) ? { mark } : {})}
      onPress={() => { setView(id); setPlace('all'); setUncensoredOnly(false); if (id !== FAV) onAgent?.(id); }} />
  );
  const strip = single ? null : (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={st.strip} testID="model-agents">
      {pill(FAV, COMPOSER_PICKERS.rail.favourites)}
      {agents.map((a) => pill(a, (AGENT_CHOICE_LABEL as Record<string, string>)[a] ?? a, a))}
    </ScrollView>
  );
  const filters = list.places.length === 0 ? null : (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={st.strip} testID="model-places" accessibilityLabel={PL.label}>
      {list.places.map((p) => <Chip key={p.id} testID={`place-${p.id}`} label={`${p.label} ${p.count}`} on={place === p.id} disabled={p.count === 0 && p.id !== 'all'} onPress={() => setPlace(p.id)} />)}
      <Chip testID="uncensored-only" label={PL.uncensored} on={uncensoredOnly} onPress={() => setUncensoredOnly((v) => !v)} />
    </ScrollView>
  );
  const nothing = list.sections.length === 0 && !fallback;
  const note = (text: string, testID: string) => <T style={[TYPE.secondary, st.note, { color: c['ink-2'] }]} testID={testID}>{text}</T>;
  return {
    header: strip || filters ? <View style={st.head}>{strip}{filters}</View> : null,
    body: (
      <View style={st.body} testID="sheet-models">
        {!starsHere ? note(P.favouritesOldMac, 'favourites-old-mac') : null}
        {failed ? <T style={[TYPE.meta, st.note, { color: c['danger-text'] }]} accessibilityRole="alert" testID="star-failed">{P.starFailed}</T> : null}
        {fallback ? row(fallback, true) : null}
        {list.sections.map((s) => (
          <View key={s.id} testID={`model-section-${s.id}`}>
            {s.title ? <T style={[TYPE.metaStrong, st.heading, { color: c['ink-2'] }]} accessibilityRole="header">{s.title}</T> : null}
            {s.rows.map((m, i) => row(m, i === 0))}
            {s.more ? <View style={st.note}><TextButton testID={`show-all-${s.more.place}`} label={PL.showAll(s.more.total)} onPress={() => setOpen((o) => new Set([...o, s.more!.place]))} /></View> : null}
          </View>
        ))}
        {nothing ? note(shownView === FAV && !searching ? P.noFavourites : PL.none, 'models-none') : null}
      </View>
    ),
    footer: (
      <SearchField value={query} onChange={setQuery} placeholder={single ? P.searchModels : P.search} testID="model-search" {...(shot?.query !== undefined && visible ? { open: true } : {})} />
    ),
  };
}

/** The rows of each agent from the lists read, with the person's marks. `keepDefault` = the CLI's own "default" alias stays a row. */
export function useModelItems(byAgent: Readonly<Record<string, readonly ModelInfo[] | undefined>>, keepDefault: boolean): Readonly<Record<string, ModelItem[]>> {
  const marks = useApp((x) => x.picks?.marks);
  return useMemo(() => Object.fromEntries(Object.entries(byAgent).map(([agent, models]) => [agent, modelItems(agent, (models ?? []).filter((m) => keepDefault || m.value !== MODELS.defaultAlias), marks ?? {})])), [byAgent, keepDefault, marks]);
}

const st = StyleSheet.create({
  head: { gap: SPACE.sm, marginHorizontal: -PHONE_GRID.edge },
  /** A chip is drawn 32 pt and answers 44: the padding keeps that reach inside the row. */
  strip: { gap: PHONE_GRID.gap, paddingHorizontal: PHONE_GRID.text, paddingVertical: SPACE.sm - SPACE.xs / 2 },
  body: { marginHorizontal: -PHONE_GRID.edge },
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, paddingRight: PHONE_GRID.edge / 2 },
  pick: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: HIT + SPACE.sm, paddingLeft: PHONE_GRID.text, paddingVertical: SPACE.sm - SPACE.xs / 2 },
  words: { flex: 1, minWidth: 0 },
  check: { width: SPACE.lg },
  star: { width: HIT, height: HIT, alignItems: 'center', justifyContent: 'center' },
  off: { opacity: 0.38 },
  heading: { paddingHorizontal: PHONE_GRID.text, paddingTop: SPACE.md, paddingBottom: SPACE.xs },
  note: { paddingHorizontal: PHONE_GRID.text, paddingVertical: SPACE.sm },
});
