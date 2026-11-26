import { useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { usageUsedLine, usageView, type Connection, type UsageState } from '@idx/phone-core';
import { limitPercentText } from '@idx/protocol/limit-view';
import { PHONE_REMOTE, PHONE_USAGE } from '@idx/protocol/config';
import { loadUsage } from '../net';
import { back, useApp } from '../store';
import { SPACE, TYPE, useTheme } from '../theme';
import { ConnectionLine, Screen, ago } from '../ui';
import { EmptyState, Meter, NavBar, Row, Section, T } from '../kit';
import { useProbe } from '../probe';

const C = PHONE_USAGE.copy;
const lowerFirst = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);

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
  // IDX-1529: the desktop's one limit view (names, reached rule, reset form, per-window age).
  const accounts = useMemo(() => usageView(usage, Date.now(), { profiles, usage: accountUsage }), [usage, accountUsage, profiles]);
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    if (!conn) return;
    setRefreshing(true);
    await loadUsage(conn);
    setRefreshing(false);
  };
  // Red only on a standing "reached" verdict (never from a percentage alone, IDX-1523); near one is amber.
  const full = (s: UsageState): boolean => s === 'limited';
  const tone = (s: UsageState): string => (full(s) ? c['danger-text'] : s === 'near' ? c['attn-text'] : c['ink-2']);
  return (
    <Screen testID="screen-usage">
      <NavBar title={C.title} onBack={back} backLabel={PHONE_REMOTE.app.back} />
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
                    ) : a.windows.map((w, j) => {
                      const reset = w.reset;
                      const warn = w.state === 'near' || w.state === 'limited';
                      const value = [w.percent === null ? C.unknown : limitPercentText(w.percent), warn ? C.state[w.state as 'near' | 'limited'] : null, reset ? lowerFirst(reset) : null, w.age].filter(Boolean).join(' · ');
                      return (
                        <Row key={w.id} variant="setting" first={j === 0} testID={`usage-window-${i}-${w.id}`}
                          accessibilityLabel={[w.label, usageUsedLine(w.percent), warn ? C.state[w.state as 'near' | 'limited'] : null, reset, w.age].filter(Boolean).join(', ')}>
                          <View style={st.line}>
                            <T style={[TYPE.rowTitle, { color: c['foreground-strong'] }]}>{w.label}</T>
                            <T style={[TYPE.secondary, TYPE.num, st.value, { color: tone(w.state) }]} testID={`usage-value-${i}-${w.id}`}>{value}</T>
                          </View>
                          {w.percent !== null ? (
                            <Meter percent={w.percent} tone={full(w.state) ? 'reached' : warn ? 'near' : 'ok'} testID={`usage-meter-${i}-${w.id}`} label={w.label} />
                          ) : null}
                        </Row>
                      );
                    })}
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
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', columnGap: SPACE.md },
  value: { flexShrink: 1, textAlign: 'right' },
});
