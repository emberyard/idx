import { useMemo, useRef } from 'react';
import { Animated, PanResponder, StyleSheet, View } from 'react-native';
import { swipeDecision } from '@idx/phone-core';
import { denyHaptic, holdStartHaptic } from './haptic';
import { T } from './kit';
import { reduceMotionNow, SPACE, TYPE, useTheme } from './theme';

const SWIPE_PX = SPACE.xxl * 2;
/** A released row settles back quickly and without a bounce (the system list feel), not the default springy overshoot. */
const SWIPE_SPEED = 20;

type SwipeAction = { word: string; run: () => void };

/**
 * A row that moves sideways. Right and left each take an action (or none). Ticket 2010: one direction means one kind of thing on every list:
 * right passes a row on (Skip, Done), left puts the chat away for later. Nothing that sends an answer or ends a chat is on a swipe. The words only show while the row is moving; a tick marks the moment the
 * action is within reach and another confirms it. The action decides what is safe: a swipe here never sends an allow by itself (see `needsSwipeRight`).
 * VoiceOver cannot swipe a row: the row's menu has the same actions, and each entry is a custom action on it.
 */
export function Swipe({ right, left, children }: { right?: SwipeAction | undefined; left?: SwipeAction | undefined; children: React.ReactNode }) {
  // Let go: the row goes back to its place, or is simply there with Reduce Motion.
  const settle = (v: Animated.Value) => { if (reduceMotionNow()) v.setValue(0); else Animated.spring(v, { toValue: 0, useNativeDriver: true, bounciness: 0, speed: SWIPE_SPEED }).start(); };
  const onRight = useRef(right);
  onRight.current = right;
  const onLeft = useRef(left);
  onLeft.current = left;
  const x = useRef(new Animated.Value(0)).current;
  const armedTick = useRef(false);
  const canRight = !!right;
  const canLeft = !!left;
  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) > SPACE.md && Math.abs(g.dx) > Math.abs(g.dy) * 2 && (g.dx > 0 ? canRight : canLeft),
    onPanResponderMove: (_e, g) => {
      x.setValue(g.dx > 0 ? (canRight ? g.dx : 0) : (canLeft ? g.dx : 0));
      const past = Math.abs(g.dx) >= SWIPE_PX;
      if (past && !armedTick.current) holdStartHaptic();
      armedTick.current = past;
    },
    onPanResponderRelease: (_e, g) => {
      armedTick.current = false;
      const goRight = canRight && swipeDecision(g.dx, SWIPE_PX) === 'later';
      const goLeft = canLeft && swipeDecision(-g.dx, SWIPE_PX) === 'later';
      settle(x);
      if (goRight) { denyHaptic(); onRight.current?.run(); } else if (goLeft) { denyHaptic(); onLeft.current?.run(); }
    },
    onPanResponderTerminate: () => { armedTick.current = false; settle(x); },
  }), [x, canRight, canLeft]);
  const { c } = useTheme();
  return (
    <View>
      {right ? (
        <Animated.View style={[st.reveal, { backgroundColor: c.fill, opacity: x.interpolate({ inputRange: [0, SPACE.lg, SWIPE_PX], outputRange: [0, 0.6, 1], extrapolate: 'clamp' }) }]} pointerEvents="none">
          <T style={[TYPE.button, { color: c['foreground-strong'] }]}>{right.word}</T>
        </Animated.View>
      ) : null}
      {left ? (
        <Animated.View style={[st.reveal, st.revealEnd, { backgroundColor: c.fill, opacity: x.interpolate({ inputRange: [-SWIPE_PX, -SPACE.lg, 0], outputRange: [1, 0.6, 0], extrapolate: 'clamp' }) }]} pointerEvents="none">
          <T style={[TYPE.button, { color: c['foreground-strong'] }]}>{left.word}</T>
        </Animated.View>
      ) : null}
      {/* The moving layer paints the page, so the words underneath only show once it has moved. */}
      <Animated.View style={{ transform: [{ translateX: x }], backgroundColor: c.background }} {...pan.panHandlers} testID="swipe-row">{children}</Animated.View>
    </View>
  );
}

const st = StyleSheet.create({
  reveal: { position: 'absolute', left: 0, top: 0, bottom: 0, width: SWIPE_PX + SPACE.lg, justifyContent: 'center', paddingLeft: SPACE.lg },
  revealEnd: { left: undefined, right: 0, paddingLeft: 0, paddingRight: SPACE.lg, alignItems: 'flex-end' },
});
