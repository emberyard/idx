import { MODE_BARS, permissionModeInfo, type PermissionModeId } from '@idx/protocol/config';
import { StyleSheet, View } from 'react-native';
import { RADIUS, SPACE, type Palette } from './theme';

/**
 * IDX-1211: on the iPhone, every permission mode including Bypass is plain ink. The desktop keeps the red Bypass chip.
 * Amber is never a mode. A mode is never shown by colour alone: the word and the bars say it too.
 */
export type ModeInk = { fg: string; bg: string | undefined; border: string | undefined; danger: boolean };

/** Every mode is ink. `danger` stays false so a caller cannot paint Bypass red by accident. */
export function modeInk(c: Palette, _mode: string | undefined, ink: string = c.foreground): ModeInk {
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
