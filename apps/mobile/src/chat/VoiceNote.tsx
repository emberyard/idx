import { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { VOICE_NOTES, voiceClock } from '@idx/protocol/config-voice';
import { RADIUS, SPACE, TYPE, useReduceMotion, useTheme } from '../theme';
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

/**
 * The recording row (it replaces the text in the message pill): Cancel, a steady red dot, the time in mono, a live level meter and a round ink button to
 * stop. Done leaves the bars frozen, a small spinner and "Writing it down…" until the text lands in the box for checking (it is never sent by itself).
 */
export function VoiceRow({ v }: { v: VoiceNote }) {
  const { c } = useTheme();
  const { st: s } = v;
  if (s.phase === 'working') {
    return (
      <View style={st.row} testID="voice-lane" accessibilityRole="progressbar" accessibilityLabel={V.writing}>
        <Loader size="small" />
        <T style={[TYPE.secondary, { color: c['ink-2'] }]} numberOfLines={1}>{V.writing}</T>
        <LevelBars levels={s.levels} frozen testID="voice-level" />
        <TextButton label={V.cancel} onPress={v.cancel} testID="voice-cancel" align="center" />
      </View>
    );
  }
  if (s.phase !== 'recording') return null;
  return (
    <View style={st.speaking}>
      {/* The words as the iPhone hears them, the newest end kept. The Mac may write it down a little differently. */}
      {s.heard ? <T style={[TYPE.meta, st.heard, { color: c['ink-2'] }]} numberOfLines={2} ellipsizeMode="head" cutOk testID="voice-heard">{s.heard}</T> : null}
      <View style={st.row} testID="voice-lane">
      {s.holding ? null : <TextButton label={V.cancel} onPress={v.cancel} testID="voice-cancel" align="center" />}
      <View style={[st.dot, { backgroundColor: c.danger }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
      <T style={[TYPE.secondary, TYPE.num, st.clock, { color: c['foreground-strong'], fontFamily: TYPE.code.fontFamily }]} testID="voice-clock" accessibilityLabel={`${V.recording} ${voiceClock(s.ms)}`}>{voiceClock(s.ms)}</T>
      <LevelBars levels={s.levels} testID="voice-level" />
      {s.holding ? (
        <T style={[TYPE.meta, { color: s.cancelArmed ? c['danger-text'] : c['ink-3'] }]} testID="voice-hint" numberOfLines={2}>{s.cancelArmed ? V.slideCancel : V.holdHint}</T>
      ) : (
        <RoundButton icon="stop" tone="accent" label={V.stop} onPress={() => { stopHaptic(); v.finish(); }} testID="voice-done" />
      )}
      </View>
    </View>
  );
}

const BAR_W = 2.5;
const BAR_GAP = 2.5;
const STEP = BAR_W + BAR_GAP;
const METER_H = SPACE.xl;
/**
 * The level meter: 28 thin rounded bars from the recogniser's real volume, newest at the right. Every new reading the whole row slides one bar to the left on
 * the native driver (so it stays smooth with a busy JS thread); at silence a bar rests as a 2.5 pt dot. Reduce Motion: the bars update with no slide.
 */
function LevelBars({ levels, frozen, testID }: { levels: readonly number[]; frozen?: boolean; testID: string }) {
  const { c } = useTheme();
  const reduce = useReduceMotion();
  const slide = useRef(new Animated.Value(0)).current;
  const count = levels.length;
  useEffect(() => {
    if (frozen || reduce) { slide.setValue(-STEP); return; }
    slide.setValue(0);
    Animated.timing(slide, { toValue: -STEP, duration: 100, easing: Easing.linear, useNativeDriver: true }).start();
  }, [count, frozen, reduce, slide]);
  // 29 slots: the oldest slides out at the left while the newest comes in at the right.
  const shown = Array.from({ length: LEVEL_BARS + 1 }, (_, i) => levels[levels.length - (LEVEL_BARS + 1) + i] ?? 0);
  return (
    <View style={st.level} testID={testID} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Animated.View style={[st.bars, { transform: [{ translateX: slide }] }]} testID={`${testID}-bars`}>
        {shown.map((l, i) => <View key={i} style={[st.bar, { height: Math.max(BAR_W, Math.min(1, l) * METER_H), backgroundColor: c['ink-2'] }]} />)}
      </Animated.View>
    </View>
  );
}

/** A voice error as one line above the text, with Try again and Dismiss as text buttons. */
export function VoiceNotice({ v }: { v: VoiceNote }) {
  const { c } = useTheme();
  const { st: s } = v;
  // One muted line after a note: who wrote it down.
  if (s.phase === 'idle' && s.wrote) return <T style={[TYPE.meta, { color: c['ink-3'] }]} testID="voice-wrote">{s.wrote === 'mac' ? V.wroteByMac : s.why ? V.fellBack(s.why) : V.wroteOnPhone}</T>;
  if (s.phase !== 'error') return null;
  return (
    <View style={st.noticeRow} testID="voice-lane" accessibilityRole="alert">
      <T style={[TYPE.meta, st.grow, { color: c['danger-text'] }]} testID="voice-error">{s.error}</T>
      {s.canRetry ? <TextButton inline label={V.tryAgain} onPress={v.retry} testID="voice-retry" /> : null}
      <TextButton inline label={V.dismiss} onPress={v.dismiss} testID="voice-dismiss" />
    </View>
  );
}

const st = StyleSheet.create({
  row: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: SPACE.xxl + SPACE.xl, paddingLeft: SPACE.sm },
  grow: { flex: 1 },
  speaking: { flex: 1 },
  heard: { paddingHorizontal: SPACE.sm, paddingTop: SPACE.xs },
  gone: { display: 'none' },
  noticeRow: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, flexWrap: 'wrap' },
  dot: { width: DOT, height: DOT, borderRadius: DOT / 2 },
  clock: { minWidth: SPACE.xl + SPACE.md },
  level: { flex: 1, height: METER_H, overflow: 'hidden', justifyContent: 'center' },
  bars: { position: 'absolute', right: -STEP, flexDirection: 'row', alignItems: 'center', gap: BAR_GAP },
  bar: { width: BAR_W, borderRadius: RADIUS.pill },
});
