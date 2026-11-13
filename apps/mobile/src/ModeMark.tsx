import { MODE_BARS, modeTone, permissionModeInfo, type PermissionModeId } from '@idx/protocol/config';
import { StyleSheet, View } from 'react-native';
import { RADIUS, SPACE, type Palette } from './theme';

/**
 * IDX-1171: the permission-mode scale on the iPhone app, the same rule as the desktop and the phone web app (`modeTone` in the shared
 * config decides which mode is red). Bypass is one quiet red chip: red word on the red tint, never a red outline and never a
 * banner. Every other mode is ink. Amber is never a mode. A mode is never shown by colour alone: the word says it too.
 * (There is no icon font on native, so the shield the desktop draws is the bars on a mode chip in a list.)
 */
export type ModeInk = { fg: string; bg: string | undefined; border: string | undefined; danger: boolean };

/** Red word and a quiet red fill for Bypass. No border: a red edge was the old "Bypass is red everywhere" outline. */
export function modeInk(c: Palette, mode: string | undefined, ink: string = c.foreground): ModeInk {
  if (mode && modeTone(mode) === 'danger') return { fg: c['danger-text'], bg: c['danger-surface'], border: undefined, danger: true };
  return { fg: ink, bg: undefined, border: undefined, danger: false };
}

/** The 4-bar exposure glyph: a mode fills `step` of the bars. Decoration for sight only. */
export function ModeBars({ mode, color }: { mode: string; color: string }) {
  const { step } = permissionModeInfo(mode as PermissionModeId);
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={st.bars} testID={`mode-bars-${mode}`}>
      {Array.from({ length: MODE_BARS }, (_, i) => (
        <View key={i} testID={i < step ? 'bar-on' : 'bar-off'} style={[st.bar, { height: SPACE.xs + (i + 1) * (SPACE.xs / 2), backgroundColor: color, opacity: i < step ? 1 : 0.3 }]} />
      ))}
    </View>
  );
}

const st = StyleSheet.create({
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: SPACE.xs / 4 },
  bar: { width: SPACE.xs / 2, borderRadius: RADIUS.control },
});
