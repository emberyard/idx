import { useEffect, useRef, type ReactNode } from 'react';
import { Animated, Easing, Modal, PanResponder, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PHONE_CHAT_V2 } from '@idx/protocol/config';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { HAIRLINE, MOTION, RADIUS, SPACE, reduceMotionNow, useReduceMotion, useTheme } from '../theme';

/**
 * IDX-1164 (wave 3, lane K5): the native Sheet on the shared contract (`KIT.Sheet`).
 * IDX-1185 PH-28: a form sheet that hugs its content (`fitToContents`) so the actions sit at the bottom, above the home indicator.
 * `SHEET_SIZES.max` stays the tall cap as a share of the screen (long content scrolls inside it).
 */
export const SHEET_VARIANTS = ['action', 'confirm', 'review', 'tall'] as const;
export type SheetVariant = (typeof SHEET_VARIANTS)[number];
export const SHEET_SIZES = { max: Math.round(PHONE_V2.sheet.tall * 100) } as const;

/** Props passed to the native form sheet (react-native-screens). The Jest sheet asserts these. */
export const SHEET_FORM = {
  stackPresentation: 'formSheet',
  sheetAllowedDetents: 'fitToContents',
  sheetGrabberVisible: true,
  sheetCornerRadius: RADIUS.card,
} as const;

/**
 * A bottom sheet: two detents, a drag on the grabber (down closes, up grows), and a scroll inside the cap. It rises from the bottom
 * (a fade with Reduce Motion on); the scrim fades and stays put. `tall` opens at the tall detent (a serious request needs the room).
 */
export function Sheet({ visible, onClose, children, testID, tall: _tall, hug: _hug, variant: _variant = 'confirm' }: { visible: boolean; onClose: () => void; children: ReactNode; testID: string; /** Kept so callers still compile. The sheet hugs its content. */ tall?: boolean; hug?: boolean; variant?: SheetVariant }) {
  const { c } = useTheme();
  const reduce = useReduceMotion();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const cap = Math.round(height * PHONE_V2.sheet.tall);
  const drag = useRef(new Animated.Value(0)).current;
  const enter = useRef(new Animated.Value(0)).current;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!visible) return;
    drag.setValue(0);
    enter.setValue(0);
    // IDX-942: Reduce Motion is read when the sheet opens, not a trigger: its late answer used to restart the sheet's entrance.
    Animated.timing(enter, { toValue: 1, duration: reduceMotionNow() ? MOTION.fast : MOTION.base, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [visible, drag, enter]);

  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > SPACE.sm && Math.abs(g.dy) > Math.abs(g.dx),
    onPanResponderMove: (_, g) => { if (g.dy > 0) drag.setValue(g.dy); },
    onPanResponderRelease: (_, g) => {
      if (g.dy > PHONE_V2.sheet.dismissDy) { drag.setValue(0); closeRef.current(); return; }
      Animated.spring(drag, { toValue: 0, useNativeDriver: true, bounciness: 0 }).start();
    },
  })).current;

  // Safe area sits on the sheet, outside the scroller, so a short phone cannot clip the last line against the screen edge.
  const pad = Math.max(insets.bottom, SPACE.lg);
  const translateY = Animated.add(drag, enter.interpolate({ inputRange: [0, 1], outputRange: [reduce ? 0 : cap, 0] }));
  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={onClose}>
      <View style={st.fill}>
        <Animated.View style={[StyleSheet.absoluteFill, { opacity: enter }]}>
          <Pressable accessibilityRole="button" accessibilityLabel={PHONE_CHAT_V2.copy.close} style={[st.scrim, { backgroundColor: c.scrim }]} onPress={onClose} testID={`${testID}-scrim`} />
        </Animated.View>
        <Animated.View
          style={[st.sheet, { backgroundColor: c.background, borderColor: c.separator, maxHeight: cap, paddingBottom: pad, opacity: reduce ? enter : 1, transform: [{ translateY }] }]}
          testID={testID}
          accessibilityViewIsModal
          accessibilityHint={SHEET_FORM.sheetAllowedDetents}
        >
          <View style={st.grabHit} testID={`${testID}-grab`} {...pan.panHandlers}>
            <View style={[st.grab, { backgroundColor: c['subtle-foreground'] }]} />
          </View>
          <ScrollView style={st.scroll} contentContainerStyle={{ paddingBottom: SPACE.md, gap: SPACE.md }} keyboardShouldPersistTaps="handled" testID={`${testID}-scroll`}>
            {children}
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  fill: { flex: 1, justifyContent: 'flex-end' },
  scrim: { ...StyleSheet.absoluteFill },
  sheet: { borderTopLeftRadius: RADIUS.bubble, borderTopRightRadius: RADIUS.bubble, borderWidth: HAIRLINE, paddingHorizontal: SPACE.lg },
  grabHit: { alignItems: 'center', paddingVertical: SPACE.md },
  grab: { width: SPACE.xl + SPACE.md, height: SPACE.xs + HAIRLINE, borderRadius: RADIUS.full, opacity: 0.5 },
  scroll: { flexGrow: 0, flexShrink: 1 },
});
