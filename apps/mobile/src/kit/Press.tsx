import { useState, type ReactNode } from 'react';
import { Pressable, type AccessibilityState, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import { SPACE, TYPE, SEMIBOLD, useTheme } from '../theme';
import { T } from './base';
import { useProbe } from '../probe';

/** Words of a control that removes, stops or refuses: the layout check keeps them apart from the safe ones. */
export const DANGER_WORDS = /^(delete|remove|stop|deny|discard|forget|unpair|archive|reset|cancel run)\b/i;

/**
 * IDX-1164 (wave 3, lane K5): the two small press targets the screens compose. `Press` is the headless one (a role, a pressed state at 60% ink, the same hit
 * slop everywhere, no look of its own): a fold header, a round send mark, a card that opens. `TextButton` is a Button `ghost` drawn as a link (link ink,
 * subhead, 44 pt target): "Show more", "Copy", "Details". Neither adds a variant to the contract; both exist so no screen reaches for `Pressable` itself.
 */
/** Apple's minimum touch target (points). */
const MIN_HIT = 44;
type Slop = { top: number; bottom: number; left: number; right: number };
/**
 * IDX-1354: the touch area of a target drawn smaller than 44 pt: the caller's slop, grown on the short side(s) until the target is 44 pt. Nothing
 * moves on screen; only the area that answers a touch grows.
 */
export function slopFor(size: { w: number; h: number } | null, given: number | Partial<Slop> | null | undefined): Slop {
  const g = typeof given === 'number' ? { top: given, bottom: given, left: given, right: given } : { top: given?.top ?? 0, bottom: given?.bottom ?? 0, left: given?.left ?? 0, right: given?.right ?? 0 };
  if (!size) return g;
  const padY = Math.max(0, (MIN_HIT - size.h) / 2);
  const padX = Math.max(0, (MIN_HIT - size.w) / 2);
  return { top: Math.max(g.top, padY), bottom: Math.max(g.bottom, padY), left: Math.max(g.left, padX), right: Math.max(g.right, padX) };
}

export function Press({ onPress, testID, style, children, role = 'button', label, hint, state, disabled, hitSlop = SPACE.xs, onLayout, ...rest }: Omit<PressableProps, 'style' | 'children' | 'accessibilityRole' | 'accessibilityLabel' | 'accessibilityHint' | 'accessibilityState'> & {
  onPress: () => void; testID: string; style?: StyleProp<ViewStyle>; children: ReactNode; role?: PressableProps['accessibilityRole']; label?: string | undefined; hint?: string | undefined; state?: AccessibilityState;
}) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const slop = slopFor(size, hitSlop as number | Partial<Slop> | null | undefined);
  const probe = useProbe('target', testID, label, { slop, danger: !!label && DANGER_WORDS.test(label) });
  return (
    <Pressable {...rest} ref={probe} accessibilityRole={role} accessibilityLabel={label} accessibilityHint={hint} accessibilityState={{ ...state, disabled: !!disabled }} disabled={disabled} onPress={onPress} testID={testID} hitSlop={slop}
      onLayout={(e) => { const { width: w, height: h } = e.nativeEvent.layout; setSize((cur) => (cur && cur.w === w && cur.h === h ? cur : { w, h })); onLayout?.(e); }}
      style={({ pressed }) => [style, pressed ? { opacity: 0.6 } : null]}>
      {children}
    </Pressable>
  );
}

/** `inline` sits inside a card or a code well: footnote ink, 36 pt tall with 4 pt of slop each side, so the target is still 44 pt. */
export function TextButton({ label, onPress, testID, accessibilityLabel, expanded, disabled, align = 'flex-start', inline, plain }: { label: string; onPress: () => void; testID: string; accessibilityLabel?: string; expanded?: boolean; disabled?: boolean; align?: 'flex-start' | 'center' | 'flex-end'; inline?: boolean; /** Ticket 2038: a link among words: regular weight, 44 by 44. */ plain?: boolean }) {
  const { c } = useTheme();
  return (
    <Press onPress={onPress} testID={testID} label={accessibilityLabel ?? label} state={expanded === undefined ? {} : { expanded }} disabled={disabled} hitSlop={inline ? SPACE.xs : 0}
      style={{ minHeight: inline ? 36 : 44, ...(plain ? { minWidth: 44, alignItems: 'center' as const } : null), justifyContent: 'center', alignSelf: align, opacity: disabled ? 0.38 : 1 }}>
      <T style={[inline ? TYPE.footnote : TYPE.subhead, plain ? null : SEMIBOLD, { color: c.link }]}>{label}</T>
    </Press>
  );
}
