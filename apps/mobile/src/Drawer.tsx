import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Animated, Easing, PanResponder, StyleSheet, useWindowDimensions, View } from 'react-native';
import type { Connection } from '@idx/phone-core';
import { closeDrawer, openDrawer, useApp } from './store';
import { MOTION, SPACE, shadowFor, useReduceMotion, useTheme } from './theme';
import { GlassButton, Press } from './kit';
import { InboxV2 } from './screens/InboxV2';
import { ProbeLayer, useProbe } from './probe';

/**
 * IDX-1113: the chat list is a drawer. It slides in from the left over the home or chat screen (round menu button, or a swipe from the left edge on
 * home), about 86% of the width (360 pt at most); the screen behind dims and moves a little. Closes by a tap on the dimmed screen, a swipe left, or
 * choosing a row. Everything moves on the native driver. No navigation library is added: the stack stays, the drawer is one overlay above it.
 */
export const DRAWER_MAX = 360;
const SHIFT = 22;
const EDGE = 22;

export const drawerWidth = (screen: number): number => Math.min(DRAWER_MAX, Math.round(screen * 0.86));

export function DrawerHost({ conn, children }: { conn: Connection; children: ReactNode }) {
  const probe = useProbe('chrome', 'drawer', 'menu', { modal: true, container: true });
  const { c, name } = useTheme();
  const reduce = useReduceMotion();
  const open = useApp((s) => s.drawerOpen);
  const route = useApp((s) => s.route);
  const { width } = useWindowDimensions();
  const panelW = drawerWidth(width);
  const progress = useRef(new Animated.Value(0)).current;
  const [shown, setShown] = useState(open);
  const openRef = useRef(open);
  openRef.current = open;
  const home = route.name === 'inbox';

  const settle = (to: 0 | 1) => {
    Animated.timing(progress, { toValue: to, duration: reduce ? 0 : MOTION.base, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start(({ finished }) => { if (finished && to === 0 && !openRef.current) setShown(false); });
  };
  useEffect(() => { if (open) { setShown(true); settle(1); } else settle(0); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  // Choosing a screen (or a link landing in a chat) closes the drawer.
  const lastRoute = useRef(route);
  useEffect(() => { if (lastRoute.current !== route) { lastRoute.current = route; closeDrawer(); } }, [route]);

  const edge = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_e, g) => g.dx > 6 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
    onPanResponderGrant: () => setShown(true),
    onPanResponderMove: (_e, g) => progress.setValue(Math.max(0, Math.min(1, g.dx / panelW))),
    onPanResponderRelease: (_e, g) => { if (g.dx / panelW > 0.3 || g.vx > 0.5) openDrawer(); else settle(0); },
    onPanResponderTerminate: () => settle(openRef.current ? 1 : 0),
  }), [panelW]); // eslint-disable-line react-hooks/exhaustive-deps
  const sweep = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_e, g) => g.dx < -8 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
    onPanResponderMove: (_e, g) => progress.setValue(Math.max(0, Math.min(1, 1 + g.dx / panelW))),
    onPanResponderRelease: (_e, g) => { if (g.dx / panelW < -0.3 || g.vx < -0.5) closeDrawer(); else settle(1); },
    onPanResponderTerminate: () => settle(1),
  }), [panelW]); // eslint-disable-line react-hooks/exhaustive-deps

  const slide = progress.interpolate({ inputRange: [0, 1], outputRange: [-panelW, 0] });
  const shift = progress.interpolate({ inputRange: [0, 1], outputRange: [0, SHIFT] });
  return (
    <View style={st.root} testID="drawer-host">
      <Animated.View style={[st.fill, { transform: [{ translateX: shift }] }]}>{children}</Animated.View>
      {home && !open ? <View style={st.edge} {...edge.panHandlers} testID="drawer-edge" /> : null}
      {shown ? (
        <>
          <Animated.View style={[st.fill, st.scrim, { backgroundColor: c.scrim, opacity: progress }]} pointerEvents={open ? 'auto' : 'none'}>
            <Press style={st.fill} onPress={closeDrawer} label="Close menu" hitSlop={0} testID="drawer-scrim"><View style={st.fill} /></Press>
          </Animated.View>
          <Animated.View ref={probe} {...sweep.panHandlers} testID="drawer" style={[st.panel, shadowFor(name, 'lift'), { width: panelW, backgroundColor: c.background, borderRightColor: c.hairline, transform: [{ translateX: slide }] }]}>
            <ProbeLayer.Provider value="drawer"><InboxV2 conn={conn} /></ProbeLayer.Provider>
          </Animated.View>
        </>
      ) : null}
    </View>
  );
}

/** The round glass menu button at the top-left of home and of a chat: opens the drawer. */
export function DrawerButton() {
  return <GlassButton name="menu" label="Chats and menu" onPress={openDrawer} testID="drawer-open" />;
}

const st = StyleSheet.create({
  root: { flex: 1 },
  fill: { flex: 1 },
  scrim: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  edge: { position: 'absolute', top: 0, bottom: 0, left: 0, width: EDGE },
  panel: { position: 'absolute', top: 0, bottom: 0, left: 0, borderRightWidth: StyleSheet.hairlineWidth, paddingLeft: SPACE.xs * 0 },
});
