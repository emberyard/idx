import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Easing, Modal, PanResponder, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PHONE_CHAT_V2 } from '@idx/protocol/config';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { HAIRLINE, MOTION, RADIUS, SPACE, reduceMotionNow, useReduceMotion, useTheme } from '../theme';

/**
 * IDX-1164 (wave 3, lane K5): the native Sheet on the shared contract (`KIT.Sheet`): `action`, `confirm` and `review` open at the short detent, `tall`
 * at the tall one (a serious request needs the room). `SHEET_SIZES.max` is the tall detent as a share of the screen.
 */
export const SHEET_VARIANTS = ['action', 'confirm', 'review', 'tall'] as const;
export type SheetVariant = (typeof SHEET_VARIANTS)[number];
export const SHEET_SIZES = { max: Math.round(PHONE_V2.sheet.tall * 100) } as const;

/**
 * A bottom sheet: two detents, a drag on the grabber (down closes, up grows), and a scroll inside the cap. It rises from the bottom
 * (a fade with Reduce Motion on); the scrim fades and stays put. `tall` opens at the tall detent (a serious request needs the room).
 */
export function Sheet({ visible, onClose, children, testID, tall: tallProp, hug, variant = 'confirm' }: { visible: boolean; onClose: () => void; children: ReactNode; testID: string; /** Same as `variant="tall"`. */ tall?: boolean; /** Height follows the content, capped at the short detent, so the actions sit at the thumb. */ hug?: boolean; variant?: SheetVariant }) {
  const startTall = !!tallProp || variant === 'tall';
  const { c } = useTheme();
  const reduce = useReduceMotion();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const tall = Math.round(height * PHONE_V2.sheet.tall);
  const mid = Math.round(height * PHONE_V2.sheet.mid);
  const [detent, setDetent] = useState<'mid' | 'tall'>(startTall ? 'tall' : 'mid');
  const drag = useRef(new Animated.Value(0)).current;
  const enter = useRef(new Animated.Value(0)).current;
  const shown = detent === 'tall' ? tall : mid;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const detentRef = useRef(setDetent);
  detentRef.current = setDetent;

  useEffect(() => {
    if (!visible) return;
    setDetent(startTall ? 'tall' : 'mid');
    drag.setValue(0);
    enter.setValue(0);
    // IDX-942: Reduce Motion is read when the sheet opens, not a trigger: its late answer used to restart the sheet's entrance.
    Animated.timing(enter, { toValue: 1, duration: reduceMotionNow() ? MOTION.fast : MOTION.base, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [visible, drag, enter, startTall]);

  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > SPACE.sm && Math.abs(g.dy) > Math.abs(g.dx),
    onPanResponderMove: (_, g) => { drag.setValue(Math.max(-SPACE.xxl, g.dy)); },
    onPanResponderRelease: (_, g) => {
      if (g.dy > PHONE_V2.sheet.dismissDy) { drag.setValue(0); closeRef.current(); return; }
      if (g.dy < -SPACE.xl) detentRef.current('tall');
      else if (g.dy > SPACE.xl) detentRef.current('mid');
      Animated.spring(drag, { toValue: 0, useNativeDriver: true, bounciness: 0 }).start();
    },
  })).current;

  const pad = Math.max(insets.bottom, SPACE.lg);
  const rise = reduce ? 0 : shown;
  const translateY = Animated.add(drag, enter.interpolate({ inputRange: [0, 1], outputRange: [rise, 0] }));
  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={onClose}>
      <View style={st.fill}>
        <Animated.View style={[StyleSheet.absoluteFill, { opacity: enter }]}>
          <Pressable accessibilityRole="button" accessibilityLabel={PHONE_CHAT_V2.copy.close} style={[st.scrim, { backgroundColor: c.scrim }]} onPress={onClose} testID={`${testID}-scrim`} />
        </Animated.View>
        <Animated.View style={[st.sheet, { backgroundColor: c.background, borderColor: c.separator, maxHeight: hug ? mid : tall, height: hug ? undefined : shown, opacity: reduce ? enter : 1, transform: [{ translateY }] }]} testID={testID} accessibilityViewIsModal>
          <View style={st.grabHit} testID={`${testID}-grab`} {...pan.panHandlers}>
            <View style={[st.grab, { backgroundColor: c['subtle-foreground'] }]} />
          </View>
          <ScrollView style={st.scroll} contentContainerStyle={{ paddingBottom: pad, gap: SPACE.md }} keyboardShouldPersistTaps="handled" testID={`${testID}-scroll`}>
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
  grab: { width: SPACE.xl + SPACE.md, height: SPACE.xs + HAIRLINE, borderRadius: SPACE.xs / 2, opacity: 0.5 },
  scroll: { flexGrow: 0 },
});
