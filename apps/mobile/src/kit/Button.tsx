import type { ReactNode } from 'react';
import { Animated, Pressable, StyleSheet, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { BIG, HAIRLINE, HIT, RADIUS, SPACE, TYPE, useTheme, type Palette } from '../theme';
import { Icon, T, type IconName } from './base';
import { usePressFx } from './Motion';
import { useProbe } from '../probe';
import { DANGER_WORDS } from './Press';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/**
 * IDX-1164 (wave 3, lane K5): the native Button and IconButton on the shared contract (`KIT.Button`, `KIT.IconButton`). The variant and size tables below
 * ARE the manifest (`kit/index.ts`). Colours are the ones the old `Btn` kinds drew: primary = ink fill, secondary = neutral fill, ghost = ink text only,
 * quiet = muted text only, danger = the solid red fill with its own ink (the old `destructive`). A surface draws three: primary (one), secondary,
 * and off (`disabled`).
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
    case 'quiet': return { bg: 'transparent', fg: c['ink-2'] };
    case 'danger': return { bg: c['danger-solid'], fg: c['on-danger'] };
    default: return { bg: c.fill, fg: c['foreground-strong'] };
  }
}

export function Button({ label, onPress, onLongPress, variant = 'secondary', size = 'regular', disabled, testID, style, accessibilityLabel, accessibilityHint, icon, labelStyle }: {
  /** Only for a label that must keep the system's regular weight (the Back button). */ labelStyle?: StyleProp<TextStyle>;
  label: string; onPress: () => void; onLongPress?: () => void; variant?: ButtonVariant; size?: ButtonSize; disabled?: boolean; testID: string; style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string; accessibilityHint?: string; icon?: ReactNode;
}) {
  const { c } = useTheme();
  const big = size === 'big';
  const bare = variant === 'ghost' || variant === 'quiet';
  // Ticket 2028: one look for "off", whatever the button was: an outline and readable words, never faded. A text button just loses its ink.
  const { bg, fg } = disabled ? { bg: 'transparent', fg: c['ink-2'] } : buttonColors(variant, c);
  const off = disabled && !bare ? [st.off, { borderColor: c['field-border'] }] : null;
  // Press: scale .98 and a dip in opacity over 120 ms on the native driver (the dip only with Reduce Motion).
  const fx = usePressFx();
  const probe = useProbe('target', testID, label, { danger: variant === 'danger' || DANGER_WORDS.test(label) });
  return (
    <AnimatedPressable ref={probe} onPressIn={fx.onPressIn} onPressOut={fx.onPressOut} accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} {...(accessibilityHint ? { accessibilityHint } : {})} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress} onLongPress={onLongPress} testID={testID}
      style={[st.btn, big ? st.big : null, bare ? st.bare : null, { backgroundColor: bg }, off, disabled ? null : fx.style, style]}>
      {icon}
      <T style={[TYPE.button, st.label, { color: fg }, labelStyle]}>{label}</T>
    </AnimatedPressable>
  );
}

export const ICON_BUTTON_VARIANTS = ['ghost', 'quiet', 'subtle', 'danger'] as const;
export type IconButtonVariant = (typeof ICON_BUTTON_VARIANTS)[number];
export const ICON_BUTTON_SIZES = { regular: HIT } as const;

/** A round 44 pt icon button (Settings, New chat). The label is for VoiceOver. `subtle` is the muted disc the header uses. */
export function IconButton({ name, label, onPress, testID, variant = 'subtle', disabled }: { name: IconName; label: string; onPress: () => void; testID: string; variant?: IconButtonVariant; disabled?: boolean }) {
  const { c } = useTheme();
  const bg = disabled ? 'transparent' : variant === 'subtle' ? c.fill : variant === 'danger' ? c['danger-solid'] : 'transparent';
  const fg = disabled ? c['ink-2'] : variant === 'danger' ? c['on-danger'] : variant === 'quiet' ? c['ink-2'] : c['foreground-strong'];
  const off = disabled && (variant === 'subtle' || variant === 'danger') ? [st.off, { borderColor: c['field-border'] }] : null;
  const probe = useProbe('target', testID, label, { slop: SPACE.xs, danger: variant === 'danger' || DANGER_WORDS.test(label) });
  return (
    <Pressable ref={probe} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress} testID={testID} hitSlop={SPACE.xs}
      style={({ pressed }) => [st.icon, { backgroundColor: bg, opacity: pressed ? 0.6 : 1 }, off]}>
      <Icon name={name} color={fg} size={SPACE.lg + SPACE.xs} />
    </Pressable>
  );
}

/** A labelled Stop: a filled square and the word, on the ink button, at least 44 pt. The square is 16 pt so it reads as Stop. */
export function StopButton({ label, onPress }: { label: string; onPress: () => void }) {
  const { c } = useTheme();
  const probe = useProbe('target', 'stop', label, { slop: SPACE.xs + SPACE.xs / 2, danger: true });
  return (
    <Pressable ref={probe} accessibilityRole="button" accessibilityLabel={label} onPress={onPress} testID="stop" hitSlop={SPACE.xs + SPACE.xs / 2}
      style={({ pressed }) => [st.stop, { backgroundColor: c['foreground-strong'], opacity: pressed ? 0.7 : 1 }]}>
      <View accessibilityElementsHidden style={[st.square, { backgroundColor: c.background }]} />
    </Pressable>
  );
}

const st = StyleSheet.create({
  btn: { minHeight: BUTTON_SIZES.regular, maxWidth: '100%', flexShrink: 1, minWidth: 0, paddingHorizontal: SPACE.md, paddingVertical: SPACE.sm, borderRadius: RADIUS.button, flexDirection: 'row', gap: SPACE.sm, alignItems: 'center', justifyContent: 'center' },
  label: { flexShrink: 1, textAlign: 'center' },
  big: { minHeight: BUTTON_SIZES.big },
  off: { borderWidth: HAIRLINE },
  bare: { paddingHorizontal: SPACE.sm },
  icon: { width: ICON_BUTTON_SIZES.regular, height: ICON_BUTTON_SIZES.regular, borderRadius: ICON_BUTTON_SIZES.regular / 2, alignItems: 'center', justifyContent: 'center' },
  /** Phone v2: Stop is a 32 pt round button with a square, in the send button's place (44 pt target via the composer row). */
  stop: { width: SPACE.xl + SPACE.sm, height: SPACE.xl + SPACE.sm, borderRadius: RADIUS.pill, alignItems: 'center', justifyContent: 'center' },
  square: { width: SPACE.md, height: SPACE.md, borderRadius: SPACE.xs / 2 },
});
