import { Pressable, StyleSheet, View } from 'react-native';
import { BrandMark } from '../BrandMark';
import { ModeBars, modeInk } from '../ModeMark';
import { CHROME_SCALE, HAIRLINE, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme, type Palette } from '../theme';
import { T } from './base';
import { useProbe } from '../probe';

/**
 * IDX-1164 (wave 3, lane K5): the native Chip and Badge on the shared contract. A Chip is a capsule (`filter` and `value` press; `removable`, `status` and `risk`
 * draw the same capsule for a state); a Badge is the small word-in-a-pill (a flag on a row, a risk word). Words carry the meaning; colour only repeats it.
 */
export const CHIP_VARIANTS = ['filter', 'value', 'removable', 'status', 'risk'] as const;
export type ChipVariant = (typeof CHIP_VARIANTS)[number];
/** 32 pt drawn; the press target is 44 pt (hit slop). */
export const CHIP_SIZES = { md: 32 } as const;
const CHIP_SLOP = (44 - CHIP_SIZES.md) / 2;

/** A selectable capsule (New chat: project, agent, mode). Selected = ink edge and a soft fill, plus a check for VoiceOver's sake. */
export function Chip({ label, on, onPress, testID, mark, mode, variant = 'filter', disabled }: { /** Nothing to show behind it: dimmed in place. */ disabled?: boolean; label: string; on: boolean; onPress: () => void; testID: string; mark?: string; /** A permission mode. Every mode, including Bypass, is ink. Every mode draws its bars. */ mode?: string; variant?: ChipVariant }) {
  const { c } = useTheme();
  const m = modeInk(c, mode, on ? c['foreground-strong'] : c.foreground);
  const probe = useProbe('target', testID, label, { slop: { top: CHIP_SLOP, bottom: CHIP_SLOP } });
  return (
    <Pressable ref={probe} accessibilityRole="button" accessibilityState={{ selected: on, disabled: !!disabled }} disabled={disabled} onPress={onPress} testID={testID} hitSlop={{ top: CHIP_SLOP, bottom: CHIP_SLOP }}
      style={({ pressed }) => [st.chip, { backgroundColor: on ? (m.bg ?? c['accent-tint']) : c.card, borderColor: m.border ?? (on ? c.accent : c.separator), borderWidth: on ? HAIRLINE * 1.5 : HAIRLINE }, pressed ? st.pressed : null, disabled ? st.off : null]}>
      {mark ? <BrandMark id={mark} size={16} /> : null}
      <T style={[TYPE.subhead, { color: m.fg }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE}>{label}</T>
      {mode ? <ModeBars mode={mode} color={m.fg} /> : null}
    </Pressable>
  );
}

export const BADGE_VARIANTS = ['neutral', 'ok', 'attn', 'danger'] as const;
export type BadgeTone = (typeof BADGE_VARIANTS)[number];
export const BADGE_SIZES = { md: 22 } as const;

export function badgeColors(tone: BadgeTone, c: Palette): { bg: string; fg: string } {
  if (tone === 'attn') return { bg: c['attn-surface'], fg: c['attn-text'] };
  if (tone === 'danger') return { bg: c['danger-surface'], fg: c['danger-text'] };
  if (tone === 'ok') return { bg: c['ok-surface'], fg: c['ok-text'] };
  return { bg: c.muted, fg: c['muted-foreground'] };
}

/** A small inline pill (risk word, New reply, a status word). */
export function Badge({ text, tone = 'neutral', testID }: { text: string; tone?: BadgeTone; testID?: string }) {
  const { c } = useTheme();
  const look = badgeColors(tone, c);
  return (
    <View style={[st.badge, { backgroundColor: look.bg }]} testID={testID}>
      <T style={[TYPE.caption, SEMIBOLD, { color: look.fg }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE}>{text}</T>
    </View>
  );
}

const st = StyleSheet.create({
  chip: { minHeight: CHIP_SIZES.md, maxWidth: '100%', flexShrink: 1, paddingHorizontal: SPACE.lg, borderRadius: RADIUS.pill, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: SPACE.sm },
  pressed: { opacity: 0.6 },
  off: { opacity: 0.38 },
  badge: { minHeight: BADGE_SIZES.md, flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: SPACE.xs, borderRadius: RADIUS.pill, paddingHorizontal: SPACE.sm },
});
