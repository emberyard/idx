import { useEffect, useRef, type ReactNode } from 'react';
import { Animated, PanResponder, View } from 'react-native';
import { back, useApp } from './store';
import { SPACE } from './theme';

function routeKey(name: string, id?: string): string {
  return id ? `${name}:${id}` : name;
}

/**
 * Push and pop for the phone's own stack (no extra native navigator). A new screen slides in from the right.
 * A drag that starts at the left edge and moves right goes back to the screen underneath.
 */
export function NavFrame({ children }: { children: ReactNode }) {
  const route = useApp((s) => s.route);
  const depth = useApp((s) => s.history.length);
  const x = useRef(new Animated.Value(0)).current;
  const depthRef = useRef(depth);
  const key = routeKey(route.name, 'id' in route ? route.id : undefined);

  useEffect(() => {
    const dir = depth >= depthRef.current ? 1 : -1;
    depthRef.current = depth;
    x.setValue(dir * (SPACE.xxl * 4));
    Animated.timing(x, { toValue: 0, duration: 280, useNativeDriver: true }).start();
  }, [key, depth, x]);

  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => depthRef.current > 0 && g.x0 < SPACE.xl && g.dx > SPACE.sm && Math.abs(g.dx) > Math.abs(g.dy),
    onPanResponderMove: (_, g) => { if (g.dx > 0) x.setValue(g.dx); },
    onPanResponderRelease: (_, g) => {
      if (g.dx > SPACE.xxl * 2) back();
      else Animated.spring(x, { toValue: 0, useNativeDriver: true, bounciness: 0 }).start();
    },
  })).current;

  return (
    <Animated.View style={{ flex: 1, transform: [{ translateX: x }] }} {...pan.panHandlers} testID="nav-frame">
      <View style={{ flex: 1 }}>{children}</View>
    </Animated.View>
  );
}
