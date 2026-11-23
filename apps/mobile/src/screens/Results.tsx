import { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { latestResult, unreadIds, type Connection, type ResultCard } from '@idx/phone-core';
import { GLOSSARY, PHONE_REMOTE } from '@idx/protocol/config';
import { back, go, useApp } from '../store';
import { SPACE } from '../theme';
import { ConnectionLine, Screen, ago } from '../ui';
import { EmptyState, NavBar, Row, Section, Skeleton } from '../kit';
import { useProbe } from '../probe';

const A = PHONE_REMOTE.app;
const N = PHONE_REMOTE.native.copy;
/** How many recently finished chats the Results screen reads (one small page of messages each). */
export const RESULTS_MAX = 12;
const RESULT_PAGE = 20;

/** Results: the latest finished answer of each recent chat, as its one- or two-sentence summary and the files it changed. */
export function ResultsScreen({ conn }: { conn: Connection }) {
  const viewport = useProbe('viewport', 'results-list', 'results');
  const projects = useApp((x) => x.projects);
  const sessions = useApp((x) => x.sessions);
  const attention = useApp((x) => x.attention);
  const online = useApp((x) => x.conn === 'online');
  const unread = useMemo(() => unreadIds({ attention, sessions }), [attention, sessions]);
  const finished = useMemo(() => Object.values(sessions)
    .filter((x) => !x.archived && x.kind !== 'shell' && x.status !== 'working')
    .sort((a, b) => b.lastEventAt - a.lastEventAt).slice(0, RESULTS_MAX), [sessions]);
  const [cards, setCards] = useState<Record<string, ResultCard | null>>({});
  // IDX-1354: until the Mac has answered, the list is loading, not empty (it said "No finished answers yet" and then jumped to rows).
  const [loaded, setLoaded] = useState(false);
  const ids = finished.map((x) => x.id).join(',');

  useEffect(() => {
    if (!online) return;
    let live = true;
    void Promise.all(finished.map(async (x) => {
      const r = await conn.call('session.messages', { id: x.id, limit: RESULT_PAGE }).catch(() => null);
      return [x.id, r ? latestResult(x.id, r.messages) : null] as const;
    })).then((rows) => { if (live) { setCards(Object.fromEntries(rows)); setLoaded(true); } });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload when the list of chats changes, not on every event
  }, [conn, online, ids]);

  const shown = finished.filter((x) => cards[x.id]);
  const projectOf = (pid: string) => projects.find((p) => p.id === pid);
  return (
    <Screen testID="screen-results">
      <NavBar title={N.results} onBack={back} backLabel={A.back} />
      <ConnectionLine />
      <ScrollView ref={viewport} testID="results-list" contentContainerStyle={st.list}>
        {shown.length === 0 && !loaded && online && finished.length > 0 ? <Skeleton testID="results-loading" rows={4} />
          : shown.length === 0 ? <EmptyState title={N.noResults} hint={N.resultsEmpty} testID="results-empty" /> : (
          <Section first>
            {shown.map((x, i) => {
              const card = cards[x.id]!;
              const files = card.files.length > 0 ? `${A.changedFiles(card.files.length)}: ${card.files.slice(0, 3).map((f) => f.path.split('/').pop()).join(', ')}` : null;
              const p = projectOf(x.projectId);
              const isNew = unread.has(x.id);
              return (
                <Row key={x.id} testID={`result-${x.id}`} first={i === 0} kind={x.kind} eyebrow={p && !p.quick ? p.name : GLOSSARY.noProject} age={ago(card.at)}
                  title={x.title || GLOSSARY.newChat} strong={isNew} detailLines={4}
                  flag={isNew ? A.newReply : undefined} detail={[card.summary ?? N.summaryMissing, files].filter(Boolean).join('\n')} onPress={() => go({ name: 'result', id: x.id })} />
              );
            })}
          </Section>
        )}
      </ScrollView>
    </Screen>
  );
}

const st = StyleSheet.create({ list: { flexGrow: 1, paddingTop: SPACE.sm, paddingBottom: SPACE.xl } });
