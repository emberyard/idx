import { View } from 'react-native';
import { nightlyPhoneLine, PHONE_UPDATES } from '@idx/protocol/config-phone-updates';
import { SPACE, TYPE, useTheme } from '../theme';
import { Group, SectionTitle } from '../ui';
import { Row, T } from '../kit';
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
  const foot = { marginHorizontal: SPACE.lg, marginTop: SPACE.sm };
  return (
    <View testID="nightly-section">
      <SectionTitle plain title={W.section} />
      <Group raised>
        <Row variant="setting" first icon="info" testID="nightly-build">
          <T style={[TYPE.body, TYPE.num, { color: c['foreground-strong'] }]} selectable testID="nightly-line">{line}</T>
        </Row>
        <Row variant="setting" icon="arrow-down" testID="nightly-check" onPress={busy ? undefined : () => void checkNow(host)} disabled={busy}
          accessibilityLabel={W.check} accessibilityHint={W.what}>
          <T style={[TYPE.body, { color: busy ? c['muted-foreground'] : c.link }]}>{W.check}</T>
        </Row>
        {s.phase === 'ready' ? (
          <Row variant="setting" icon="check" testID="nightly-restart" onPress={restartNow} accessibilityLabel={W.reopenNow}>
            <T style={[TYPE.body, { color: c.link }]}>{W.reopenNow}</T>
          </Row>
        ) : null}
      </Group>
      {status ? <T style={[TYPE.footnote, foot, { color: s.phase === 'refused' || s.phase === 'unreachable' ? c['attn-text'] : c['muted-foreground'] }]} testID="nightly-status" accessibilityLiveRegion="polite">{status}</T> : null}
      {s.rolledBackFrom ? <T style={[TYPE.footnote, foot, { color: c['attn-text'] }]} testID="nightly-rolled-back">{W.rolledBack(run.short)}</T> : null}
      {otherMac ? <T style={[TYPE.footnote, foot, { color: c['muted-foreground'] }]} testID="nightly-other-mac">{W.otherMac}</T> : null}
      {changes.length > 0 ? (
        <View style={foot} testID="nightly-changes">
          <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{W.changesLabel}</T>
          {changes.slice(0, MAX_CHANGES).map((ch) => (
            <T key={ch.number} style={[TYPE.footnote, { color: c.foreground }]} numberOfLines={2}>{`#${ch.number} ${ch.title}`}</T>
          ))}
          {changes.length > MAX_CHANGES ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{`+${changes.length - MAX_CHANGES}`}</T> : null}
        </View>
      ) : null}
    </View>
  );
}
