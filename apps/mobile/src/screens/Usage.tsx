import { useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { usageResetIn, usageResetLine, usageUsedLine, usageView, type Connection, type UsageState } from '@idx/phone-core';
import { PHONE_USAGE } from '@idx/protocol/config';
import { loadUsage } from '../net';
import { back, useApp } from '../store';
import { CHROME_SCALE, HAIRLINE, MEDIUM, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { Bar, Screen, SectionTitle, ago } from '../ui';
import { EmptyState, Meter, T } from '../kit';


const C = PHONE_USAGE.copy;

/**
 * IDX-747 P6 (lab D): what each account last reported, as one calm glance. A window with no figure says "Unknown" and draws no bar
 * (never 0%); a limit or a near-limit window is the only thing that stands out. Reached from the Inbox header (Labs ▸ Phone usage).
 */
export function UsageScreen({ conn }: { conn?: Connection }) {
  const { c } = useTheme();
  const usage = useApp((x) => x.usage);
  const accounts = useMemo(() => usageView(usage), [usage]);
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    if (!conn) return;
    setRefreshing(true);
    await loadUsage(conn);
    setRefreshing(false);
  };
  // Red only at 100%; a limit below that, or near one, is amber with its word.
  const full = (s: UsageState, p: number | null): boolean => s === 'limited' && p !== null && p >= 100;
  const tone = (s: UsageState, p: number | null): string => (full(s, p) ? c['danger-text'] : s === 'limited' || s === 'near' ? c['attn-text'] : c.foreground);
  return (
    <Screen testID="screen-usage">
      <Bar title={C.title} onBack={back} />
      <ScrollView style={{ flex: 1 }} testID="usage-list" contentContainerStyle={st.list}
        refreshControl={conn ? <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={c['muted-foreground']} /> : undefined}>
        {usage?.enabled === false ? <EmptyState title={C.off} testID="usage-off" />
          : accounts.length === 0 ? <EmptyState title={C.empty} testID="usage-empty" />
            : (
              <>
                <T style={[TYPE.subhead, st.intro, { color: c['muted-foreground'] }]}>{C.intro}</T>
                {accounts.map((a, i) => (
                  <View key={`${a.label}:${i}`} testID={`usage-account-${i}`}>
                    <SectionTitle title={a.label} />
                    {/* IDX-1256 round 2: one card per account; in each window the percent is the first read, then the bar, then when it resets. */}
                    <View style={[st.card, { backgroundColor: c.card }]}>
                      {a.windows.length === 0 ? <T style={[TYPE.subhead, { color: c['muted-foreground'] }]} testID={`usage-unknown-${i}`}>{a.provider === 'claude' ? C.unknownHint : C.notReported}</T> : a.windows.map((w, j) => {
                        const reset = usageResetIn(w.resetsAt) ?? usageResetLine(w.resetsAt);
                        const warn = w.state === 'near' || w.state === 'limited';
                        return (
                        <View key={w.id} style={[st.win, j > 0 ? { borderTopWidth: HAIRLINE, borderTopColor: c.separator } : null]} testID={`usage-window-${i}-${w.id}`}
                          accessible accessibilityLabel={[w.label, usageUsedLine(w.percent), warn ? C.state[w.state as 'near' | 'limited'] : null, reset].filter(Boolean).join(', ')}>
                          <View style={st.line}>
                            <T style={[TYPE.title, TYPE.num, { color: tone(w.state, w.percent) }]} maxFontSizeMultiplier={CHROME_SCALE}>{w.percent === null ? C.unknown : `${w.percent}%`}{w.percent === null ? null : <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{` ${C.usedWord}`}</T>}</T>
                            <View style={st.grow}>
                              <T style={[TYPE.subhead, MEDIUM, { color: c.foreground }]}>{w.label}</T>
                              {warn ? <T style={[TYPE.footnote, { color: tone(w.state, w.percent) }]}>{C.state[w.state as 'near' | 'limited']}</T> : null}
                              {reset ? <T style={[TYPE.footnote, TYPE.num, { color: c['muted-foreground'] }]} testID={`usage-reset-${i}-${w.id}`}>{reset}</T> : null}
                            </View>
                          </View>
                          {w.percent !== null ? (
                            <Meter percent={w.percent} tone={full(w.state, w.percent) ? 'reached' : warn ? 'near' : 'ok'} testID={`usage-meter-${i}-${w.id}`} label={w.label} />
                          ) : null}
                        </View>
                        );
                      })}
                    </View>
                    {a.reportedAt === null ? null : <T style={[TYPE.footnote, st.foot, { color: c['subtle-foreground'] }]}>{C.reported(ago(a.reportedAt))}</T>}
                  </View>
                ))}
                <T style={[TYPE.footnote, st.intro, { color: c['subtle-foreground'] }]}>{C.refresh}</T>
              </>
            )}
      </ScrollView>
    </Screen>
  );
}

const st = StyleSheet.create({
  list: { flexGrow: 1, paddingTop: SPACE.sm, paddingBottom: SPACE.xl },
  intro: { marginHorizontal: SPACE.lg, marginVertical: SPACE.sm },
  card: { marginHorizontal: SPACE.lg, borderRadius: RADIUS.card, paddingHorizontal: SPACE.lg, overflow: 'hidden' },
  foot: { marginHorizontal: SPACE.lg, marginTop: SPACE.xs },
  state: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: SPACE.lg, paddingVertical: SPACE.md },
  pad: { padding: SPACE.lg },
  win: { paddingVertical: SPACE.md, gap: SPACE.sm },
  line: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md },
  grow: { flex: 1 },
});
