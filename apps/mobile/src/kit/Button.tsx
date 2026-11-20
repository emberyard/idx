import type { ReactNode } from 'react';
import { Pressable, StyleSheet, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { BIG, HIT, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme, type Palette } from '../theme';
import { Icon, T, type IconName } from './base';

/**
 * IDX-1164 (wave 3, lane K5): the native Button and IconButton on the shared contract (`KIT.Button`, `KIT.IconButton`). The variant and size tables below
 * ARE the manifest (`kit/index.ts`). Colours are the ones the old `Btn` kinds drew: primary = ink fill, secondary = neutral fill, ghost = ink text only,
 * quiet = muted text only, danger = the solid red fill with its own ink (the old `destructive`).
 */
export const BUTTON_VARIANTS = ['primary', 'secondary', 'ghost', 'quiet', 'danger'] as const;
export type ButtonVariant = (typeof BUTTON_VARIANTS)[number];
/** `regular` is 44 pt (Apple's minimum), `big` the iOS large button. */
export const BUTTON_SIZES = { regular: HIT, big: BIG } as const;
export type ButtonSize = keyof typeof BUTTON_SIZES;

export function buttonColors(variant: ButtonVariant, c: Palette): { bg: string; fg: string } {
  switch (variant) {
    case 'primary': return { bg: c.accent, fg: c['on-accent'] };
    case 'ghost': return { bg: 'transparent', fg: c['foreground-strong'] };
    case 'quiet': return { bg: 'transparent', fg: c['muted-foreground'] };
    case 'danger': return { bg: c['danger-solid'], fg: c['on-danger'] };
    default: return { bg: c.muted, fg: c['foreground-strong'] };
  }
}

export function Button({ label, onPress, onLongPress, variant = 'secondary', size = 'regular', disabled, testID, style, accessibilityLabel, icon, labelStyle }: {
  /** Only for a label that must keep the system's regular weight (the Back button). */ labelStyle?: StyleProp<TextStyle>;
  label: string; onPress: () => void; onLongPress?: () => void; variant?: ButtonVariant; size?: ButtonSize; disabled?: boolean; testID: string; style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string; icon?: ReactNode;
}) {
  const { c } = useTheme();
  const { bg, fg } = buttonColors(variant, c);
  const big = size === 'big';
  const bare = variant === 'ghost' || variant === 'quiet';
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress} onLongPress={onLongPress} testID={testID}
      style={({ pressed }) => [st.btn, big ? st.big : null, bare ? st.bare : null, { backgroundColor: bg, opacity: disabled ? 0.38 : pressed ? 0.72 : 1 }, style]}>
      {icon}
      <T style={[big ? TYPE.headline : [TYPE.body, SEMIBOLD], st.label, { color: fg }, labelStyle]}>{label}</T>
    </Pressable>
  );
}

export const ICON_BUTTON_VARIANTS = ['ghost', 'quiet', 'subtle', 'danger'] as const;
export type IconButtonVariant = (typeof ICON_BUTTON_VARIANTS)[number];
export const ICON_BUTTON_SIZES = { regular: HIT } as const;

/** A round 44 pt icon button (Settings, New chat). The label is for VoiceOver. `subtle` is the muted disc the header uses. */
export function IconButton({ name, label, onPress, testID, variant = 'subtle', disabled }: { name: IconName; label: string; onPress: () => void; testID: string; variant?: IconButtonVariant; disabled?: boolean }) {
  const { c } = useTheme();
  const bg = variant === 'subtle' ? c.muted : variant === 'danger' ? c['danger-solid'] : 'transparent';
  const fg = variant === 'danger' ? c['on-danger'] : variant === 'quiet' ? c['muted-foreground'] : c.foreground;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress} testID={testID} hitSlop={SPACE.xs}
      style={({ pressed }) => [st.icon, { backgroundColor: bg, opacity: disabled ? 0.38 : pressed ? 0.6 : 1 }]}>
      <Icon name={name} color={fg} size={SPACE.lg + SPACE.xs} />
    </Pressable>
  );
}

const st = StyleSheet.create({
  btn: { minHeight: BUTTON_SIZES.regular, paddingHorizontal: SPACE.lg, paddingVertical: SPACE.sm, borderRadius: RADIUS.control, flexDirection: 'row', gap: SPACE.sm, alignItems: 'center', justifyContent: 'center' },
  label: { flexShrink: 1, textAlign: 'center' },
  big: { minHeight: BUTTON_SIZES.big, borderRadius: RADIUS.button },
  bare: { paddingHorizontal: SPACE.sm },
  icon: { width: ICON_BUTTON_SIZES.regular, height: ICON_BUTTON_SIZES.regular, borderRadius: ICON_BUTTON_SIZES.regular / 2, alignItems: 'center', justifyContent: 'center' },
});
