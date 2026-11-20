import { useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { VOICE_NOTES, voiceClock } from '@idx/protocol/config-voice';
import { HAIRLINE, HIT, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme } from '../theme';
import { Button, Icon, Loader, Press, T } from '../kit';
import { holdStartHaptic, stopHaptic } from '../haptic';
import { LEVEL_BARS, type VoiceNote } from './voice';

const V = VOICE_NOTES.copy;
/** A press shorter than this is a tap (record until Done); longer is hold-to-talk (let go to finish). */
const HOLD_MS = 300;
/** Sliding this far left while holding cancels on release. */
const CANCEL_PT = 72;
const ROUND = HIT - SPACE.xs * 2;

/** IDX-1247: the mic in the message box. Tap, or hold and talk (slide left to cancel). */
export function VoiceMic({ v, now = () => Date.now() }: { v: VoiceNote; now?: () => number }) {
  const { c } = useTheme();
  const at = useRef(0);
  const x0 = useRef(0);
  const hot = v.st.phase === 'recording';
  return (
    // The kit Press: the work is in press-in / press-out (tap or hold), so its onPress has nothing left to do.
    <Press testID="voice-mic" label={hot ? V.stop : V.record} state={{ selected: hot }} disabled={v.st.phase === 'working'} onPress={() => undefined}
      onPressIn={(e) => {
        at.current = now();
        x0.current = e.nativeEvent.pageX;
        if (hot && !v.st.holding) { at.current = 0; stopHaptic(); v.finish(); return; }
        holdStartHaptic();
        void v.begin(true);
      }}
      onTouchMove={(e) => { if (at.current !== 0) v.arm(x0.current - e.nativeEvent.pageX > CANCEL_PT); }}
      onPressOut={() => {
        if (at.current === 0) return;
        const held = now() - at.current >= HOLD_MS;
        at.current = 0;
        if (!held) { v.tapped(); return; }
        if (v.st.cancelArmed) v.cancel(); else { stopHaptic(); v.finish(); }
      }}
      style={[st.round, { backgroundColor: hot ? c['danger-surface'] : c.muted }]}>
      <Icon name="mic" color={hot ? c['danger-text'] : c.foreground} size={SPACE.xl} />
    </Press>
  );
}

/** The live lane above the message box: recording (dot, clock, level, Cancel / Done), working, or an error in words. */
export function VoiceLane({ v }: { v: VoiceNote }) {
  const { c } = useTheme();
  const { st: s } = v;
  if (s.phase === 'idle') return null;
  const box = [st.lane, { backgroundColor: s.cancelArmed ? c['danger-surface'] : c.card, borderColor: c.separator }];
  if (s.phase === 'working') {
    return (
      <View style={box} testID="voice-lane" accessibilityRole="progressbar" accessibilityLabel={V.working}>
        <Loader size="small" />
        <T style={[TYPE.subhead, st.grow, { color: c.foreground }]} numberOfLines={2}>{V.working}</T>
        <Button label={V.cancel} variant="quiet" onPress={v.cancel} testID="voice-cancel" />
      </View>
    );
  }
  if (s.phase === 'error') {
    return (
      <View style={[box, st.wrap]} testID="voice-lane" accessibilityRole="alert">
        <T style={[TYPE.subhead, st.full, { color: c['danger-text'] }]} testID="voice-error">{s.error}</T>
        <View style={st.actions}>
          {s.canRetry ? <Button label={V.tryAgain} variant="quiet" onPress={v.retry} testID="voice-retry" /> : null}
          <Button label={V.dismiss} variant="quiet" onPress={v.dismiss} testID="voice-dismiss" />
        </View>
      </View>
    );
  }
  const bars = Array.from({ length: LEVEL_BARS }, (_, i) => s.levels[s.levels.length - LEVEL_BARS + i] ?? 0);
  return (
    <View style={box} testID="voice-lane">
      <View style={[st.dot, { backgroundColor: c.danger }]} />
      <T style={[TYPE.subhead, SEMIBOLD, st.clock, { color: c.foreground }]} testID="voice-clock" accessibilityLabel={`${V.recording} ${voiceClock(s.ms)}`}>{voiceClock(s.ms)}</T>
      <View style={st.level} testID="voice-level" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {bars.map((l, i) => <View key={i} style={[st.bar, { backgroundColor: c['muted-foreground'], transform: [{ scaleY: Math.max(0.12, Math.min(1, l)) }] }]} />)}
      </View>
      {s.holding
        ? <T style={[TYPE.footnote, { color: s.cancelArmed ? c['danger-text'] : c['muted-foreground'] }]} testID="voice-hint">{s.cancelArmed ? V.slideCancel : V.holdHint}</T>
        : (
          <View style={st.actions}>
            <Button label={V.cancel} variant="quiet" onPress={v.cancel} testID="voice-cancel" />
            <Button label={V.stop} variant="primary" onPress={() => { stopHaptic(); v.finish(); }} testID="voice-done" />
          </View>
        )}
    </View>
  );
}

const st = StyleSheet.create({
  round: { width: ROUND, height: ROUND, borderRadius: ROUND / 2, alignItems: 'center', justifyContent: 'center' },
  lane: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: HIT, paddingLeft: SPACE.md, paddingRight: SPACE.xs, paddingVertical: SPACE.xs, borderRadius: RADIUS.card, borderWidth: HAIRLINE },
  wrap: { flexWrap: 'wrap', paddingTop: SPACE.sm },
  full: { flexBasis: '100%' },
  grow: { flex: 1 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, marginLeft: 'auto' },
  dot: { width: SPACE.sm + SPACE.xs, height: SPACE.sm + SPACE.xs, borderRadius: RADIUS.pill },
  clock: { fontVariant: ['tabular-nums'], minWidth: SPACE.xl + SPACE.md },
  level: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: SPACE.xs / 2, height: SPACE.xl, overflow: 'hidden' },
  bar: { flex: 1, height: '100%', borderRadius: RADIUS.pill },
});
