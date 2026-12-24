import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { PHONE_SWIPE } from '@idx/protocol/config-phone-alerts';
import { holdStartHaptic } from '../haptic';
import { CHROME_SCALE, MEDIUM, SPACE, TYPE, useTheme } from '../theme';
import { Icon, T, type IconName } from './base';
import { Press } from './Press';

const S = PHONE_SWIPE;
/** Further than any screen is wide: "never starts in this direction". */
const NEVER = 1e6;

export interface SwipeButton {
  id: string;
  label: string;
  icon?: IconName;
  tone?: 'main' | 'quiet' | 'danger';
  run: () => void;
  /** Runs only when the button itself is pressed, never from a full swipe (Deny). */
  tapOnly?: boolean;
}

/** One row is open at a time, as in Mail. A list calls this when it starts to scroll. */
let closeOpen: (() => void) | null = null;
export function closeOpenSwipeRow(): void {
  closeOpen?.();
}

/**
 * Ticket 1899: a list row that swipes like Mail. A slow drag rests with its buttons showing; past 58 % of the row a release runs the
 * outermost button, with one tick as the finger crosses that line (and none on the way back). `trailing` shows on a drag to the left,
 * `leading` on a drag to the right; the first button of each is the outermost. Undo is the caller's (`useArmedAction`).
 * VoiceOver has the same buttons as custom actions. Needs `GestureHandlerRootView` above it (index.ts).
 */
export function SwipeRow({ leading = [], trailing = [], children, testID }: { leading?: readonly SwipeButton[]; trailing?: readonly SwipeButton[]; children: ReactNode; testID?: string }) {
  const { c } = useTheme();
  const x = useSharedValue(0);
  const from = useSharedValue(0);
  const width = useSharedValue(0);
  const armed = useSharedValue(false);
  const [open, setOpen] = useState(false);
  const latest = useRef({ leading, trailing });
  latest.current = { leading, trailing };

  const settle = useCallback((to: number): void => { x.value = withTiming(to, { duration: S.settleMs, easing: Easing.out(Easing.cubic) }); }, [x]);
  const close = useCallback((): void => { settle(0); armed.value = false; setOpen(false); }, [settle, armed]);
  const rested = useCallback((isOpen: boolean): void => {
    setOpen(isOpen);
    if (isOpen) { if (closeOpen !== close) closeOpen?.(); closeOpen = close; } else if (closeOpen === close) closeOpen = null;
  }, [close]);
  const began = useCallback((): void => { if (closeOpen !== close) closeOpen?.(); }, [close]);
  const fire = useCallback((side: 'leading' | 'trailing'): void => { rested(false); latest.current[side][0]?.run(); }, [rested]);
  useEffect(() => () => { if (closeOpen === close) closeOpen = null; }, [close]);

  const lead = leading.length;
  const trail = trailing.length;
  const leadFull = lead > 0 && !leading[0]!.tapOnly;
  const trailFull = trail > 0 && !trailing[0]!.tapOnly;

  const pan = usePanGesture({
    activeOffsetX: [trail > 0 || open ? -S.startPt : -NEVER, lead > 0 || open ? S.startPt : NEVER],
    failOffsetY: [-S.failPt, S.failPt],
    onActivate: () => {
      'worklet';
      from.value = x.value;
      armed.value = false;
      scheduleOnRN(began);
    },
    onUpdate: (e) => {
      'worklet';
      const raw = from.value + e.translationX;
      const sign = raw < 0 ? -1 : 1;
      const n = raw < 0 ? trail : lead;
      const canFull = raw < 0 ? trailFull : leadFull;
      const far = Math.abs(raw);
      const rest = n * S.buttonPt;
      x.value = sign * (n === 0 ? far * S.resist : !canFull && far > rest ? rest + (far - rest) * S.resist : far);
      const past = canFull && width.value > 0 && far >= width.value * S.fullShare;
      if (past !== armed.value) {
        armed.value = past;
        if (past) scheduleOnRN(holdStartHaptic);
      }
    },
    onDeactivate: (e) => {
      'worklet';
      const at = x.value;
      const sign = at < 0 ? -1 : 1;
      const n = at < 0 ? trail : lead;
      const rest = n * S.buttonPt;
      const ease = { duration: S.settleMs, easing: Easing.out(Easing.cubic) };
      if (armed.value && !e.canceled) {
        armed.value = false;
        x.value = withTiming(0, ease);
        scheduleOnRN(fire, at < 0 ? 'trailing' : 'leading');
        return;
      }
      armed.value = false;
      const speed = e.velocityX * sign;
      const stay = n > 0 && !e.canceled && (speed > S.flickPtPerSec || (speed > -S.flickPtPerSec && Math.abs(at) >= rest * S.restShare));
      x.value = withTiming(stay ? sign * rest : 0, ease);
      scheduleOnRN(rested, stay);
    },
  });

  const moving = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  // A button on both sides is one VoiceOver action.
  const actions = [...new Map([...leading, ...trailing].map((b) => [b.id, b])).values()];
  const press = (b: SwipeButton): void => { close(); rested(false); b.run(); };
  return (
    <View style={st.clip} testID={testID} onLayout={(e) => { width.value = e.nativeEvent.layout.width; }}>
      {lead > 0 ? <Panel side="leading" buttons={leading} x={x} armed={armed} open={open} onPress={press} /> : null}
      {trail > 0 ? <Panel side="trailing" buttons={trailing} x={x} armed={armed} open={open} onPress={press} /> : null}
      <GestureDetector gesture={pan}>
        {/* The moving layer paints the page, so the buttons show only where it has moved away. */}
        <Animated.View style={[{ backgroundColor: c.background }, moving]} accessibilityActions={actions.map((b) => ({ name: b.id, label: b.label }))}
          onAccessibilityAction={(e) => { actions.find((b) => b.id === e.nativeEvent.actionName)?.run(); }}>
          {children}
          {/* An open row closes on a tap; it does not open the chat. */}
          {open ? <Press testID={`${testID ?? 'swipe-row'}-close`} onPress={() => { close(); rested(false); }} style={StyleSheet.absoluteFill} hitSlop={0}>{null}</Press> : null}
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

/** The buttons of one side: as wide as the row has moved, shared equally. Once armed, the outermost takes all of it. */
function Panel({ side, buttons, x, armed, open, onPress }: { side: 'leading' | 'trailing'; buttons: readonly SwipeButton[]; x: SharedValue<number>; armed: SharedValue<boolean>; open: boolean; onPress: (b: SwipeButton) => void }) {
  const left = side === 'leading';
  const box = useAnimatedStyle(() => ({ width: Math.max(0, left ? x.value : -x.value) }));
  const inner = useAnimatedStyle(() => ({ flexGrow: withTiming(armed.value ? 0 : 1, { duration: S.settleMs / 2 }) }));
  return (
    <Animated.View style={[st.panel, left ? st.left : st.right, box]} pointerEvents={open ? 'auto' : 'none'} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {buttons.map((b, i) => (i === 0
        ? <View key={b.id} style={[st.cell, st.outer]}><Face b={b} onPress={onPress} /></View>
        : <Animated.View key={b.id} style={[st.cell, inner]}><Face b={b} onPress={onPress} /></Animated.View>))}
    </Animated.View>
  );
}

function Face({ b, onPress }: { b: SwipeButton; onPress: (b: SwipeButton) => void }) {
  const { c } = useTheme();
  const ink = b.tone === 'main' ? c['on-accent'] : b.tone === 'danger' ? c['danger-text'] : c['foreground-strong'];
  return (
    <Press testID={`swipe-${b.id}`} label={b.label} onPress={() => onPress(b)} hitSlop={0} style={[st.face, { backgroundColor: b.tone === 'main' ? c.accent : c.fill }]}>
      {/* A fixed width, so the word does not wrap or squeeze while the button is still opening. */}
      <View style={st.word}>
        {b.icon ? <Icon name={b.icon} color={ink} size={SPACE.xl} /> : null}
        <T style={[TYPE.meta, MEDIUM, st.center, { color: ink }]} numberOfLines={2} maxFontSizeMultiplier={CHROME_SCALE}>{b.label}</T>
      </View>
    </Press>
  );
}

const st = StyleSheet.create({
  clip: { overflow: 'hidden' },
  panel: { position: 'absolute', top: 0, bottom: 0, overflow: 'hidden' },
  left: { left: 0, flexDirection: 'row' },
  right: { right: 0, flexDirection: 'row-reverse' },
  cell: { flexBasis: 0, flexShrink: 1, overflow: 'hidden' },
  outer: { flexGrow: 1 },
  face: { flex: 1, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  word: { width: S.buttonPt, alignItems: 'center', justifyContent: 'center', gap: SPACE.xs, paddingHorizontal: SPACE.xs },
  center: { textAlign: 'center' },
});
