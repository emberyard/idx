import { useEffect, useMemo, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { latestResult, unreadIds, type Connection, type ResultCard } from '@idx/phone-core';
import { GLOSSARY, PHONE_REMOTE } from '@idx/protocol/config';
import { go, useApp } from '../store';
import { TYPE, useTheme } from '../theme';
import { Bar, Row, Screen, Tag, ago, s } from '../ui';

const A = PHONE_REMOTE.app;
const N = PHONE_REMOTE.native.copy;
/** How many recently finished chats the Results screen reads (one small page of messages each). */
export const RESULTS_MAX = 12;
const RESULT_PAGE = 20;

/** Results: the latest finished answer of each recent chat, as its one- or two-sentence summary and the files it changed. */
export function ResultsScreen({ conn }: { conn: Connection }) {
  const { c } = useTheme();
  const sessions = useApp((x) => x.sessions);
  const attention = useApp((x) => x.attention);
  const online = useApp((x) => x.conn === 'online');
  const unread = useMemo(() => unreadIds({ attention, sessions }), [attention, sessions]);
  const finished = useMemo(() => Object.values(sessions)
    .filter((x) => !x.archived && x.kind !== 'shell' && x.status !== 'working')
    .sort((a, b) => b.lastEventAt - a.lastEventAt).slice(0, RESULTS_MAX), [sessions]);
  const [cards, setCards] = useState<Record<string, ResultCard | null>>({});
  const ids = finished.map((x) => x.id).join(',');

  useEffect(() => {
    if (!online) return;
    let live = true;
    void Promise.all(finished.map(async (x) => {
      const r = await conn.call('session.messages', { id: x.id, limit: RESULT_PAGE }).catch(() => null);
      return [x.id, r ? latestResult(x.id, r.messages) : null] as const;
    })).then((rows) => { if (live) setCards(Object.fromEntries(rows)); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload when the list of chats changes, not on every event
  }, [conn, online, ids]);

  const shown = finished.filter((x) => cards[x.id]);
  return (
    <Screen testID="screen-results">
      <Bar title={N.results} onBack={() => go({ name: 'inbox' })} />
      <ScrollView testID="results-list" contentContainerStyle={s.listTop}>
        {shown.length === 0 ? <Text style={[TYPE.body, s.empty, { color: c['muted-foreground'] }]} testID="results-empty">{N.noResults}</Text> : shown.map((x) => {
          const card = cards[x.id]!;
          const files = card.files.length > 0 ? `${A.changedFiles(card.files.length)}: ${card.files.slice(0, 3).map((f) => f.path.split('/').pop()).join(', ')}` : null;
          return (
            <View key={x.id}>
              <Row testID={`result-${x.id}`} subLines={5} title={x.title || GLOSSARY.newChat} sub={[card.summary ?? N.summaryMissing, files, ago(card.at)].filter(Boolean).join('\n')}
                right={unread.has(x.id) ? <Tag text={A.newReply} tone="new" /> : null} onPress={() => go({ name: 'chat', id: x.id })} />
            </View>
          );
        })}
      </ScrollView>
    </Screen>
  );
}
