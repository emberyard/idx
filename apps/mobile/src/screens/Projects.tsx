import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { chatsOf, needsYouCount, projectRows, matches, workOf, type Connection, type ProjectRow } from '@idx/phone-core';
import { GLOSSARY } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import { loadCards } from '../net';
import { useReview } from '../review';
import { go, useApp } from '../store';
import { TabBar } from '../TabBar';
import { SPACE, TYPE, useTheme } from '../theme';
import { LargeHeader, Screen, ago, useCompactHeader } from '../ui';
import { EmptyState, MetaPath, Row, SearchField, Section, Skeleton, T } from '../kit';
import { useProbe } from '../probe';

const P = PHONE_V2.copy.projects;

/** The status words of a project row: what needs you, what runs, the branch. Calm ("Quiet") when nothing does. */
export function statusLine(r: ProjectRow, branch: string | null | undefined, fresh = 0): string {
  const { needs, rest } = statusParts(r, branch, fresh);
  return [needs, rest].filter(Boolean).join(' \u00b7 ');
}

/** The same words in two parts, so a row can colour the "needs you" part and keep the rest quiet. */
export function statusParts(r: ProjectRow, branch: string | null | undefined, fresh = 0): { needs: string | null; rest: string } {
  // Results nobody has looked at count in words; they are not Needs you.
  const parts = [r.running > 0 ? P.running(r.running) : null, fresh > 0 ? `${fresh} ${PHONE_WORK.copy.bar.toReview}` : null].filter(Boolean) as string[];
  if (parts.length === 0 && r.needs === 0) parts.push(P.quiet);
  if (branch) parts.push(branch);
  return { needs: r.needs > 0 ? needsYouCount(r.needs) : null, rest: parts.join(' \u00b7 ') };
}

/** Up to this many projects he sees them all: no filter. */
const FILTER_ABOVE = 8;

/** IDX-746 P5 (lab screen 3, variant A): the project list with live status, a filter, pinned first. */
export function ProjectsScreen({ conn }: { conn?: Connection | undefined }) {
  const viewport = useProbe('viewport', 'projects-list', 'projects');
  const { c } = useTheme();
  const compact = useCompactHeader();
  const projects = useApp((x) => x.projects);
  const sessions = useApp((x) => x.sessions);
  const attention = useApp((x) => x.attention);
  const cards = useApp((x) => x.cards);
  const loaded = useApp((x) => x.homeLoaded);
  const state = useApp((x) => x.conn);
  const [q, setQ] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const refresh = useCallback(async () => {
    if (!conn) return;
    setRefreshing(true);
    await loadCards(conn);
    setRefreshing(false);
  }, [conn]);
  // The branches: read when the Mac is there, and again each time it comes back.
  const online = state === 'online';
  useEffect(() => { if (conn && online) void loadCards(conn); }, [conn, online]);
  const snoozes = useApp((x) => x.snoozes);
  const links = useReview((x) => x.links);
  // ticket 1904: the counts are the Work screen's, so a project's page shows as many rows as its line says.
  const { pinned, rest, fresh } = useMemo(() => {
    const work = workOf({ projects, sessions, attention, snoozes }, { links });
    const per = (rows: ReadonlyArray<{ session: { projectId: string } }>) => { const n = new Map<string, number>(); for (const r of rows) n.set(r.session.projectId, (n.get(r.session.projectId) ?? 0) + 1); return n; };
    const [needs, running] = [per(work.needs), per(work.working)];
    const count = (r: ProjectRow): ProjectRow => ({ ...r, needs: needs.get(r.project.id) ?? 0, running: running.get(r.project.id) ?? 0 });
    const rows = projectRows({ projects, sessions, attention });
    return { pinned: rows.pinned.map(count), rest: rows.rest.map(count), fresh: per(work.review) };
  }, [projects, sessions, attention, snoozes, links]);
  const quick = useMemo(() => projects.filter((p) => p.quick && !p.archived).map((p) => ({ p, chats: chatsOf({ sessions }, p.id) })).filter((x) => x.chats.length > 0), [projects, sessions]);
  const keep = (r: ProjectRow) => !q.trim() || matches(r.project.name, q);
  const pin = pinned.filter(keep);
  const all = rest.filter(keep);
  const list = (rows: ProjectRow[]) => rows.map((r, i) => {
    const branch = cards[r.project.id]?.branch;
    const { needs, rest } = statusParts(r, null, fresh.get(r.project.id));
    return (
      <Row key={r.project.id} testID={`project-${r.project.id}`} first={i === 0} onPress={() => go({ name: 'project', id: r.project.id })}
        accessibilityLabel={`${r.project.name}, ${statusLine(r, cards[r.project.id]?.branch, fresh.get(r.project.id))}, ${ago(r.lastAt)}`}>
        <View style={st.titleRow}>
          <T style={[TYPE.rowTitle, st.grow, { color: c['foreground-strong'] }]} numberOfLines={1} cutOk>{r.project.name}</T>
          <T style={[TYPE.meta, TYPE.num, { color: c['ink-3'] }]}>{ago(r.lastAt)}</T>
        </View>
        <MetaPath color={c['ink-2']} path={branch} lead={<>{needs ? <T style={[TYPE.secondary, { color: c['attn-text'] }]}>{needs}</T> : null}{needs && rest ? ' \u00b7 ' : ''}{rest}</>} />
      </Row>
    );
  });
  return (
    <Screen testID="screen-projects" edges={useApp((s) => s.nativeChrome) ? ['left', 'right'] : ['top', 'left', 'right']}>
      {useApp((s) => s.nativeChrome) ? null : <LargeHeader compact={compact.compact} title={P.title} />}
      <ScrollView ref={viewport} style={{ flex: 1 }} testID="projects-list" contentContainerStyle={st.list} contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" onScroll={compact.onScroll} scrollEventThrottle={compact.scrollEventThrottle}
        refreshControl={conn ? <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={c['ink-2']} testID="projects-refresh" /> : undefined}>
        {/* In the list, under the title: a bar above the list would stand behind the system's large title. */}
        {pinned.length + rest.length > FILTER_ABOVE || q ? <View style={st.filter}><SearchField value={q} onChange={setQ} placeholder={P.filterPlaceholder} testID="projects-filter" /></View> : null}
        {!loaded ? (state === 'offline' ? <EmptyState variant="compact" title={PHONE_NATIVE.inbox.offlineTitle} testID="projects-offline" /> : state === 'unpaired' ? null : <Skeleton testID="projects-loading" rows={4} />) : pin.length + all.length === 0 && (q.trim() || quick.length === 0) ? <EmptyState icon="folder" title={q.trim() ? P.noMatch : P.empty} testID="projects-empty" /> : (
          <>
            {pin.length > 0 ? <Section first title={P.pinned}>{list(pin)}</Section> : null}
            {all.length > 0 ? <Section first={pin.length === 0} {...(pin.length > 0 ? { title: P.all } : {})}>{list(all)}</Section> : null}
            {!q.trim() && quick.length > 0 ? (
              <Section first={pin.length + all.length === 0}>
                {quick.map(({ p, chats }, i) => (
                  <Row key={p.id} testID={`quick-chats-${p.id}`} first={i === 0} title={GLOSSARY.chats} detail={PHONE_WEB.copy.projectFacts.chats(chats.length)} age={ago(chats[0]!.lastEventAt)} onPress={() => go({ name: 'project', id: p.id })} />
                ))}
              </Section>
            ) : null}
          </>
        )}
      </ScrollView>
      <TabBar on="projects" />
    </Screen>
  );
}

const st = StyleSheet.create({
  filter: { paddingHorizontal: SPACE.lg, paddingBottom: SPACE.sm },
  list: { flexGrow: 1, paddingBottom: SPACE.xl },
  grow: { flex: 1 },
  titleRow: { flexDirection: 'row', alignItems: 'baseline', gap: SPACE.sm },
});
