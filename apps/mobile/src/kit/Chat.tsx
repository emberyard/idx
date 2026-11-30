import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { Animated, Easing, StyleSheet } from 'react-native';
import { HIT, MOTION, SPACE, liftStyle, useReduceMotion, useTheme } from '../theme';
import { Icon, type IconName } from './base';
import { Press } from './Press';
import { TopLight } from './Surfaces';
import { ProbeLayer, useOwnLayer, useProbe } from '../probe';

/**
 * Phone v2 chat parts (spec MOBILE-V2-SPEC 3.2 and 3.3): the 32 pt round control of the message box and the jump-to-latest button.
 * Both draw small and take a 44 pt target.
 */
export const ROUND_PT = HIT;
const SLOP = (HIT - ROUND_PT) / 2;

export type RoundTone = 'quiet' | 'accent' | 'hot';

/** A round 32 pt control with a 44 pt touch area: attach and mic are `quiet`, Send and Done are `accent`, a recording mic is `hot`. */
export function RoundButton({ icon, label, onPress, testID, tone = 'quiet', disabled, size = SPACE.lg + SPACE.xs, ...rest }: {
  icon: IconName; label: string; onPress: () => void; testID: string; tone?: RoundTone; disabled?: boolean; size?: number;
} & Omit<ComponentProps<typeof Press>, 'children' | 'style' | 'testID' | 'onPress' | 'label' | 'disabled'>) {
  const { c } = useTheme();
  // IDX-1113 look pass: round glass buttons (white 8%); Send is the ink one.
  const fill = tone === 'accent' ? c.accent : tone === 'hot' ? c['danger-surface'] : c.fill;
  const ink = tone === 'accent' ? c['on-accent'] : tone === 'hot' ? c['danger-text'] : c['ink-2'];
  return (
    <Press {...rest} label={label} onPress={onPress} testID={testID} disabled={disabled} hitSlop={SLOP} style={[st.round, { backgroundColor: fill, opacity: disabled ? 0.38 : 1 }]}>
      <Icon name={icon} color={ink} size={size} />
    </Press>
  );
}

/**
 * Jump to latest: a 40 pt raised round button with a down arrow, bottom right. It fades in and out in 160 ms (no motion with Reduce Motion)
 * and leaves the tree once it is gone, so nothing invisible can be touched.
 */
export function JumpButton({ visible, label, onPress, bottom, testID = 'jump-latest' }: { visible: boolean; label: string; onPress: () => void; bottom: number; testID?: string }) {
  const { c, name } = useTheme();
  const reduce = useReduceMotion();
  const o = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const [mounted, setMounted] = useState(visible);
  const probe = useProbe('chrome', `${testID}-float`, label, { strict: true });
  const layer = useOwnLayer(`${testID}-float`);
  useEffect(() => {
    if (visible) setMounted(true);
    Animated.timing(o, { toValue: visible ? 1 : 0, duration: reduce ? 0 : MOTION.fast, easing: Easing.out(Easing.cubic), useNativeDriver: true })
      .start(({ finished }) => { if (finished && !visible) setMounted(false); });
  }, [visible, o, reduce]);
  if (!mounted) return null;
  return (
    <Animated.View ref={probe} pointerEvents="box-none" style={[st.jumpWrap, { bottom, opacity: o }]}><ProbeLayer.Provider value={layer}>
      <Press label={label} onPress={onPress} testID={testID} hitSlop={SPACE.xs} style={[st.jump, liftStyle(c, name, 'lift')]}>
        <TopLight radius={SPACE.xxl} />
        <Icon name="arrow-down" color={c['foreground-strong']} size={SPACE.lg + SPACE.xs} />
      </Press>
    </ProbeLayer.Provider></Animated.View>
  );
}

const st = StyleSheet.create({
  round: { width: ROUND_PT, height: ROUND_PT, borderRadius: ROUND_PT / 2, alignItems: 'center', justifyContent: 'center' },
  jumpWrap: { position: 'absolute', right: SPACE.lg, alignItems: 'flex-end' },
  jump: { width: SPACE.xxl + SPACE.xs * 2, height: SPACE.xxl + SPACE.xs * 2, borderRadius: SPACE.xxl, alignItems: 'center', justifyContent: 'center' },
});
