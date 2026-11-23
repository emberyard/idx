import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { needsYouCount, projectRows, matches, type Connection, type ProjectRow } from '@idx/phone-core';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { loadCards } from '../net';
import { go, useApp } from '../store';
import { SPACE, TYPE, useTheme } from '../theme';
import { LargeHeader, Screen, ago, useCompactHeader } from '../ui';
import { EmptyState, Row, SearchField, Section, T } from '../kit';
import { useProbe } from '../probe';

const P = PHONE_V2.copy.projects;

/** The status words of a project row: what needs you, what runs, the branch. Calm ("Quiet") when nothing does. */
export function statusLine(r: ProjectRow, branch: string | null | undefined): string {
  const { needs, rest } = statusParts(r, branch);
  return [needs, rest].filter(Boolean).join(' \u00b7 ');
}

/** The same words in two parts, so a row can colour the "needs you" part and keep the rest quiet. */
export function statusParts(r: ProjectRow, branch: string | null | undefined): { needs: string | null; rest: string } {
  const parts = [r.running > 0 ? P.running(r.running) : null].filter(Boolean) as string[];
  if (parts.length === 0 && r.needs === 0) parts.push(P.quiet);
  if (branch) parts.push(branch);
  return { needs: r.needs > 0 ? needsYouCount(r.needs) : null, rest: parts.join(' \u00b7 ') };
}

/** IDX-746 P5 (lab screen 3, variant A): the project list with live status, a filter, pinned first. */
export function ProjectsScreen({ conn }: { conn?: Connection | undefined }) {
  const viewport = useProbe('viewport', 'projects-list', 'projects');
  const { c } = useTheme();
  const compact = useCompactHeader();
  const projects = useApp((x) => x.projects);
  const sessions = useApp((x) => x.sessions);
  const attention = useApp((x) => x.attention);
  const cards = useApp((x) => x.cards);
  const [q, setQ] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const refresh = useCallback(async () => {
    if (!conn) return;
    setRefreshing(true);
    await loadCards(conn);
    setRefreshing(false);
  }, [conn]);
  useEffect(() => { if (conn) void loadCards(conn); }, [conn]);
  const { pinned, rest } = useMemo(() => projectRows({ projects, sessions, attention }), [projects, sessions, attention]);
  const keep = (r: ProjectRow) => !q.trim() || matches(r.project.name, q);
  const pin = pinned.filter(keep);
  const all = rest.filter(keep);
  const list = (rows: ProjectRow[]) => rows.map((r, i) => {
    const { needs, rest } = statusParts(r, cards[r.project.id]?.branch);
    return (
      <Row key={r.project.id} testID={`project-${r.project.id}`} first={i === 0} onPress={() => go({ name: 'project', id: r.project.id })}
        accessibilityLabel={`${r.project.name}, ${statusLine(r, cards[r.project.id]?.branch)}, ${ago(r.lastAt)}`}>
        <View style={st.titleRow}>
          <T style={[TYPE.rowTitle, st.grow, { color: c['foreground-strong'] }]} numberOfLines={1} cutOk>{r.project.name}</T>
          <T style={[TYPE.meta, TYPE.num, { color: c['ink-3'] }]}>{ago(r.lastAt)}</T>
        </View>
        <T style={[TYPE.secondary, { color: c['ink-2'] }]} numberOfLines={1} cutOk>
          {needs ? <T style={[TYPE.secondary, { color: c['attn-text'] }]}>{needs}</T> : null}{needs && rest ? ' \u00b7 ' : ''}{rest}
        </T>
      </Row>
    );
  });
  return (
    <Screen testID="screen-projects" edges={useApp((s) => s.nativeChrome) ? ['left', 'right'] : ['top', 'left', 'right']}>
      {useApp((s) => s.nativeChrome) ? null : <LargeHeader compact={compact.compact} title={P.title} />}
      <View style={st.filter}>
        <SearchField value={q} onChange={setQ} placeholder={P.filterPlaceholder} testID="projects-filter" />
      </View>
      <ScrollView ref={viewport} style={{ flex: 1 }} testID="projects-list" contentContainerStyle={st.list} keyboardShouldPersistTaps="handled" onScroll={compact.onScroll} scrollEventThrottle={compact.scrollEventThrottle}
        refreshControl={conn ? <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={c['ink-2']} testID="projects-refresh" /> : undefined}>
        {pin.length + all.length === 0 ? <EmptyState icon="folder" title={q.trim() ? P.noMatch : P.empty} testID="projects-empty" /> : (
          <>
            {pin.length > 0 ? <Section first title={P.pinned}>{list(pin)}</Section> : null}
            {all.length > 0 ? <Section first={pin.length === 0} title={P.all}>{list(all)}</Section> : null}
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

const st = StyleSheet.create({
  filter: { paddingHorizontal: SPACE.lg, paddingBottom: SPACE.sm },
  list: { flexGrow: 1, paddingBottom: SPACE.xl },
  grow: { flex: 1 },
  titleRow: { flexDirection: 'row', alignItems: 'baseline', gap: SPACE.sm },
});
