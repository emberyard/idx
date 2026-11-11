import { useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { usageView, type Connection, type UsageAccountView, type UsageState } from '@idx/phone-core';
import { PHONE_USAGE } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { loadUsage } from '../net';
import { back, useApp } from '../store';
import { HAIRLINE, SEMIBOLD, SPACE, TYPE, useTheme } from '../theme';
import { Bar, Group, Screen, SectionTitle, ago, s } from '../ui';
import { EmptyState, T } from '../kit';


const C = PHONE_USAGE.copy;

/** One verdict per account with the number that drives it: the fullest window's share left (windows come fullest first). */
export function verdict(a: UsageAccountView): string {
  const w = a.windows.find((x) => x.percent !== null);
  return w && w.percent !== null && a.state !== 'unknown' ? PHONE_NATIVE.usage.verdict(C.state[a.state], Math.max(0, 100 - w.percent), w.label) : C.state[a.state];
}
const BAR_HEIGHT = SPACE.xs + HAIRLINE * 2;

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
  const fill = (s: UsageState, p: number | null): string => (full(s, p) ? c.danger : s === 'limited' || s === 'near' ? c.attn : c.accent);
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
                    <Group>
                      <View style={st.state}>
                        <T style={[TYPE.subhead, SEMIBOLD, s.grow, { color: tone(a.state, a.windows.find((x) => x.percent !== null)?.percent ?? null) }]} testID={`usage-state-${i}`}>{verdict(a)}</T>
                        {/* No report time is not news: the state word stands alone (it used to sit next to a second "Unknown"). */}
                        {a.reportedAt === null ? null : <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{C.reported(ago(a.reportedAt))}</T>}
                      </View>
                      {a.windows.length === 0 ? <T style={[TYPE.footnote, st.pad, { color: c['muted-foreground'] }]} testID={`usage-unknown-${i}`}>{a.provider === 'claude' ? C.unknownHint : C.notReported}</T> : a.windows.map((w) => (
                        <View key={w.id} style={[st.win, { borderTopWidth: HAIRLINE, borderTopColor: c.separator }]} testID={`usage-window-${i}-${w.id}`}>
                          <View style={st.line}>
                            <T style={[TYPE.body, st.grow, { color: c.foreground }]}>{w.label}</T>
                            <T style={[TYPE.body, { color: tone(w.state, w.percent) }]}>{w.percent === null ? C.unknown : C.left(Math.max(0, 100 - w.percent))}{w.state === 'near' || w.state === 'limited' ? ` · ${C.state[w.state]}` : ''}</T>
                          </View>
                          {w.percent !== null ? (
                            <View style={[st.track, { backgroundColor: c.muted }]} testID={`usage-meter-${i}-${w.id}`}>
                              <View style={[st.fill, { width: `${Math.min(100, w.percent)}%`, backgroundColor: fill(w.state, w.percent) }]} />
                            </View>
                          ) : null}
                          {w.resetsAt !== null ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{C.resets(new Date(w.resetsAt).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }))}</T> : null}
                        </View>
                      ))}
                    </Group>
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
  intro: { marginHorizontal: SPACE.lg + SPACE.lg, marginVertical: SPACE.sm },
  state: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: SPACE.lg, paddingTop: SPACE.md },
  pad: { padding: SPACE.lg },
  win: { paddingHorizontal: SPACE.lg, paddingVertical: SPACE.md, gap: SPACE.xs },
  line: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  grow: { flex: 1 },
  track: { height: BAR_HEIGHT, borderRadius: BAR_HEIGHT, overflow: 'hidden' },
  fill: { height: BAR_HEIGHT },
});
