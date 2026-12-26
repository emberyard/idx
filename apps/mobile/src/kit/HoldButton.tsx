import { useEffect, useRef, useState } from 'react';
import { Alert, Animated, Easing, Pressable, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { WORDS } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_GRID } from '@idx/tokens';
import { holdCancelHaptic, holdStartHaptic } from '../haptic';
import { T } from './base';
import { useProbe } from '../probe';
import { HAIRLINE, RADIUS, SPACE, TYPE, useTheme } from '../theme';

/**
 * Ticket 2039: Allow for a high risk: press and hold for `PHONE_NATIVE.holdMs`. Letting go early, sliding off, the button going off or the sheet
 * closing sends nothing, and a tap does nothing. VoiceOver and the like cannot hold: for them activating it opens a second question.
 * `what` is what is allowed, named in that question.
 */
export function HoldButton({ onDone, disabled, what, testID, style }: { onDone: () => void; disabled: boolean; what: string; testID: string; style?: StyleProp<ViewStyle> }) {
  const { c } = useTheme();
  const fill = useRef(new Animated.Value(0)).current;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const frame = useRef<number | null>(null);
  const held = useRef(false);
  const [holding, setHolding] = useState(false);
  // What the button does and whether it may, as they are when the time is up.
  const now = useRef({ onDone, disabled });
  now.current = { onDone, disabled };
  const stop = (): void => {
    if (timer.current) clearTimeout(timer.current);
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    timer.current = null;
    frame.current = null;
    held.current = false;
    fill.stopAnimation();
    fill.setValue(0);
    setHolding(false);
  };
  const stopNow = useRef(stop);
  stopNow.current = stop;
  useEffect(() => { if (disabled && held.current) stopNow.current(); }, [disabled]);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    held.current = false;
  }, []);
  const start = (): void => {
    if (now.current.disabled || held.current) return;
    held.current = true;
    setHolding(true);
    holdStartHaptic();
    Animated.timing(fill, { toValue: 1, duration: PHONE_NATIVE.holdMs, easing: Easing.linear, useNativeDriver: true }).start();
    timer.current = setTimeout(() => {
      timer.current = null;
      // One frame later: a finger lifted while the app was busy is heard first, and then nothing is sent.
      frame.current = requestAnimationFrame(() => {
        frame.current = null;
        if (!held.current || now.current.disabled) return;
        stop();
        now.current.onDone();
      });
    }, PHONE_NATIVE.holdMs);
  };
  const letGo = (): void => {
    if (!held.current) return;
    stop();
    holdCancelHaptic();
  };
  const ask = (): void => {
    if (now.current.disabled) return;
    Alert.alert(WORDS.request.confirm, what, [
      { text: WORDS.always.cancel, style: 'cancel' },
      { text: WORDS.request.allow, onPress: () => { if (!now.current.disabled) now.current.onDone(); } },
    ]);
  };
  const probe = useProbe('target', testID, WORDS.request.hold);
  return (
    <Pressable ref={probe} testID={testID} disabled={disabled} onPressIn={start} onPressOut={letGo} onAccessibilityTap={ask}
      accessibilityRole="button" accessibilityLabel={`${WORDS.request.hold}: ${what}`} accessibilityState={{ disabled, busy: holding }}
      style={[st.btn, disabled ? { borderWidth: HAIRLINE, borderColor: c['field-border'] } : { backgroundColor: c.fill }, style]}>
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, st.fill, { backgroundColor: c.fill, transform: [{ scaleX: fill }] }]} />
      <T style={[TYPE.button, st.label, { color: disabled ? c['ink-2'] : c['foreground-strong'] }]}>{WORDS.request.hold}</T>
    </Pressable>
  );
}

const st = StyleSheet.create({
  btn: { minHeight: PHONE_GRID.buttonTall, paddingHorizontal: SPACE.md, paddingVertical: SPACE.sm, borderRadius: RADIUS.button, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  fill: { transformOrigin: 'left' },
  label: { textAlign: 'center' },
});
