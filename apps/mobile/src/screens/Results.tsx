import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet } from 'react-native';
import { cardsFromResults, unreadIds, type Connection, type ResultCard } from '@idx/phone-core';
import { GLOSSARY, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_INBOX } from '@idx/protocol/config-phone-inbox';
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
  const native = useApp((x) => x.nativeChrome);
  const unread = useMemo(() => unreadIds({ attention, sessions }), [attention, sessions]);
  const finished = useMemo(() => Object.values(sessions)
    .filter((x) => !x.archived && x.kind !== 'shell' && x.status !== 'working')
    .sort((a, b) => b.lastEventAt - a.lastEventAt).slice(0, RESULTS_MAX), [sessions]);
  const [cards, setCards] = useState<Record<string, ResultCard | null>>({});
  // IDX-1354: until the Mac has answered, the list is loading, not empty (it said "No finished answers yet" and then jumped to rows).
  const [loaded, setLoaded] = useState(false);
  // Ticket 1819: a failed read is an error with a way to retry, never "No finished answers yet".
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const ids = finished.map((x) => x.id).join(',');
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  /** One `session.results` call (not one `session.messages` per chat). `since: 0` = every live chat's latest answer, newest first. */
  const load = useCallback(async () => {
    try {
      const r = await conn.call('session.results', { since: 0, limit: PHONE_REMOTE.results.catchupMax });
      if (!live.current) return;
      setCards(cardsFromResults(r));
      setFailed(false);
    } catch {
      if (live.current) setFailed(true);
    } finally {
      if (live.current) setLoaded(true);
    }
  }, [conn]);
  useEffect(() => {
    if (!online) return;
    void load();
    // reload when the list of chats changes, not on every event
  }, [load, online, ids]);
  const refresh = async () => { setRefreshing(true); await load(); setRefreshing(false); };

  const shown = finished.filter((x) => cards[x.id]);
  const projectOf = (pid: string) => projects.find((p) => p.id === pid);
  return (
    <Screen testID="screen-results" edges={native ? ['left', 'right'] : ['top', 'left', 'right', 'bottom']}>
      {native ? null : <NavBar title={N.results} onBack={back} backLabel={A.back} />}
      <ScrollView ref={viewport} testID="results-list" contentContainerStyle={st.list} contentInsetAdjustmentBehavior="automatic"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}>
        <ConnectionLine />
        {shown.length === 0 && failed ? <EmptyState title={N.resultsFailed} hint={N.resultsFailedHint} actionLabel={PHONE_INBOX.result.retry} onAction={() => void load()} testID="results-error" />
          : shown.length === 0 && !loaded && online && finished.length > 0 ? <Skeleton testID="results-loading" rows={4} />
          : shown.length === 0 ? <EmptyState title={N.noResults} hint={N.resultsEmpty} testID="results-empty" /> : (
          <Section first>
            {shown.map((x, i) => {
              const card = cards[x.id]!;
              const files = card.files.length > 0 ? `${A.changedFiles(card.files.length)}: ${card.files.slice(0, 3).map((f) => f.path.split('/').pop()).join(', ')}` : null;
              const p = projectOf(x.projectId);
              const isNew = unread.has(x.id);
              return (
                <Row key={x.id} testID={`result-${x.id}`} first={i === 0} kind={x.kind} eyebrow={p && !p.quick ? p.name : GLOSSARY.noProject} age={ago(card.at)}
                  title={x.title || GLOSSARY.newChat} strong={isNew} detailLines={PHONE_INBOX.resultLines}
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
