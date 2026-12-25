import { useMemo } from 'react';
import { StyleSheet } from 'react-native';
import { usageView } from '@idx/phone-core';
import { PHONE_USAGE } from '@idx/protocol/config';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import { useApp } from '../store';
import { SPACE, TYPE, useTheme } from '../theme';
import { ago } from '../ui';
import { LimitRow, Row, Section, T } from '../kit';

const C = PHONE_USAGE.copy;

/**
 * Settings' Limits: what each account last reported. One Section per account; a row per window: its name, the figure and a thin meter under both.
 * A window with no figure says "Unknown" and draws an empty track (never 0%).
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
  return (
    <>
      {heading ? <T style={[TYPE.metaStrong, st.head, { color: c['ink-2'] }]} accessibilityRole="header" testID="settings-limits">{PHONE_WORK.copy.limits}</T> : null}
      {off || accounts.length === 0 ? (
        <Section grouped first>
          <Row variant="setting" first testID={off ? 'usage-off' : 'usage-empty'}>
            <T style={[TYPE.secondary, { color: c['ink-2'] }]}>{off ? C.off : C.empty}</T>
          </Row>
        </Section>
      ) : listed.map((a, i) => (
        <Section key={`${a.label}:${i}`} grouped first={i === 0} title={a.label} testID={`usage-account-${i}`} {...(a.reportedAt === null ? {} : { footer: C.reported(ago(a.reportedAt)) })}>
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
    </>
  );
}

const st = StyleSheet.create({
  head: { marginHorizontal: SPACE.lg + SPACE.lg, marginTop: SPACE.lg, marginBottom: SPACE.sm },
});
