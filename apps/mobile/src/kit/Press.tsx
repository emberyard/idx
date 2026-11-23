import type { ReactNode } from 'react';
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
export function Press({ onPress, testID, style, children, role = 'button', label, hint, state, disabled, hitSlop = SPACE.xs, ...rest }: Omit<PressableProps, 'style' | 'children' | 'accessibilityRole' | 'accessibilityLabel' | 'accessibilityHint' | 'accessibilityState'> & {
  onPress: () => void; testID: string; style?: StyleProp<ViewStyle>; children: ReactNode; role?: PressableProps['accessibilityRole']; label?: string | undefined; hint?: string | undefined; state?: AccessibilityState;
}) {
  const probe = useProbe('target', testID, label, { slop: hitSlop, danger: !!label && DANGER_WORDS.test(label) });
  return (
    <Pressable {...rest} ref={probe} accessibilityRole={role} accessibilityLabel={label} accessibilityHint={hint} accessibilityState={{ ...state, disabled: !!disabled }} disabled={disabled} onPress={onPress} testID={testID} hitSlop={hitSlop}
      style={({ pressed }) => [style, pressed ? { opacity: 0.6 } : null]}>
      {children}
    </Pressable>
  );
}

/** `inline` sits inside a card or a code well: footnote ink, 36 pt tall with 4 pt of slop each side, so the target is still 44 pt. */
export function TextButton({ label, onPress, testID, accessibilityLabel, expanded, disabled, align = 'flex-start', inline }: { label: string; onPress: () => void; testID: string; accessibilityLabel?: string; expanded?: boolean; disabled?: boolean; align?: 'flex-start' | 'center' | 'flex-end'; inline?: boolean }) {
  const { c } = useTheme();
  return (
    <Press onPress={onPress} testID={testID} label={accessibilityLabel ?? label} state={expanded === undefined ? {} : { expanded }} disabled={disabled} hitSlop={inline ? SPACE.xs : 0}
      style={{ minHeight: inline ? 36 : 44, justifyContent: 'center', alignSelf: align, opacity: disabled ? 0.38 : 1 }}>
      <T style={[inline ? TYPE.footnote : TYPE.subhead, SEMIBOLD, { color: c.link }]}>{label}</T>
    </Press>
  );
}
