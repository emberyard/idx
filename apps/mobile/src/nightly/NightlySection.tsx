import { View } from 'react-native';
import { nightlyPhoneLine, PHONE_UPDATES } from '@idx/protocol/config-phone-updates';
import { SPACE, TYPE, useTheme } from '../theme';
import { Grouped, Row, Section, T } from '../kit';
import { useApp } from '../store';
import { checkNow, isNightly, restartNow, runningInfo, useNightly } from './updates';

const W = PHONE_UPDATES.words;
const MAX_CHANGES = 5;

/**
 * IDX-1113: the Nightly group in Settings (renders nothing in the stable app): which build this is, Check for updates,
 * the state of an update in flight, what it changes, and a note when the last update did not start.
 */
export function NightlySection() {
  const { c } = useTheme();
  const host = useApp((x) => x.hosts?.[0] ?? null);
  const macVersion = useApp((x) => x.compat?.hostVersion ?? null);
  const s = useNightly();
  if (!isNightly()) return null;
  const run = runningInfo();
  const line = run.builtAt ? nightlyPhoneLine(run.short, run.builtAt) : W.line(run.short, W.builtIn);
  const status = s.phase === 'checking' ? W.checking
    : s.phase === 'downloading' ? W.downloading
    : s.phase === 'ready' ? W.ready
    : s.phase === 'upToDate' ? W.upToDate
    : s.phase === 'unreachable' ? W.unreachable
    : s.phase === 'notPaired' ? W.notPaired
    : s.phase === 'refused' ? W.refused(s.refusedProtocol ?? 0, macVersion ?? '?')
    : '';
  const busy = s.phase === 'checking' || s.phase === 'downloading';
  const changes = s.phase === 'ready' && s.pending ? s.pending.changes : run.changes;
  const otherMac = macVersion !== null && !/nightly/i.test(macVersion);
  const foot = { marginHorizontal: SPACE.lg + SPACE.lg, marginTop: SPACE.sm };
  const note = (text: string, testID: string, warn = false) => <T style={[TYPE.meta, foot, { color: warn ? c['attn-text'] : c['ink-3'] }]} testID={testID}>{text}</T>;
  return (
    <Section title={W.section} testID="nightly-section">
      <Grouped>
        <Row variant="setting" first icon="info" testID="nightly-build">
          <T style={[TYPE.rowTitle, TYPE.num, { color: c['foreground-strong'] }]} selectable testID="nightly-line">{line}</T>
        </Row>
        <Row variant="setting" icon="arrow-down" testID="nightly-check" onPress={busy ? undefined : () => void checkNow(host)} disabled={busy}
          accessibilityLabel={W.check} accessibilityHint={W.what}>
          <T style={[TYPE.rowTitle, { color: busy ? c['ink-3'] : c.link }]}>{W.check}</T>
        </Row>
        {s.phase === 'ready' ? (
          <Row variant="setting" icon="check" testID="nightly-restart" onPress={restartNow} accessibilityLabel={W.reopenNow}>
            <T style={[TYPE.rowTitle, { color: c.link }]}>{W.reopenNow}</T>
          </Row>
        ) : null}
      </Grouped>
      {status ? note(status, 'nightly-status', s.phase === 'refused' || s.phase === 'unreachable') : null}
      {s.rolledBackFrom ? note(W.rolledBack(run.short), 'nightly-rolled-back', true) : null}
      {otherMac ? note(W.otherMac, 'nightly-other-mac') : null}
      {changes.length > 0 ? (
        <View style={foot} testID="nightly-changes">
          <T style={[TYPE.meta, { color: c['ink-3'] }]}>{W.changesLabel}</T>
          {changes.slice(0, MAX_CHANGES).map((ch) => (
            <T key={ch.number} style={[TYPE.meta, { color: c['ink-2'] }]} numberOfLines={2}>{`#${ch.number} ${ch.title}`}</T>
          ))}
          {changes.length > MAX_CHANGES ? <T style={[TYPE.meta, { color: c['ink-3'] }]}>{`+${changes.length - MAX_CHANGES}`}</T> : null}
        </View>
      ) : null}
    </Section>
  );
}
