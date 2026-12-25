import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet } from 'react-native';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import { CHROME_SCALE, HIT, MOTION, SEMIBOLD, SPACE, TYPE, liftStyle, useReduceMotion, useTheme } from '../theme';
import { Icon, Press, T, TopLight } from '../kit';
import { ProbeLayer, useOwnLayer, useProbe } from '../probe';
import { useKeyboardUp } from '../ui';

const C = PHONE_CHAT.copy;

/**
 * Ticket 1899: the way back to the end of a chat. A round button with an arrow while the reader is further up; once something new came in below, it
 * says so ("↓ New"). It fades and leaves the tree when it is gone, so nothing invisible can be touched.
 */
export function JumpNew({ visible: away, fresh, onPress }: { visible: boolean; /** Something arrived below since the reader left the end. */ fresh: boolean; onPress: () => void }) {
  const { c, name } = useTheme();
  // While he types it steps aside: the thread is short then.
  const typing = useKeyboardUp();
  const visible = away && !typing;
  const reduce = useReduceMotion();
  const o = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const [mounted, setMounted] = useState(visible);
  const label = fresh ? C.toNew : C.toEnd;
  const probe = useProbe('chrome', 'jump-latest-float', label, { strict: true });
  const layer = useOwnLayer('jump-latest-float');
  useEffect(() => {
    if (visible) setMounted(true);
    Animated.timing(o, { toValue: visible ? 1 : 0, duration: reduce ? 0 : MOTION.fast, easing: Easing.out(Easing.cubic), useNativeDriver: true })
      .start(({ finished }) => { if (finished && !visible) setMounted(false); });
  }, [visible, o, reduce]);
  if (!mounted) return null;
  return (
    <Animated.View ref={probe} pointerEvents="box-none" style={[st.wrap, { opacity: o }]}><ProbeLayer.Provider value={layer}>
      <Press label={label} onPress={onPress} testID="jump-latest" hitSlop={SPACE.xs} style={[st.pill, liftStyle(c, name, 'lift'), fresh ? st.words : null]}>
        <TopLight radius={HIT / 2} />
        <Icon name="arrow-down" color={c['foreground-strong']} size={SPACE.lg + SPACE.xs / 2} />
        {fresh ? <T style={[TYPE.secondary, SEMIBOLD, { color: c['foreground-strong'] }]} maxFontSizeMultiplier={CHROME_SCALE} testID="jump-new">{C.newBelow}</T> : null}
      </Press>
    </ProbeLayer.Provider></Animated.View>
  );
}

const st = StyleSheet.create({
  /** A row of its own under the thread: it covers no text. */
  wrap: { alignItems: 'center', paddingVertical: SPACE.xs },
  pill: { minWidth: HIT, minHeight: HIT, borderRadius: HIT / 2, flexDirection: 'row', gap: SPACE.sm, alignItems: 'center', justifyContent: 'center' },
  words: { paddingLeft: SPACE.md, paddingRight: SPACE.lg },
});
