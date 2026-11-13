import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshControl, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { chatsOf, projectRows, type Connection } from '@idx/phone-core';
import { GLOSSARY } from '@idx/protocol/config';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import type { ChatResult } from '@idx/protocol/schemas';
import { loadCards } from '../net';
import { back, go, useApp } from '../store';
import { Bar, Group, Screen, SectionTitle, ago, statusWord } from '../ui';
import { Button, EmptyState, InfoRow, Row, T } from '../kit';
import { TYPE, SPACE, useTheme } from '../theme';
import { statusLine } from './Projects';

const P = PHONE_V2.copy.projects;

/**
 * IDX-746 P5 (lab screen 3, detail): one project. Its chats, its branch (the Mac's project card: branch, changed files, unpushed commits)
 * and its recent results. The host reports no worktrees to a phone yet, so the section says so instead of guessing.
 */
export function ProjectDetail({ id, conn }: { id: string; conn?: Connection | undefined }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const projects = useApp((x) => x.projects);
  const sessions = useApp((x) => x.sessions);
  const attention = useApp((x) => x.attention);
  const card = useApp((x) => x.cards[id]);
  const project = projects.find((p) => p.id === id);
  const row = useMemo(() => { const r = projectRows({ projects, sessions, attention }); return [...r.pinned, ...r.rest].find((x) => x.project.id === id); }, [projects, sessions, attention, id]);
  const chats = useMemo(() => chatsOf({ sessions }, id), [sessions, id]);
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
        <Bar title="" onBack={back} />
        <EmptyState title={P.empty} testID="project-missing" />
      </Screen>
    );
  }
  return (
    <Screen testID="screen-project" edges={['top', 'left', 'right']}>
      <Bar title={project.name} subtitle={row ? statusLine(row, null) : undefined} onBack={back} />
      <ScrollView testID="project-detail" contentContainerStyle={{ paddingTop: SPACE.md, paddingBottom: PHONE_V2.tabBarPt + insets.bottom }}
        refreshControl={conn ? <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={c['muted-foreground']} /> : undefined}>
        <Button size="big" variant="primary" label={P.newChat} onPress={() => go({ name: 'new-chat', projectId: id })} testID="project-new-chat" style={{ marginHorizontal: SPACE.lg }} />
        <SectionTitle title={P.chats} count={chats.length} />
        {chats.length === 0 ? <T style={[TYPE.subhead, { color: c['muted-foreground'], marginHorizontal: SPACE.lg + SPACE.lg }]} testID="project-no-chats">{P.noChats}</T> : (
          <Group>
            {chats.slice(0, 20).map((x, i) => (
              <Row key={x.id} testID={`chat-${x.id}`} first={i === 0} kind={x.kind} age={ago(x.lastEventAt)} title={x.title || GLOSSARY.newChat} detail={statusWord(x.status) ?? undefined}
                detailTone={x.status === 'needs_you' ? 'needs' : x.status === 'error' ? 'error' : x.status === 'working' ? 'running' : undefined} onPress={() => go({ name: 'chat', id: x.id })} />
            ))}
          </Group>
        )}
        <SectionTitle title={P.branch} />
        <Group testID="project-branch">
          <InfoRow testID="project-branch-row" first title={card?.branch ?? P.branchNone} detail={card?.branch ? P.unsaved(card.dirty, card.unpushed) : undefined} />
        </Group>
        <SectionTitle title={P.results} />
        {results.length === 0 ? <T style={[TYPE.subhead, { color: c['muted-foreground'], marginHorizontal: SPACE.lg + SPACE.lg }]} testID="project-no-results">{P.noResults}</T> : (
          <Group>
            {results.map((x, i) => (
              <Row key={x.sessionId} testID={`result-${x.sessionId}`} first={i === 0} age={ago(x.finishedAt)} title={sessions[x.sessionId]?.title || GLOSSARY.newChat}
                detailLines={4} detail={x.spokenSummary ?? undefined} detailTone={x.outcome === 'failed' ? 'error' : undefined} onPress={() => go({ name: 'result', id: x.sessionId })} />
            ))}
          </Group>
        )}
      </ScrollView>
    </Screen>
  );
}
