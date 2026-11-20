import { StyleSheet, View } from 'react-native';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { stopHaptic } from '../haptic';
import { CHROME_SCALE, HIT, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme } from '../theme';
import { Press, T } from '../kit';

/**
 * Stop while a chat works: a small square in a neutral pill with the word "Stop" beside it, never red (red is for deleting), at least 44 pt
 * tall. The word is always visible; the same control on desktop and phone web.
 */
export function StopButton({ onPress }: { onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Press label={PHONE_REMOTE.app.stop} onPress={() => { stopHaptic(); onPress(); }} testID="stop" hitSlop={0}
      style={[st.pill, { backgroundColor: c.muted }]}>
      <View style={[st.square, { backgroundColor: c.foreground }]} testID="stop-glyph" />
      <T style={[TYPE.subhead, SEMIBOLD, { color: c.foreground }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE} testID="stop-word">{PHONE_REMOTE.app.stop}</T>
    </Press>
  );
}

const st = StyleSheet.create({
  pill: { minHeight: HIT, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, paddingHorizontal: SPACE.lg, borderRadius: RADIUS.pill },
  square: { width: SPACE.md, height: SPACE.md, borderRadius: SPACE.xs / 2 },
});
