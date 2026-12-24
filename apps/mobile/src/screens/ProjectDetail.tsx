import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshControl, ScrollView } from 'react-native';
import { chatsOf, needsYou, projectRows, splitSnoozed, unreadIds, type Connection } from '@idx/phone-core';
import { GLOSSARY, PHONE_REMOTE, SIDEBAR_NAV } from '@idx/protocol/config';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import type { ChatResult, Session } from '@idx/protocol/schemas';
import { loadCards } from '../net';
import { back, go, useApp } from '../store';
import { ConnectionLine, Screen, ago, statusWord } from '../ui';
import { EmptyState, Icon, InfoRow, NavBar, Row, Section, Skeleton, T } from '../kit';
import { macLineOf } from '../macOnly';
import { PutAwayFold } from './PutAway';
import { SPACE, TYPE, useTheme } from '../theme';
import { statusLine } from './Projects';
import { useProbe } from '../probe';

const P = PHONE_V2.copy.projects;
const A = PHONE_REMOTE.app;
/** How many chats one project page lists (newest first, across the three groups). */
const CHATS_MAX = 20;

/**
 * One project: first a row that starts a chat in it, then its chats as plain rows grouped Needs you / Working / Recent, its branch
 * (the Mac's project card: branch, changed files, unpushed commits) and its recent results.
 */
export function ProjectDetail({ id, conn }: { id: string; conn?: Connection | undefined }) {
  const viewport = useProbe('viewport', 'project-list', 'project');
  const { c } = useTheme();
  const projects = useApp((x) => x.projects);
  const sessions = useApp((x) => x.sessions);
  const attention = useApp((x) => x.attention);
  const card = useApp((x) => x.cards[id]);
  const project = projects.find((p) => p.id === id);
  const row = useMemo(() => { const r = projectRows({ projects, sessions, attention }); return [...r.pinned, ...r.rest].find((x) => x.project.id === id); }, [projects, sessions, attention, id]);
  const snoozes = useApp((x) => x.snoozes);
  const profiles = useApp((x) => x.profiles);
  const loaded = useApp((x) => x.homeLoaded);
  const state = useApp((x) => x.conn);
  const native = useApp((x) => x.nativeChrome);
  const online = state === 'online';
  const edges = native ? (['left', 'right'] as const) : (['top', 'left', 'right'] as const);
  // IDX-1592: put-away chats leave the list and wait in one fold (a chat that needs you never does), as on the web phone.
  const split = useMemo(() => splitSnoozed(chatsOf({ sessions }, id), { snoozes, attention }), [sessions, id, snoozes, attention]);
  const chats = useMemo(() => split.listed.slice(0, CHATS_MAX), [split]);
  const unread = useMemo(() => unreadIds({ attention, sessions }), [attention, sessions]);
  // IDX-1529: "Needs you" is the one definition (attention items, ticket 410), the same as the Inbox and the Projects list; a bare
  // `needs_you` status with nothing waiting no longer counts.
  const waiting = useMemo(() => new Set(needsYou({ attention, sessions, projects }).map((r) => r.session.id)), [attention, sessions, projects]);
  const groups = useMemo(() => [
    { id: 'needs', title: PHONE_WORDS.groups.needs, rows: chats.filter((x) => waiting.has(x.id)) },
    { id: 'working', title: PHONE_WORDS.groups.working, rows: chats.filter((x) => !waiting.has(x.id) && x.status === 'working') },
    { id: 'recent', title: PHONE_REMOTE.native.copy.recent, rows: chats.filter((x) => !waiting.has(x.id) && x.status !== 'working') },
  ].filter((g) => g.rows.length > 0), [chats, waiting]);
  // Null until the Mac has answered: a list not read yet is never shown as empty.
  const [results, setResults] = useState<ChatResult[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback(() => {
    if (!conn) return Promise.resolve();
    void loadCards(conn);
    return conn.call('session.results', {}).then((r) => setResults(r.filter((x) => x.projectId === id).slice(0, PHONE_V2.projectResultsMax)),
      // Failed with the Mac there: stop loading. Failed because it went away: keep loading, it is read again when it is back.
      () => { if (useApp.getState().conn === 'online') setResults((cur) => cur ?? []); });
  }, [conn, id]);
  // Read when the Mac is there, and again each time it comes back.
  useEffect(() => { if (online) void load(); }, [load, online]);
  const refresh = async () => { setRefreshing(true); await load(); setRefreshing(false); };

  if (!project) {
    return (
      <Screen testID="screen-project" edges={[...edges]}>
        {native ? null : <NavBar title="" onBack={back} backLabel={A.back} />}
        <EmptyState title={P.empty} testID="project-missing" />
      </Screen>
    );
  }
  // The second line: the state word when there is one, a new reply in words, else the chat's first message (the web phone's preview line).
  const chatRow = (x: Session, i: number) => {
    const fresh = unread.has(x.id) && x.status !== 'needs_you' && x.status !== 'error' && x.status !== 'working';
    return (
      <Row key={x.id} testID={`chat-${x.id}`} first={i === 0} kind={x.kind} age={ago(x.lastEventAt)} title={x.title || GLOSSARY.newChat} strong={fresh}
        detail={fresh ? A.newReply : statusWord(x.status) ?? x.preview ?? undefined} macLine={macLineOf(x, profiles)}
        detailTone={x.status === 'needs_you' ? 'needs' : x.status === 'error' ? 'error' : x.status === 'working' ? 'running' : fresh ? 'new' : undefined} onPress={() => go({ name: 'chat', id: x.id })} />
    );
  };
  return (
    <Screen testID="screen-project" edges={[...edges]}>
      {native ? null : <NavBar title={project.quick ? GLOSSARY.chats : project.name} subtitle={row ? statusLine(row, null) : undefined} onBack={back} backLabel={A.back} />}
      <ConnectionLine />
      <ScrollView ref={viewport} testID="project-detail" contentContainerStyle={{ paddingBottom: SPACE.xxl }} contentInsetAdjustmentBehavior="automatic"
        refreshControl={conn ? <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={c['ink-2']} /> : undefined}>
        <Section first grouped>
          <Row variant="nav" first title={SIDEBAR_NAV.copy.newChatNamed(project.name)} onPress={() => go({ name: 'new-chat', projectId: id })} testID="project-new-chat"
            accessory={<Icon name="compose" color={c.link} size={SPACE.lg + SPACE.xs} />} />
        </Section>
        {!loaded && state !== 'offline' ? <Skeleton testID="project-loading" rows={4} /> : chats.length === 0 && split.snoozed.length === 0 ? <T style={[TYPE.secondary, { color: c['ink-2'], marginHorizontal: SPACE.lg, marginTop: SPACE.xl }]} testID="project-no-chats">{P.noChats}</T> : null}
        <PutAwayFold items={split.snoozed.map((z) => ({ session: z.chat, project, snooze: z.snooze }))} conn={conn} online={state === 'online'} profiles={profiles} projectName={(p) => (p && !p.quick ? p.name : GLOSSARY.noProject)} />
        {groups.map((g) => <Section key={g.id} title={g.title} count={g.rows.length} testID={`project-group-${g.id}`}>{g.rows.map(chatRow)}</Section>)}
        {card || results !== null ? (
          <Section grouped title={P.branch} testID="project-branch">
            <InfoRow testID="project-branch-row" first title={card?.branch ?? P.branchNone} detail={card?.branch ? P.unsaved(card.dirty, card.unpushed) : undefined} />
          </Section>
        ) : null}
        {results === null && state !== 'offline' ? <Skeleton testID="project-results-loading" rows={2} /> : null}
        {results === null ? null : <Section title={P.results}>
          {results.length === 0 ? <T style={[TYPE.secondary, { color: c['ink-2'], marginHorizontal: SPACE.lg }]} testID="project-no-results">{P.noResults}</T> : results.map((x, i) => (
            <Row key={x.sessionId} testID={`result-${x.sessionId}`} first={i === 0} age={ago(x.finishedAt)} title={sessions[x.sessionId]?.title || GLOSSARY.newChat}
              detailLines={4} detail={x.spokenSummary ?? undefined} detailTone={x.outcome === 'failed' ? 'error' : undefined} onPress={() => go({ name: 'result', id: x.sessionId })} />
          ))}
        </Section>}
      </ScrollView>
    </Screen>
  );
}
