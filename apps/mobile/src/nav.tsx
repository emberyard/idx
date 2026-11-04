import { useEffect, useRef, type ReactNode } from 'react';
import { Animated, Easing, PanResponder, View } from 'react-native';
import { back, useApp } from './store';
import { MOTION, SPACE, reduceMotionNow, useReduceMotion } from './theme';

function routeKey(name: string, id?: string): string {
  return id ? `${name}:${id}` : name;
}

/**
 * Push and pop for the phone's own stack (no extra native navigator). A new screen slides in from the right (a short cross-fade
 * with Reduce Motion on). A drag that starts at the left edge and moves right goes back to the screen underneath.
 */
export function NavFrame({ children }: { children: ReactNode }) {
  const route = useApp((s) => s.route);
  const depth = useApp((s) => s.history.length);
  const reduce = useReduceMotion();
  const x = useRef(new Animated.Value(0)).current;
  const fade = useRef(new Animated.Value(1)).current;
  const depthRef = useRef(depth);
  const key = routeKey(route.name, 'id' in route ? route.id : undefined);

  // IDX-942: the screen moves only on a real push or pop, never on the first screen at launch, and never again when the Reduce Motion
  // answer arrives (read when the screen changes, not as a trigger: it used to replay the slide as a fade).
  const firstScreen = useRef(true);
  useEffect(() => {
    const dir = depth >= depthRef.current ? 1 : -1;
    depthRef.current = depth;
    if (firstScreen.current) { firstScreen.current = false; return; }
    if (reduceMotionNow()) {
      x.setValue(0);
      fade.setValue(0.4);
      Animated.timing(fade, { toValue: 1, duration: MOTION.fast, useNativeDriver: true }).start();
      return;
    }
    x.setValue(dir * (SPACE.xxl * 4));
    Animated.timing(x, { toValue: 0, duration: MOTION.base, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [key, depth, x, fade]);

  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => depthRef.current > 0 && g.x0 < SPACE.xl && g.dx > SPACE.sm && Math.abs(g.dx) > Math.abs(g.dy),
    onPanResponderMove: (_, g) => { if (g.dx > 0 && !reduceMotionNow()) x.setValue(g.dx); },
    onPanResponderRelease: (_, g) => {
      if (g.dx > SPACE.xxl * 2) back();
      else Animated.spring(x, { toValue: 0, useNativeDriver: true, bounciness: 0 }).start();
    },
  })).current;

  return (
    <Animated.View style={{ flex: 1, opacity: fade, transform: [{ translateX: x }] }} {...pan.panHandlers} testID="nav-frame">
      <View style={{ flex: 1 }}>{children}</View>
    </Animated.View>
  );
}
