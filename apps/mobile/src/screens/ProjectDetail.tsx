import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshControl, ScrollView } from 'react-native';
import { chatsOf, needsYou, projectRows, type Connection } from '@idx/phone-core';
import { GLOSSARY, PHONE_REMOTE, SIDEBAR_NAV } from '@idx/protocol/config';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import type { ChatResult, Session } from '@idx/protocol/schemas';
import { loadCards } from '../net';
import { back, go, useApp } from '../store';
import { ConnectionLine, Screen, ago, statusWord } from '../ui';
import { EmptyState, Icon, InfoRow, NavBar, Row, Section, T } from '../kit';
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
  const chats = useMemo(() => chatsOf({ sessions }, id).slice(0, CHATS_MAX), [sessions, id]);
  // IDX-1529: "Needs you" is the one definition (attention items, ticket 410), the same as the Inbox and the Projects list; a bare
  // `needs_you` status with nothing waiting no longer counts.
  const waiting = useMemo(() => new Set(needsYou({ attention, sessions, projects }).map((r) => r.session.id)), [attention, sessions, projects]);
  const groups = useMemo(() => [
    { id: 'needs', title: PHONE_WORDS.groups.needs, rows: chats.filter((x) => waiting.has(x.id)) },
    { id: 'working', title: PHONE_WORDS.groups.working, rows: chats.filter((x) => !waiting.has(x.id) && x.status === 'working') },
    { id: 'recent', title: PHONE_REMOTE.native.copy.recent, rows: chats.filter((x) => !waiting.has(x.id) && x.status !== 'working') },
  ].filter((g) => g.rows.length > 0), [chats, waiting]);
  const [results, setResults] = useState<ChatResult[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback(() => {
    if (!conn) return Promise.resolve();
    void loadCards(conn);
    return conn.call('session.results', {}).then((r) => setResults(r.filter((x) => x.projectId === id).slice(0, PHONE_V2.projectResultsMax)), () => undefined);
  }, [conn, id]);
  useEffect(() => { void load(); }, [load]);
  const refresh = async () => { setRefreshing(true); await load(); setRefreshing(false); };

  if (!project) {
    return (
      <Screen testID="screen-project" edges={['top', 'left', 'right']}>
        <NavBar title="" onBack={back} backLabel={A.back} />
        <EmptyState title={P.empty} testID="project-missing" />
      </Screen>
    );
  }
  const chatRow = (x: Session, i: number) => (
    <Row key={x.id} testID={`chat-${x.id}`} first={i === 0} kind={x.kind} age={ago(x.lastEventAt)} title={x.title || GLOSSARY.newChat} detail={statusWord(x.status) ?? undefined}
      detailTone={x.status === 'needs_you' ? 'needs' : x.status === 'error' ? 'error' : x.status === 'working' ? 'running' : undefined} onPress={() => go({ name: 'chat', id: x.id })} />
  );
  return (
    <Screen testID="screen-project" edges={['top', 'left', 'right']}>
      <NavBar title={project.name} subtitle={row ? statusLine(row, null) : undefined} onBack={back} backLabel={A.back} />
      <ConnectionLine />
      <ScrollView ref={viewport} testID="project-detail" contentContainerStyle={{ paddingBottom: SPACE.xxl }}
        refreshControl={conn ? <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={c['ink-2']} /> : undefined}>
        <Section first grouped>
          <Row variant="nav" first title={SIDEBAR_NAV.copy.newChatNamed(project.name)} onPress={() => go({ name: 'new-chat', projectId: id })} testID="project-new-chat"
            accessory={<Icon name="compose" color={c.link} size={SPACE.lg + SPACE.xs} />} />
        </Section>
        {chats.length === 0 ? <T style={[TYPE.secondary, { color: c['ink-2'], marginHorizontal: SPACE.lg, marginTop: SPACE.xl }]} testID="project-no-chats">{P.noChats}</T> : null}
        {groups.map((g) => <Section key={g.id} title={g.title} count={g.rows.length} testID={`project-group-${g.id}`}>{g.rows.map(chatRow)}</Section>)}
        <Section grouped title={P.branch} testID="project-branch">
          <InfoRow testID="project-branch-row" first title={card?.branch ?? P.branchNone} detail={card?.branch ? P.unsaved(card.dirty, card.unpushed) : undefined} />
        </Section>
        <Section title={P.results}>
          {results.length === 0 ? <T style={[TYPE.secondary, { color: c['ink-2'], marginHorizontal: SPACE.lg }]} testID="project-no-results">{P.noResults}</T> : results.map((x, i) => (
            <Row key={x.sessionId} testID={`result-${x.sessionId}`} first={i === 0} age={ago(x.finishedAt)} title={sessions[x.sessionId]?.title || GLOSSARY.newChat}
              detailLines={4} detail={x.spokenSummary ?? undefined} detailTone={x.outcome === 'failed' ? 'error' : undefined} onPress={() => go({ name: 'result', id: x.sessionId })} />
          ))}
        </Section>
      </ScrollView>
    </Screen>
  );
}
