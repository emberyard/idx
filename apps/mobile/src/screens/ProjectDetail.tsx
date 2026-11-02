import { useEffect, useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { chatsOf, projectRows, type Connection } from '@idx/phone-core';
import { GLOSSARY } from '@idx/protocol/config';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import type { ChatResult } from '@idx/protocol/schemas';
import { loadCards } from '../net';
import { go, useApp } from '../store';
import { Bar, Btn, EmptyState, Group, Row, Screen, SectionTitle, T, ago, statusWord } from '../ui';
import { TYPE, SPACE, useTheme } from '../theme';
import { statusLine } from './Projects';

const P = PHONE_V2.copy.projects;

/**
 * IDX-746 P5 (lab screen 3, detail): one project. Its chats, its branch (the Mac's project card: branch, changed files, unpushed commits)
 * and its recent results. The host reports no worktrees to a phone yet, so the section says so instead of guessing.
 */
export function ProjectDetail({ id, conn }: { id: string; conn?: Connection | undefined }) {
  const { c } = useTheme();
  const projects = useApp((x) => x.projects);
  const sessions = useApp((x) => x.sessions);
  const attention = useApp((x) => x.attention);
  const card = useApp((x) => x.cards[id]);
  const project = projects.find((p) => p.id === id);
  const row = useMemo(() => { const r = projectRows({ projects, sessions, attention }); return [...r.pinned, ...r.rest].find((x) => x.project.id === id); }, [projects, sessions, attention, id]);
  const chats = useMemo(() => chatsOf({ sessions }, id), [sessions, id]);
  const [results, setResults] = useState<ChatResult[]>([]);
  useEffect(() => {
    if (!conn) return;
    let live = true;
    void loadCards(conn);
    void conn.call('session.results', {}).then((r) => { if (live) setResults(r.filter((x) => x.projectId === id).slice(0, PHONE_V2.projectResultsMax)); }).catch(() => undefined);
    return () => { live = false; };
  }, [conn, id]);

  if (!project) {
    return (
      <Screen testID="screen-project" edges={['top', 'left', 'right']}>
        <Bar title="" onBack={() => go({ name: 'inbox' })} backLabel={P.back} />
        <EmptyState title={P.empty} testID="project-missing" />
      </Screen>
    );
  }
  return (
    <Screen testID="screen-project" edges={['top', 'left', 'right']}>
      <Bar title={project.name} subtitle={row ? statusLine(row, null) : undefined} onBack={() => go({ name: 'inbox' })} backLabel={P.back} />
      <ScrollView testID="project-detail">
        <Btn big kind="tinted" label={P.newChat} onPress={() => go({ name: 'new-chat', projectId: id })} testID="project-new-chat" style={{ marginHorizontal: SPACE.lg }} />
        <SectionTitle title={P.chats} count={chats.length} />
        {chats.length === 0 ? <T style={[TYPE.subhead, { color: c['muted-foreground'], marginHorizontal: SPACE.lg + SPACE.lg }]} testID="project-no-chats">{P.noChats}</T> : (
          <Group>
            {chats.slice(0, 20).map((x, i) => (
              <Row key={x.id} testID={`chat-${x.id}`} first={i === 0} kind={x.kind} age={ago(x.lastEventAt)} title={x.title || GLOSSARY.newChat} detail={statusWord(x.status) ?? undefined}
                detailTone={x.status === 'needs_you' ? 'needs' : x.status === 'error' ? 'error' : undefined} onPress={() => go({ name: 'chat', id: x.id })} />
            ))}
          </Group>
        )}
        <SectionTitle title={P.branch} />
        <Group testID="project-branch">
          <Row testID="project-branch-row" first title={card?.branch ?? P.branchNone} detail={card?.branch ? P.unsaved(card.dirty, card.unpushed) : undefined} onPress={() => undefined} accessory={<View />} />
        </Group>
        <T style={[TYPE.footnote, { color: c['subtle-foreground'], marginHorizontal: SPACE.lg + SPACE.lg, marginTop: SPACE.sm }]} testID="project-worktrees-note">{P.worktrees}</T>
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
