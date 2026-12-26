import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { usageView } from '@idx/phone-core';
import { PHONE_USAGE } from '@idx/protocol/config';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import { BrandMark, isBrandIcon } from '../BrandMark';
import { SettingsGroup, SettingsHead } from '../PageHead';
import { useApp } from '../store';
import { SEMIBOLD, SPACE, TYPE, useTheme } from '../theme';
import { ago } from '../ui';
import { LimitRow, T } from '../kit';

const C = PHONE_USAGE.copy;

/**
 * Settings' Limits: what each account last reported. One group per account, its agent's mark beside its name; a row per window: its name, what is
 * left and a thin meter under both. A window with no figure is not drawn at all (never 0%).
 */
export function LimitSections({ first, heading = true }: { /** Ticket 2000: the chat's own account, listed first. */ first?: { label: string; provider: string } | undefined; heading?: boolean } = {}) {
  const { c } = useTheme();
  const usage = useApp((x) => x.usage);
  const accountUsage = useApp((x) => x.accountUsage);
  const profiles = useApp((x) => x.profiles);
  // IDX-1529: the desktop's one limit view (names, reached rule, reset form, per-window age).
  const accounts = useMemo(() => usageView(usage, Date.now(), { profiles, usage: accountUsage }), [usage, accountUsage, profiles]);
  const off = usage?.enabled === false;
  const own = (a: { label: string; provider: string }): number => (first && a.label === first.label && a.provider === first.provider ? 0 : 1);
  const listed = [...accounts].sort((a, b) => own(a) - own(b));
  // Every figure has its age. When all accounts were read at one time it is said once beside the heading; else each account says its own.
  const reported = listed.map((a) => (a.reportedAt === null ? null : C.reported(ago(a.reportedAt))));
  const shared = heading && reported.length > 0 && reported[0] && reported.every((r) => r === reported[0]) ? reported[0] : undefined;
  return (
    <>
      {heading ? <SettingsHead title={PHONE_WORK.copy.limits} right={shared} testID="settings-limits" /> : null}
      {off || accounts.length === 0 ? (
        <SettingsGroup pad testID={off ? 'usage-off' : 'usage-empty'}>
          <T style={[TYPE.secondary, { color: c['ink-2'] }]}>{off ? C.off : C.empty}</T>
        </SettingsGroup>
      ) : listed.map((a, i) => (
        <SettingsGroup key={`${a.label}:${i}`} pad testID={`usage-account-${i}`}>
          <View style={st.account}>
            <T style={[TYPE.secondary, SEMIBOLD, st.name, { color: c['foreground-strong'] }]} accessibilityRole="header">{a.label}</T>
            {isBrandIcon(a.provider) ? <BrandMark id={a.provider} size={14} mono={c['ink-2']} /> : null}
          </View>
          {a.windows.length === 0 ? (
            <View testID={`usage-unknown-${i}`}>
              <T style={[TYPE.secondary, { color: c['ink-2'] }]}>{a.provider === 'claude' ? C.unknownHint : C.notReported}</T>
            </View>
          ) : a.windows.map((w, j) => (
            // IDX-1534: every window is the same row (name, figure, bar, then its one word and reset).
            <View key={w.id} style={j > 0 ? st.window : null} testID={`usage-window-${i}-${w.id}`}>
              <LimitRow name={w.label} bar={w.bar} reset={[w.reset, w.age].filter(Boolean).join(' · ') || undefined} testID={`usage-limit-${i}-${w.id}`} />
            </View>
          ))}
          {!shared && reported[i] ? <T style={[TYPE.meta, st.age, { color: c['ink-3'] }]} testID={`usage-reported-${i}`}>{reported[i]}</T> : null}
        </SettingsGroup>
      ))}
    </>
  );
}

const st = StyleSheet.create({
  account: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, marginBottom: SPACE.sm },
  name: { flex: 1, lineHeight: TYPE.rowTitle.lineHeight },
  window: { marginTop: SPACE.md },
  age: { marginTop: SPACE.sm },
});
