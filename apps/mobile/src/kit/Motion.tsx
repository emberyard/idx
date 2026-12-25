import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, type StyleProp, type ViewStyle } from 'react-native';
import { EASE, MOTION, RISE, useReduceMotion } from '../theme';

/**
 * Motion primitives. Nothing animates that is not reporting a change: a new row or streamed text arrives, a control is pressed.
 * Both run on the native driver (no JS frame per tick) and both fall back to a plain cross-fade with Reduce Motion on.
 */
/** A new message row or a streamed chunk: it fades in and rises into place. The same time, curve and distance as on the Mac. */
export const ENTER = { ms: MOTION.base, rise: RISE } as const;
/** A pressed control: scale .98 and a dip in opacity. */
export const PRESS = { ms: MOTION.quick, scale: 0.98, opacity: 0.7 } as const;

/**
 * Wrap a row that has just arrived. `animate` false (rows that were already on screen when the chat opened, or history loaded above) renders
 * the row at rest with no animation, so scrolling back never replays it. Reduce Motion: opacity only, no rise.
 */
export function EnterFade({ children, animate = true, style, testID }: { children: ReactNode; animate?: boolean; style?: StyleProp<ViewStyle>; testID?: string }) {
  const reduce = useReduceMotion();
  // Decided once at mount: a row that mounts at rest never animates later.
  const [play] = useState(animate);
  const p = useRef(new Animated.Value(play ? 0 : 1)).current;
  useEffect(() => {
    if (!play) return;
    Animated.timing(p, { toValue: 1, duration: ENTER.ms, easing: EASE.arrive, useNativeDriver: true }).start();
  }, [play, p]);
  const rise = reduce ? [] : [{ translateY: p.interpolate({ inputRange: [0, 1], outputRange: [ENTER.rise, 0] }) }];
  return <Animated.View testID={testID} style={[style, { opacity: p, transform: rise }]}>{children}</Animated.View>;
}

/** Press feedback for a control: returns the animated style and the two handlers. Scale is skipped with Reduce Motion; the opacity dip stays. */
export function usePressFx(): { style: { opacity: Animated.AnimatedInterpolation<number>; transform: { scale: Animated.AnimatedInterpolation<number> }[] }; onPressIn: () => void; onPressOut: () => void } {
  const reduce = useReduceMotion();
  const v = useRef(new Animated.Value(0)).current;
  const to = (n: number) => Animated.timing(v, { toValue: n, duration: PRESS.ms, easing: EASE.arrive, useNativeDriver: true }).start();
  return {
    style: {
      opacity: v.interpolate({ inputRange: [0, 1], outputRange: [1, PRESS.opacity] }),
      transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [1, reduce ? 1 : PRESS.scale] }) }],
    },
    onPressIn: () => to(1),
    onPressOut: () => to(0),
  };
}
