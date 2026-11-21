import { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { VOICE_NOTES, voiceClock } from '@idx/protocol/config-voice';
import { MEDIUM, RADIUS, SPACE, TYPE, useReduceMotion, useTheme } from '../theme';
import { Loader, Press, RoundButton, T, TextButton } from '../kit';
import { holdStartHaptic, stopHaptic } from '../haptic';
import { LEVEL_BARS, type VoiceNote } from './voice';

const V = VOICE_NOTES.copy;
/** A press shorter than this is a tap (record until Done); longer is hold-to-talk (let go to finish). */
const HOLD_MS = 300;
/** Sliding this far left while holding cancels on release. */
const CANCEL_PT = 72;
const DOT = SPACE.sm;

/**
 * The mic in the message box. Tap, or hold and talk (slide left to cancel). It stays mounted while a note is recorded (a held press
 * must not lose its button) and only draws while it is needed: idle, or while held.
 */
export function VoiceMic({ v, now = () => Date.now() }: { v: VoiceNote; now?: () => number }) {
  const at = useRef(0);
  const x0 = useRef(0);
  const hot = v.st.phase === 'recording';
  // Recording by tap shows Done instead; working shows the spinner row. Only idle and held draw the mic.
  const drawn = v.st.phase === 'idle' || v.st.phase === 'error' || (hot && v.st.holding);
  return (
    <View style={drawn ? null : st.gone}>
      <RoundButton icon="mic" tone={hot ? 'hot' : 'quiet'} testID="voice-mic" label={hot ? V.stop : V.record} state={{ selected: hot }} disabled={v.st.phase === 'working'} onPress={() => undefined}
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
        }} />
    </View>
  );
}

/** The recording row: a pulsing red dot, the clock, a live level, then Cancel and Done (or the hold hint). Replaces the text field while it runs. */
export function VoiceRow({ v }: { v: VoiceNote }) {
  const { c } = useTheme();
  const { st: s } = v;
  if (s.phase === 'working') {
    return (
      <View style={st.row} testID="voice-lane" accessibilityRole="progressbar" accessibilityLabel={V.working}>
        <Loader size="small" />
        <T style={[TYPE.secondary, st.grow, { color: c['ink-2'] }]} numberOfLines={2}>{V.working}</T>
        <TextButton label={V.cancel} onPress={v.cancel} testID="voice-cancel" align="center" />
      </View>
    );
  }
  if (s.phase !== 'recording') return null;
  const bars = Array.from({ length: LEVEL_BARS }, (_, i) => s.levels[s.levels.length - LEVEL_BARS + i] ?? 0);
  return (
    <View style={st.row} testID="voice-lane">
      <PulseDot />
      <T style={[TYPE.secondary, TYPE.num, MEDIUM, st.clock, { color: c['foreground-strong'] }]} testID="voice-clock" accessibilityLabel={`${V.recording} ${voiceClock(s.ms)}`}>{voiceClock(s.ms)}</T>
      <View style={st.level} testID="voice-level" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {bars.map((l, i) => <View key={i} style={[st.bar, { backgroundColor: c['ink-2'], transform: [{ scaleY: Math.max(0.12, Math.min(1, l)) }] }]} />)}
      </View>
      {s.holding ? (
        <T style={[TYPE.meta, { color: s.cancelArmed ? c['danger-text'] : c['ink-3'] }]} testID="voice-hint" numberOfLines={2}>{s.cancelArmed ? V.slideCancel : V.holdHint}</T>
      ) : (
        <>
          <TextButton label={V.cancel} onPress={v.cancel} testID="voice-cancel" align="center" />
          <RoundButton icon="check" tone="accent" label={V.stop} onPress={() => { stopHaptic(); v.finish(); }} testID="voice-done" />
        </>
      )}
    </View>
  );
}

/** A voice error as one line above the text, with Try again and Dismiss as text buttons. */
export function VoiceNotice({ v }: { v: VoiceNote }) {
  const { c } = useTheme();
  const { st: s } = v;
  if (s.phase !== 'error') return null;
  return (
    <View style={st.noticeRow} testID="voice-lane" accessibilityRole="alert">
      <T style={[TYPE.meta, st.grow, { color: c['danger-text'] }]} testID="voice-error">{s.error}</T>
      {s.canRetry ? <TextButton inline label={V.tryAgain} onPress={v.retry} testID="voice-retry" /> : null}
      <TextButton inline label={V.dismiss} onPress={v.dismiss} testID="voice-dismiss" />
    </View>
  );
}

/** The recording dot: red, 8 pt, pulsing; still with Reduce Motion. */
function PulseDot() {
  const { c } = useTheme();
  const reduce = useReduceMotion();
  const o = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reduce) return undefined;
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(o, { toValue: 0.35, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      Animated.timing(o, { toValue: 1, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [o, reduce]);
  return <Animated.View style={[st.dot, { backgroundColor: c.danger, opacity: o }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />;
}

const st = StyleSheet.create({
  row: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: SPACE.xxl + SPACE.xl, paddingLeft: SPACE.sm },
  grow: { flex: 1 },
  gone: { display: 'none' },
  noticeRow: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, flexWrap: 'wrap' },
  dot: { width: DOT, height: DOT, borderRadius: DOT / 2 },
  clock: { minWidth: SPACE.xl + SPACE.md },
  level: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: SPACE.xs / 2, height: SPACE.xl, overflow: 'hidden' },
  bar: { flex: 1, height: '100%', borderRadius: RADIUS.pill },
});
