import { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { dateDays, filterHits, noFilters, searchLocal, SEARCH_MIN_CHARS, type Connection, type SearchChatState, type SearchFilters } from '@idx/phone-core';
import { AGENT_CHOICE_LABEL, GLOSSARY } from '@idx/protocol/config';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { searchMessages, type MessageSearch } from '../net';
import { go, useApp } from '../store';
import { SPACE, TYPE, useTheme } from '../theme';
import { Btn, Chip, EmptyState, Group, LargeHeader, Row, Screen, SearchField, SectionTitle, T, ago, useCompactHeader } from '../ui';

const S = PHONE_V2.copy.search;
const CFG = PHONE_V2.search;

/**
 * IDX-746 P5 (lab screen 4, variant A): Search. What the host can search: MESSAGE TEXT (its index of user and assistant messages, not
 * tool output). Chat titles and project names are matched on the phone from the lists it holds. Filters: CLI, project, state, date.
 */
export function SearchScreen({ conn }: { conn?: Connection | undefined }) {
  const { c } = useTheme();
  const compact = useCompactHeader();
  const sessions = useApp((x) => x.sessions);
  const attention = useApp((x) => x.attention);
  const projects = useApp((x) => x.projects);
  const [q, setQ] = useState('');
  const [f, setF] = useState<SearchFilters>({});
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [msg, setMsg] = useState<MessageSearch | null>(null);
  const query = q.trim();
  const ready = query.length >= SEARCH_MIN_CHARS;

  useEffect(() => {
    setMsg((cur) => (cur === null ? cur : null));
    if (!conn || !ready) return;
    let live = true;
    const t = setTimeout(() => { void searchMessages(conn, query).then((r) => { if (live) setMsg(r); }); }, CFG.debounceMs);
    return () => { live = false; clearTimeout(t); };
  }, [conn, query, ready]);

  const now = Date.now();
  const local = useMemo(() => searchLocal(query, { projects, sessions, attention }, f, now), [query, projects, sessions, attention, f]); // eslint-disable-line react-hooks/exhaustive-deps
  const hits = useMemo(() => (msg?.ok ? filterHits(msg.hits, { sessions, attention, projects }, f, now) : []), [msg, sessions, attention, projects, f]); // eslint-disable-line react-hooks/exhaustive-deps
  const projectName = (id: string) => { const p = projects.find((x) => x.id === id); return p && !p.quick ? p.name : GLOSSARY.noProject; };
  const set = <K extends keyof SearchFilters>(k: K, v: SearchFilters[K]) => setF((cur) => ({ ...cur, [k]: cur[k] === v ? undefined : v }));
  const note = msg && !msg.ok ? S.failed : msg?.ok && msg.index === 'off' ? S.indexOff : msg?.ok && msg.index === 'building' ? S.indexBuilding : null;
  const total = local.chats.length + local.projects.length + hits.length;
  const chips = (label: string, items: Array<[string, string, boolean, () => void, string?]>) => (
    <View style={st.chipRow}>
      <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{label}</T>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.chips}>
        {items.map(([id, text, on, press, mark]) => <Chip key={id} on={on} label={text} onPress={press} testID={id} {...(mark ? { mark } : {})} />)}
      </ScrollView>
    </View>
  );
  const recentProjects = useMemo(() => projects.filter((p) => !p.archived && !p.quick).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt).slice(0, 12), [projects]);
  const dateWord = (days: number) => { const id = CFG.dates.find((d) => d.days === days)?.id; return id ? S.dateLabel[id] : S.days(days); };

  return (
    <Screen testID="screen-search" edges={['top', 'left', 'right']}>
      <LargeHeader compact={compact.compact} title={S.title} />
      <View style={st.box}>
        <SearchField value={q} onChange={setQ} placeholder={S.placeholder} testID="search-input" onCancel={() => setQ('')} />
      </View>
      <ScrollView style={st.scroll} testID="search-results" keyboardShouldPersistTaps="handled" contentContainerStyle={st.list} onScroll={compact.onScroll} scrollEventThrottle={compact.scrollEventThrottle}>
        <View style={st.pad}><Btn kind="plain" label={S.filters} onPress={() => setFiltersOpen((v) => !v)} testID="search-filters" /></View>
        {filtersOpen ? (
          <>
            {chips(S.cli, CFG.clis.map((k) => [`filter-cli-${k}`, AGENT_CHOICE_LABEL[k], f.cli === k, () => set('cli', k), k]))}
            {chips(S.state, CFG.states.map((k) => [`filter-state-${k}`, S.stateLabel[k], f.state === k, () => set('state', k as SearchChatState)]))}
            {chips(S.date, CFG.dates.map((d) => [`filter-date-${d.id}`, S.dateLabel[d.id], f.days === d.days, () => set('days', dateDays(d.id))]))}
            {chips(S.project, recentProjects.map((p) => [`filter-project-${p.id}`, p.name, f.projectId === p.id, () => set('projectId', p.id)]))}
          </>
        ) : null}
        {!noFilters(f) ? (
          <View style={st.active}>
            {f.cli ? <Chip on label={(AGENT_CHOICE_LABEL as Readonly<Record<string, string>>)[f.cli] ?? f.cli} onPress={() => set('cli', f.cli)} testID="active-cli" mark={f.cli} /> : null}
            {f.state ? <Chip on label={S.stateLabel[f.state]} onPress={() => set('state', f.state)} testID="active-state" /> : null}
            {f.days ? <Chip on label={dateWord(f.days)} onPress={() => set('days', f.days)} testID="active-date" /> : null}
            {f.projectId ? <Chip on label={projectName(f.projectId)} onPress={() => set('projectId', f.projectId)} testID="active-project" /> : null}
            <Btn kind="plain" label={S.clear} onPress={() => setF({})} testID="filter-clear" />
          </View>
        ) : null}
        <T style={[TYPE.footnote, st.scope, { color: c['subtle-foreground'] }]} testID="search-scope">{S.scope}</T>
        {note ? <T style={[TYPE.subhead, st.scope, { color: c['muted-foreground'] }]} testID="search-note">{note}</T> : null}
        {ready && total > 0 && conn && msg === null ? <T style={[TYPE.footnote, st.scope, { color: c['muted-foreground'] }]} testID="search-still">{S.searching}</T> : null}

        {!ready ? <EmptyState icon="search" title={S.hint} testID="search-hint" /> : total === 0 && (msg !== null || !conn) ? <EmptyState icon="search" title={S.none} testID="search-none" actionLabel={PHONE_WEB.copy.newChat} onAction={() => go({ name: 'new-chat' })} /> : (
          <>
            {local.chats.length > 0 ? (<><SectionTitle title={S.chatsCount(local.chats.length)} /><Group>
              {local.chats.slice(0, 20).map((x, i) => (
                <Row key={x.id} testID={`found-chat-${x.id}`} first={i === 0} kind={x.kind} eyebrow={projectName(x.projectId)} age={ago(x.lastEventAt)} title={x.title || GLOSSARY.newChat} onPress={() => go({ name: 'chat', id: x.id })} />
              ))}
            </Group></>) : null}
            {hits.length > 0 ? (<><SectionTitle title={S.messagesCount(hits.length)} /><Group>
              {hits.map((h, i) => (
                <Row key={h.messageId} testID={`hit-${h.messageId}`} first={i === 0} kind={h.cli} eyebrow={projectName(h.projectId)} age={ago(h.ts)} title={sessions[h.sessionId]?.title || GLOSSARY.newChat}
                  detailLines={3} detail={h.snippet} detailMark={query} onPress={() => go({ name: 'chat', id: h.sessionId })} />
              ))}
            </Group></>) : null}
            {local.projects.length > 0 ? (<><SectionTitle title={S.projectsCount(local.projects.length)} /><Group>
              {local.projects.slice(0, 10).map((r, i) => (
                <Row key={r.project.id} testID={`found-project-${r.project.id}`} first={i === 0} title={r.project.name} detail={S.projectChats(r.chats)} onPress={() => go({ name: 'project', id: r.project.id })} />
              ))}
            </Group></>) : null}
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

const st = StyleSheet.create({
  box: { paddingHorizontal: SPACE.lg, paddingBottom: SPACE.sm },
  active: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: SPACE.sm, paddingHorizontal: SPACE.lg, paddingBottom: SPACE.sm },
  scroll: { flex: 1 },
  list: { flexGrow: 1, paddingBottom: SPACE.xl },
  chipRow: { paddingLeft: SPACE.lg, gap: SPACE.xs, paddingBottom: SPACE.sm },
  chips: { flexDirection: 'row', gap: SPACE.sm, paddingRight: SPACE.lg },
  pad: { paddingHorizontal: SPACE.lg },
  scope: { marginHorizontal: SPACE.lg + SPACE.lg, marginTop: SPACE.sm },
});
