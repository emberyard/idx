import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { leadOf, needsYou, projectRows, searchLocal, unreadIds, workingChats, type Connection, type ProjectRow } from '@idx/phone-core';
import { ATTENTION_STATE, GLOSSARY } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import type { Session } from '@idx/protocol/schemas';
import { useNeedsFacts } from '../attention';
import { unpairMac } from '../cache';
import { warmChat } from '../chatLoad';
import { EmptyState, MacCard, MetaPath, Row, Section, Skeleton, T } from '../kit';
import { loadCards, loadHome } from '../net';
import { openNewChat } from '../newChatOpen';
import { NewChatDock, useDockRoom } from '../NewChatDock';
import { useProbe } from '../probe';
import { useReview } from '../review';
import { go, useApp } from '../store';
import { TabBar } from '../TabBar';
import { SPACE, TYPE, useTheme } from '../theme';
import { Screen, ago } from '../ui';
import { MessageHits } from './MessageHits';
import { MacLine } from './Work';

const P = PHONE_V2.copy.projects;
const V = PHONE_V2.copy.chats;
const I = PHONE_NATIVE.inbox;

const activityOf = (x: Session): number => x.lastActivityAt ?? x.lastEventAt;

/**
 * The order held while he looks: an agent at work never moves a row under him. It is taken again when the page comes to the front and when
 * the lists are read from the Mac. A row that is gone leaves; nothing is added until then.
 */
function useStill(ids: readonly string[], at: string): readonly string[] {
  const held = useRef<{ at: string; ids: readonly string[] } | null>(null);
  if (!held.current || held.current.at !== at || held.current.ids.length === 0) held.current = { at, ids };
  return held.current.ids;
}

/** A chat's one mark: it waits for him, it works, or it answered and he has not looked. */
function useMarks(): (x: Session) => { detail?: string; detailTone?: 'needs' | 'new' } {
  const sessions = useApp((x) => x.sessions);
  const attention = useApp((x) => x.attention);
  const projects = useApp((x) => x.projects);
  const snoozes = useApp((x) => x.snoozes);
  const links = useReview((x) => x.links);
  const facts = useNeedsFacts();
  return useMemo(() => {
    const state = { sessions, attention, projects, snoozes };
    const needs = new Set(needsYou(state, facts).map((r) => r.session.id));
    const working = new Set(workingChats(state, links).map((r) => r.session.id));
    const unread = unreadIds(state);
    return (x) => (needs.has(x.id) ? { detail: ATTENTION_STATE.states.needs_you.word, detailTone: 'needs' }
      : working.has(x.id) || x.status === 'working' ? { detail: ATTENTION_STATE.states.running.word }
        : unread.has(x.id) ? { detail: ATTENTION_STATE.states.new_reply.word, detailTone: 'new' } : {});
  }, [sessions, attention, projects, snoozes, links, facts]);
}

/**
 * Ticket 1942: the first tab, for browsing only, as the Mac's left side: the chats used last, then the projects. No queue and no counts;
 * search is always in view (the system field in the header) and looks at chat names, project names and message text.
 */
export function ChatsScreen({ conn }: { conn?: Connection | undefined }) {
  const viewport = useProbe('viewport', 'chats-list', 'chats');
  const { c } = useTheme();
  const projects = useApp((x) => x.projects);
  const sessions = useApp((x) => x.sessions);
  const attention = useApp((x) => x.attention);
  const snoozes = useApp((x) => x.snoozes);
  const cards = useApp((x) => x.cards);
  const loaded = useApp((x) => x.homeLoaded);
  const homeAt = useApp((x) => x.homeAt);
  const state = useApp((x) => x.conn);
  const front = useApp((x) => x.route.name === 'chats');
  const query = useApp((x) => x.chatsQuery).trim();
  const origin = useApp((x) => x.hosts?.[0]?.origin ?? null);
  const links = useReview((x) => x.links);
  const mark = useMarks();
  const online = state === 'online';
  const inset = useContext(SafeAreaInsetsContext)?.bottom ?? 0;
  const [refreshing, setRefreshing] = useState(false);
  const refresh = useCallback(async () => {
    if (!conn) return;
    setRefreshing(true);
    await conn.resume().catch(() => undefined);
    await Promise.all([loadHome(conn).catch(() => undefined), loadCards(conn)]);
    setRefreshing(false);
  }, [conn]);
  // The branches: read when the Mac is there, and again each time it comes back.
  useEffect(() => { if (conn && online) void loadCards(conn); }, [conn, online]);
  // The system field is gone with the page, so its words are too.
  useEffect(() => () => useApp.setState({ chatsQuery: '' }), []);

  // Pinned first, then the latest. A helper, an archived chat and one put off for later (unless it now waits for him) are not for browsing.
  const latest = useMemo(() => {
    const off = new Set(projects.filter((p) => p.archived).map((p) => p.id));
    const away = new Set(snoozes.map((z) => z.sessionId));
    return Object.values(sessions)
      .filter((x) => !x.archived && x.kind !== 'shell' && !off.has(x.projectId) && (!away.has(x.id) || x.status === 'needs_you' || x.status === 'error') && !leadOf(x, sessions, links))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || activityOf(b) - activityOf(a) || a.id.localeCompare(b.id))
      .slice(0, PHONE_V2.recentMax).map((x) => x.id);
  }, [projects, sessions, snoozes, links]);
  const recent = useStill(latest, `${front}:${homeAt}`).flatMap((id) => { const x = sessions[id]; return x && !x.archived ? [x] : []; });

  // Pinned by the Mac's pin order, then the ones he opened last: his own acts, so work going on never reorders them.
  const rows = useMemo(() => {
    const all = projectRows({ projects, sessions, attention });
    return [...all.pinned, ...[...all.rest].sort((a, b) => b.project.lastOpenedAt - a.project.lastOpenedAt || a.project.name.localeCompare(b.project.name))];
  }, [projects, sessions, attention]);
  // Every chat with no project is under one row. Its page is that of any such folder (`workOf` shows them together).
  const loose = useMemo(() => {
    const ids = new Set(projects.filter((p) => p.quick && !p.archived).map((p) => p.id));
    const newest = Object.values(sessions).filter((x) => ids.has(x.projectId) && !x.archived && x.kind !== 'shell').sort((a, b) => activityOf(b) - activityOf(a))[0];
    return newest ? { id: newest.projectId, at: activityOf(newest) } : null;
  }, [projects, sessions]);
  const found = useMemo(() => searchLocal(query, { projects, sessions, attention }, {}, Date.now()), [query, projects, sessions, attention]);

  const chat = (x: Session, i: number) => {
    const project = projects.find((p) => p.id === x.projectId);
    const m = mark(x);
    return (
      <Row key={x.id} testID={`chat-${x.id}`} first={i === 0} kind={x.kind} title={x.title || GLOSSARY.newChat} eyebrow={project && !project.quick ? project.name : undefined} age={ago(activityOf(x))}
        detailFirst {...m} pinned={!m.detail && x.pinned} onPress={() => go({ name: 'chat', id: x.id })} onPressIn={() => warmChat(x.id)} />
    );
  };
  const project = (r: ProjectRow, i: number) => {
    const branch = cards[r.project.id]?.branch;
    return (
      <Row key={r.project.id} testID={`project-${r.project.id}`} first={i === 0} onPress={() => go({ name: 'project', id: r.project.id })}
        accessibilityLabel={[r.project.name, branch, ago(r.lastAt)].filter(Boolean).join(', ')}>
        <View style={st.titleRow}>
          <T style={[TYPE.rowTitle, st.grow, { color: c['foreground-strong'] }]} numberOfLines={1} cutOk>{r.project.name}</T>
          <T style={[TYPE.meta, TYPE.num, { color: c['ink-3'] }]}>{ago(r.lastAt)}</T>
        </View>
        {branch ? <MetaPath color={c['ink-2']} path={branch} lead={null} /> : null}
      </Row>
    );
  };

  const firstRun = loaded && online && rows.length === 0 && recent.length === 0 && !loose && !query;
  const showBar = !firstRun && state !== 'unpaired' && !query;
  const dock = useDockRoom(showBar, 0);
  return (
    <Screen testID="screen-chats" edges={['left', 'right']}>
      <View style={st.grow}>
        <ScrollView ref={viewport} style={st.grow} testID="chats-list" contentContainerStyle={[st.list, { paddingBottom: query ? SPACE.lg + inset : dock.listEnd }]} contentInsetAdjustmentBehavior="automatic"
          automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
          refreshControl={conn ? <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={c['ink-2']} testID="chats-refresh" /> : undefined}>
          <MacLine />
          {online || state === 'connecting' ? null : <MacCard onRetry={() => void refresh()} onPairAgain={() => { if (origin) void unpairMac(origin); }} onOpen={() => go({ name: 'settings' })} />}
          {!loaded ? (state === 'offline' ? <EmptyState variant="compact" title={I.offlineTitle} testID="chats-offline" /> : state === 'unpaired' ? null : <Skeleton testID="chats-loading" rows={4} />)
            : query ? (
              <>
                {found.projects.length > 0 ? <Section first title={V.projects}>{found.projects.map(project)}</Section> : null}
                {found.chats.length > 0 ? <Section first={found.projects.length === 0} title={GLOSSARY.chats}>{found.chats.map(chat)}</Section> : null}
                <MessageHits conn={conn} query={query} skip={found.chats.map((x) => x.id)} />
              </>
            ) : firstRun ? <EmptyState icon="compose" title={I.welcomeTitle} hint={I.welcomeHint} actionLabel={I.compose} onAction={() => openNewChat()} testID="chats-welcome" />
              : (
                <>
                  {recent.length > 0 ? <Section first title={V.recent}>{recent.map(chat)}</Section> : null}
                  {rows.length > 0 || loose ? (
                    <Section first={recent.length === 0} title={V.projects}>
                      {loose ? <Row testID="quick-chats" first title={GLOSSARY.chats} age={ago(loose.at)} onPress={() => go({ name: 'project', id: loose.id })} /> : null}
                      {rows.map((r, i) => project(r, loose ? i + 1 : i))}
                    </Section>
                  ) : <EmptyState icon="folder" variant="compact" title={P.empty} testID="projects-empty" />}
                </>
              )}
        </ScrollView>
        {showBar ? <NewChatDock inset={0} onHeight={dock.onHeight} /> : null}
      </View>
      <TabBar on="chats" />
    </Screen>
  );
}

const st = StyleSheet.create({
  list: { flexGrow: 1 },
  grow: { flex: 1 },
  titleRow: { flexDirection: 'row', alignItems: 'baseline', gap: SPACE.sm },
});
