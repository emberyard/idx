import { useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { attentionLoad, has, inboxOf, usageGlanceMeter, type Connection } from '@idx/phone-core';
import { PHONE_COMPAT, featureSince } from '@idx/protocol/config-compat';
import { GLOSSARY, PHONE_REMOTE, SNOOZE } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { unpairMac } from '../cache';
import { loadHome } from '../net';
import { useNeedsFacts } from '../attention';
import { go, useApp } from '../store';
import { HAIRLINE, SPACE, TYPE, useTheme } from '../theme';
import { Group, LargeHeader, Screen, SectionTitle, UsageGlance, ago, s, statusWord, useCompactHeader } from '../ui';
import { Button, Chevron, EmptyState, Press, Row, Skeleton, T } from '../kit';

const A = PHONE_REMOTE.app;
const N = PHONE_REMOTE.native.copy;

const when = (wakeAt: number | null): string => (wakeAt === null ? SNOOZE.copy.untilReply
  : SNOOZE.copy.until(new Date(wakeAt).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })));

/**
 * IDX-674 Inbox (IDX-737's five concepts): Needs you first and the only loud thing; then every other chat, quiet, newest first,
 * with New reply marked in place; chats put away fold into one line at the end. IDX-743: iOS large title, inset grouped lists,
 * rows read CLI · project · age, then the chat, then what happened; pull to refresh; Loading, empty and offline states.
 */
export function InboxScreen({ conn }: { conn?: Connection }) {
  const { c } = useTheme();
  const compact = useCompactHeader();
  const sessions = useApp((x) => x.sessions);
  const attention = useApp((x) => x.attention);
  const projects = useApp((x) => x.projects);
  const snoozes = useApp((x) => x.snoozes);
  const loaded = useApp((x) => x.homeLoaded);
  const state = useApp((x) => x.conn);
  // IDX-747 P6: the Usage entry shows only when the Mac says Labs ▸ Phone usage is on.
  const usage = useApp((x) => x.usage);
  const usageOn = usage?.enabled === true;
  const glance = useMemo(() => usageGlanceMeter(usage), [usage]);
  const facts = useNeedsFacts();
  const load = useMemo(() => attentionLoad({ sessions, attention, projects, snoozes }, facts), [sessions, attention, projects, snoozes, facts]);
  const inbox = useMemo(() => inboxOf({ sessions, attention, projects, snoozes }, 50, facts), [sessions, attention, projects, snoozes, facts]);
  const [showAway, setShowAway] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const unpaired = state === 'unpaired';
  // IDX-746: an older Mac has no results; the entry stays, greyed, and says which IDX has it.
  const hasResults = has(useApp((x) => x.compat), 'results.v1');
  const origin = useApp((x) => x.hosts?.[0]?.origin ?? null);
  // Removed on the Mac: forget the token here too, and go back to pairing.
  const pairAgain = async () => {
    if (!origin) return;
    await unpairMac(origin);
  };
  // Pull to refresh: check the socket (a frozen one is replaced), then reload the lists.
  const refresh = async () => {
    if (!conn) return;
    setRefreshing(true);
    await conn.resume().catch(() => undefined);
    await loadHome(conn).catch(() => undefined);
    setRefreshing(false);
  };

  const loud = inbox.needsYou.filter((r) => r.why !== 'reply');
  const replies = inbox.needsYou.filter((r) => r.why === 'reply');
  const total = inbox.needsYou.length + inbox.recent.length + inbox.putAway.length;
  const projectName = (p: { name: string; quick?: boolean | undefined } | undefined) => (p && !p.quick ? p.name : GLOSSARY.noProject);
  let body;
  if (!loaded && total === 0) {
    body = state === 'offline'
      ? <EmptyState title={N.offlineTitle} hint={N.offlineHint} actionLabel={N.retry} onAction={() => void refresh()} testID="inbox-offline" />
      : <Skeleton testID="inbox-loading" />;
  } else if (total === 0) {
    body = <EmptyState title={N.emptyTitle} hint={N.emptyHint} actionLabel={N.newChat} onAction={() => go({ name: 'new-chat' })} testID="inbox-empty" />;
  } else {
    body = (
      <>
        <SectionTitle plain title={load.count > 0 ? PHONE_NATIVE.inbox.needYou(load.count) : A.needsYou} />
        {load.count === 0
          ? <T style={[TYPE.subhead, st.calm, { color: c['muted-foreground'] }]} testID="needs-you-empty">{A.nothingNeedsYou}</T>
          : (
            <Group tone="needs">
              {loud.map((r, i) => {
                const error = r.item.kind === 'error';
                return (
                  <Row key={r.session.id} testID={`needs-${r.session.id}`} first={i === 0} strong kind={r.session.kind}
                    eyebrow={projectName(r.project)} age={ago(r.item.since)} title={r.session.title || GLOSSARY.newChat}
                    detail={r.item.summary ?? (error ? PHONE_WORDS.state.failed : A.waiting)} detailTone={error ? 'error' : 'needs'}
                    onPress={() => go({ name: 'chat', id: r.session.id })} />
                );
              })}
            </Group>
          )}

        {replies.length + inbox.recent.length > 0 ? (
          <>
            <SectionTitle title={N.recent} />
            <Group>
              {replies.map((r, i) => (
                <Row key={r.session.id} testID={`chat-${r.session.id}`} first={i === 0} kind={r.session.kind} strong
                  eyebrow={projectName(r.project)} age={ago(r.session.lastEventAt)} title={r.session.title || GLOSSARY.newChat}
                  detail={A.newReply} detailTone="new"
                  onPress={() => go({ name: 'chat', id: r.session.id })} />
              ))}
              {inbox.recent.map((r, i) => {
                const word = statusWord(r.session.status);
                return (
                  <Row key={r.session.id} testID={`chat-${r.session.id}`} first={replies.length === 0 && i === 0} kind={r.session.kind} strong={r.unread}
                    eyebrow={projectName(r.project)} age={ago(r.session.lastEventAt)} title={r.session.title || GLOSSARY.newChat}
                    detail={r.unread ? A.newReply : word ?? undefined} detailTone={r.unread ? 'new' : r.session.status === 'error' ? 'error' : undefined}
                    onPress={() => go({ name: 'chat', id: r.session.id })} />
                );
              })}
            </Group>
          </>
        ) : null}

        {inbox.putAway.length > 0 ? (
          <View>
            <Press state={{ expanded: showAway }} onPress={() => setShowAway((v) => !v)} testID="put-away-fold" hitSlop={0} style={st.fold}>
              <View style={{ transform: [{ rotate: showAway ? '90deg' : '0deg' }] }}><Chevron color={c['muted-foreground']} dir="right" size={SPACE.md} /></View>
              <T style={[TYPE.subhead, { color: c['muted-foreground'] }]}>{N.putAway(inbox.putAway.length)}</T>
            </Press>
            {showAway ? (
              <Group>
                {inbox.putAway.map((r, i) => (
                  <Row key={r.session.id} testID={`away-${r.session.id}`} first={i === 0} kind={r.session.kind} eyebrow={projectName(r.project)}
                    title={r.session.title || GLOSSARY.newChat} detail={when(r.snooze.wakeAt)} onPress={() => go({ name: 'chat', id: r.session.id })} />
                ))}
              </Group>
            ) : null}
          </View>
        ) : null}
      </>
    );
  }

  return (
    <Screen testID="screen-inbox">
      <LargeHeader compact={compact.compact} title={N.inbox} action={(
        <View style={st.actions}>
          <Button variant="ghost" label={PHONE_REMOTE.v2.settings.open} onPress={() => go({ name: 'settings' })} testID="open-settings" />
          {usageOn ? <Button variant="ghost" label={N.usage} onPress={() => go({ name: 'usage' })} testID="open-usage" /> : null}
          <Button variant="ghost" label={N.results} onPress={() => go({ name: 'results' })} disabled={!hasResults} testID="open-results" />
        </View>
      )} />
      {glance ? <UsageGlance text={glance.text} percent={glance.percent} onPress={() => go({ name: 'usage' })} /> : null}
      {hasResults ? null : <T style={[TYPE.footnote, st.needs, { color: c['muted-foreground'] }]} testID="results-needs">{PHONE_COMPAT.copy.needsFeature(featureSince('results.v1'))}</T>}
      {unpaired ? <View style={s.pad}><Button size="big" variant="primary" label={A.pairAgain} onPress={() => void pairAgain()} testID="pair-again" /></View> : null}
      <ScrollView style={{ flex: 1 }} contentContainerStyle={st.list} testID="inbox-list" onScroll={compact.onScroll} scrollEventThrottle={compact.scrollEventThrottle}
        refreshControl={conn ? <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={c['muted-foreground']} /> : undefined}>
        {body}
      </ScrollView>
      <View style={[st.toolbar, { borderTopColor: c.separator, backgroundColor: c.background }]}>
        <Button size="big" variant="secondary" label={N.newChat} onPress={() => go({ name: 'new-chat' })} testID="open-new-chat" icon={<Plus color={c.accent} />} />
      </View>
    </Screen>
  );
}

/** A plus drawn with two bars (no icon font). */
function Plus({ color }: { color: string }) {
  const bar = HAIRLINE * 2;
  return (
    <View style={st.plus} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={[st.plusBar, { width: SPACE.md + SPACE.xs, height: bar, backgroundColor: color }]} />
      <View style={[st.plusBar, { width: bar, height: SPACE.md + SPACE.xs, backgroundColor: color }]} />
    </View>
  );
}

const st = StyleSheet.create({
  glance: { paddingHorizontal: SPACE.lg, paddingBottom: SPACE.sm },
  actions: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs },
  list: { flexGrow: 1, paddingBottom: SPACE.xl },
  calm: { marginHorizontal: SPACE.lg + SPACE.lg },
  needs: { marginHorizontal: SPACE.lg + SPACE.lg, marginBottom: SPACE.xs },
  fold: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: SPACE.xxl + SPACE.md, marginTop: SPACE.md, marginHorizontal: SPACE.lg + SPACE.lg },
  toolbar: { paddingHorizontal: SPACE.lg, paddingTop: SPACE.sm, paddingBottom: SPACE.xs, borderTopWidth: HAIRLINE },
  plus: { width: SPACE.md + SPACE.xs, height: SPACE.md + SPACE.xs, alignItems: 'center', justifyContent: 'center' },
  plusBar: { position: 'absolute', borderRadius: HAIRLINE },
});
