import { useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet } from 'react-native';
import { usageView, type Connection } from '@idx/phone-core';
import { PHONE_REMOTE, PHONE_USAGE } from '@idx/protocol/config';
import { loadUsage } from '../net';
import { back, useApp } from '../store';
import { SPACE, TYPE, useTheme } from '../theme';
import { ConnectionLine, Screen, ago } from '../ui';
import { EmptyState, LimitRow, NavBar, Row, Section, T } from '../kit';
import { useProbe } from '../probe';

const C = PHONE_USAGE.copy;

/**
 * What each account last reported. One Section per account; a row per window: its name, then "42% · resets 18:40", and a thin meter under both.
 * A window with no figure says "Unknown" and draws an empty track (never 0%). The only warning word is inside the value, from 80%.
 */
export function UsageScreen({ conn }: { conn?: Connection }) {
  const viewport = useProbe('viewport', 'usage-list', 'usage');
  const { c } = useTheme();
  const usage = useApp((x) => x.usage);
  const accountUsage = useApp((x) => x.accountUsage);
  const profiles = useApp((x) => x.profiles);
  const native = useApp((x) => x.nativeChrome);
  // IDX-1529: the desktop's one limit view (names, reached rule, reset form, per-window age).
  const accounts = useMemo(() => usageView(usage, Date.now(), { profiles, usage: accountUsage }), [usage, accountUsage, profiles]);
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    if (!conn) return;
    setRefreshing(true);
    await loadUsage(conn);
    setRefreshing(false);
  };
  return (
    <Screen testID="screen-usage" {...(native ? { edges: ['left', 'right', 'bottom'] } : {})}>
      {native ? null : <NavBar title={C.title} onBack={back} backLabel={PHONE_REMOTE.app.back} />}
      <ConnectionLine />
      <ScrollView ref={viewport} style={{ flex: 1 }} testID="usage-list" contentContainerStyle={st.list}
        refreshControl={conn ? <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={c['ink-2']} /> : undefined}>
        {usage?.enabled === false ? <EmptyState title={C.off} testID="usage-off" />
          : accounts.length === 0 ? <EmptyState title={C.empty} testID="usage-empty" />
            : (
              <>
                <T style={[TYPE.meta, st.note, { color: c['ink-3'] }]}>{C.intro}</T>
                {accounts.map((a, i) => (
                  <Section key={`${a.label}:${i}`} grouped title={a.label} testID={`usage-account-${i}`} {...(a.reportedAt === null ? {} : { footer: C.reported(ago(a.reportedAt)) })}>
                    {a.windows.length === 0 ? (
                      <Row variant="setting" first testID={`usage-unknown-${i}`}>
                        <T style={[TYPE.secondary, { color: c['ink-2'] }]}>{a.provider === 'claude' ? C.unknownHint : C.notReported}</T>
                      </Row>
                    ) : a.windows.map((w, j) => (
                      // IDX-1534: every window is the same row (name, figure and its one word, bar, reset); no extra state sentence beside the figure.
                      <Row key={w.id} variant="setting" first={j === 0} testID={`usage-window-${i}-${w.id}`}>
                        <LimitRow name={w.label} bar={w.bar} reset={[w.reset, w.age].filter(Boolean).join(' · ') || undefined} testID={`usage-limit-${i}-${w.id}`} />
                      </Row>
                    ))}
                  </Section>
                ))}
                <T style={[TYPE.meta, st.note, st.last, { color: c['ink-3'] }]}>{C.refresh}</T>
              </>
            )}
      </ScrollView>
    </Screen>
  );
}

const st = StyleSheet.create({
  list: { flexGrow: 1, paddingTop: SPACE.sm, paddingBottom: SPACE.xl },
  note: { marginHorizontal: SPACE.lg, marginVertical: SPACE.sm },
  last: { marginTop: SPACE.xl },
  /** Label and value share a line; at large text the value wraps under the label rather than cutting. */
});
