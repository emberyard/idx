import { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet } from 'react-native';
import { activityOf, usageGlance } from '@idx/phone-core';
import { GLOSSARY } from '@idx/protocol/config';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { go, useApp } from '../store';
import { SPACE, TYPE, useTheme } from '../theme';
import { Btn, EmptyState, Group, LargeHeader, Row, Screen, SectionTitle, T, ago, useCompactHeader } from '../ui';

const V = PHONE_V2.copy;

/** IDX-746 (lab screen 4): Activity, a feed of what each chat did last, newest first. Rules only, from what the phone already holds. */
export function ActivityScreen() {
  const compact = useCompactHeader();
  const sessions = useApp((x) => x.sessions);
  const attention = useApp((x) => x.attention);
  const projects = useApp((x) => x.projects);
  const usage = useApp((x) => x.usage);
  const glance = useMemo(() => usageGlance(usage), [usage]);
  const { c } = useTheme();
  const events = useMemo(() => activityOf({ sessions, attention }), [sessions, attention]);
  const startOfDay = new Date().setHours(0, 0, 0, 0);
  const today = events.filter((e) => e.at >= startOfDay);
  const earlier = events.filter((e) => e.at < startOfDay);
  const list = (rows: typeof events) => (
    <Group>
      {rows.map((e, i) => {
        const p = projects.find((x) => x.id === e.projectId);
        return (
          <Row key={e.sessionId} testID={`activity-${e.sessionId}`} first={i === 0} kind={e.session?.kind} eyebrow={p && !p.quick ? p.name : GLOSSARY.noProject} age={ago(e.at)}
            title={e.session?.title || GLOSSARY.newChat} detail={V.event[e.kind]} detailTone={e.kind === 'needs' ? 'needs' : e.kind === 'failed' ? 'error' : undefined}
            onPress={() => go({ name: 'chat', id: e.sessionId })} />
        );
      })}
    </Group>
  );
  return (
    <Screen testID="screen-activity" edges={['top', 'left', 'right']}>
      <LargeHeader compact={compact.compact} title={V.activityTitle} action={<Btn kind="plain" label={V.results} onPress={() => go({ name: 'results' })} testID="activity-results" />} />
      <ScrollView testID="activity-list" onScroll={compact.onScroll} scrollEventThrottle={compact.scrollEventThrottle}>
        {glance ? (
          <Pressable accessibilityRole="button" onPress={() => go({ name: 'usage' })} testID="usage-glance" style={st.glance}>
            <T style={[TYPE.subhead, { color: c['muted-foreground'] }]}>{glance}</T>
          </Pressable>
        ) : null}
        {events.length === 0 ? <EmptyState title={V.activityEmpty} testID="activity-empty" /> : (
          <>
            {today.length > 0 ? <><SectionTitle title={V.activityToday} />{list(today)}</> : null}
            {earlier.length > 0 ? <><SectionTitle title={V.activityEarlier} />{list(earlier)}</> : null}
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

const st = StyleSheet.create({ glance: { paddingHorizontal: SPACE.lg, paddingBottom: SPACE.sm } });
