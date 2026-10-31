import { useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { inboxOf } from '@idx/phone-core';
import { GLOSSARY, PHONE_REMOTE, PRODUCT_NAME, SNOOZE } from '@idx/protocol/config';
import { forgetHost } from '../hosts';
import { go, resetData, useApp } from '../store';
import { TYPE, useTheme } from '../theme';
import { Bar, Btn, Row, Screen, SectionTitle, Tag, ago, s, statusWord } from '../ui';

const A = PHONE_REMOTE.app;
const N = PHONE_REMOTE.native.copy;

const when = (wakeAt: number | null): string => (wakeAt === null ? SNOOZE.copy.untilReply
  : SNOOZE.copy.until(new Date(wakeAt).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })));

/**
 * IDX-674 Inbox (IDX-737's five concepts): Needs you first and the only loud thing; then every other chat, quiet, newest first,
 * with New reply marked in place; chats put away fold into one line at the end.
 */
export function InboxScreen() {
  const { c } = useTheme();
  const sessions = useApp((x) => x.sessions);
  const attention = useApp((x) => x.attention);
  const projects = useApp((x) => x.projects);
  const snoozes = useApp((x) => x.snoozes);
  const inbox = useMemo(() => inboxOf({ sessions, attention, projects, snoozes }), [sessions, attention, projects, snoozes]);
  const [showAway, setShowAway] = useState(false);
  const unpaired = useApp((x) => x.conn === 'unpaired');
  const origin = useApp((x) => x.hosts?.[0]?.origin ?? null);
  // Removed on the Mac: forget the token here too, and go back to pairing.
  const pairAgain = async () => {
    if (!origin) return;
    const hosts = await forgetHost(origin);
    resetData();
    useApp.setState({ hosts, conn: 'connecting' });
  };

  return (
    <Screen testID="screen-inbox">
      <Bar title={PRODUCT_NAME} action={<Btn kind="quiet" label={N.results} onPress={() => go({ name: 'results' })} testID="open-results" />} />
      {unpaired ? <View style={s.pad}><Btn kind="primary" label={A.pairAgain} onPress={() => void pairAgain()} testID="pair-again" /></View> : null}
      <ScrollView contentContainerStyle={{ paddingBottom: TYPE.large.lineHeight * 3 }} testID="inbox-list">
        <SectionTitle title={A.needsYou} count={inbox.needsYou.length} />
        {inbox.needsYou.length === 0
          ? <Text style={[TYPE.body, s.empty, { color: c['muted-foreground'] }]} testID="needs-you-empty">{A.nothingNeedsYou}</Text>
          : inbox.needsYou.map((r) => (
            <Row key={r.session.id} testID={`needs-${r.session.id}`} loud={r.item.kind === 'error' ? 'error' : 'needs'}
              title={r.session.title || GLOSSARY.newChat} sub={r.item.summary ?? r.project?.name}
              right={<Tag text={r.item.kind === 'error' ? A.failed : A.waiting} tone={r.item.kind === 'error' ? 'error' : 'needs'} />}
              onPress={() => go({ name: 'chat', id: r.session.id })} />
          ))}

        <SectionTitle title={N.recent} />
        {inbox.recent.length === 0 ? <Text style={[TYPE.body, s.empty, { color: c['muted-foreground'] }]}>{A.noChats}</Text> : inbox.recent.map((r) => {
          const word = statusWord(r.session.status);
          return (
            <Row key={r.session.id} testID={`chat-${r.session.id}`} title={r.session.title || GLOSSARY.newChat}
              sub={[r.project && !r.project.quick ? r.project.name : null, ago(r.session.lastEventAt)].filter(Boolean).join(' · ')}
              right={r.unread ? <Tag text={A.newReply} tone="new" /> : word ? <Tag text={word} /> : null}
              onPress={() => go({ name: 'chat', id: r.session.id })} />
          );
        })}

        {inbox.putAway.length > 0 ? (
          <View>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: showAway }} onPress={() => setShowAway((v) => !v)} testID="put-away-fold" style={s.empty}>
              <Text style={[TYPE.small, { color: c['muted-foreground'] }]}>{showAway ? '▾ ' : '▸ '}{N.putAway(inbox.putAway.length)}</Text>
            </Pressable>
            {showAway ? inbox.putAway.map((r) => (
              <Row key={r.session.id} testID={`away-${r.session.id}`} title={r.session.title || GLOSSARY.newChat} sub={when(r.snooze.wakeAt)}
                onPress={() => go({ name: 'chat', id: r.session.id })} />
            )) : null}
          </View>
        ) : null}
      </ScrollView>
      <View style={[s.pad, { borderTopColor: c.border }]}>
        <Btn kind="primary" label={N.newChat} onPress={() => go({ name: 'new-chat' })} testID="open-new-chat" />
      </View>
    </Screen>
  );
}
