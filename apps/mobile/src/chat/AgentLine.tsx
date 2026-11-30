import { View } from 'react-native';
import { SPACE, TYPE, useTheme } from '../theme';
import { T } from '../kit';

/** Ticket 1387: a chat whose agent is switched off on the Mac, or not installed there: one plain line where the message box was. */
export function AgentLine({ line, state }: { line: string; state: 'off' | 'missing' }) {
  const { c } = useTheme();
  return (
    <View testID={`agent-line-${state}`} accessibilityRole="text" style={{ paddingHorizontal: SPACE.md, paddingVertical: SPACE.md }}>
      <T style={[TYPE.meta, { color: c['ink-2'] }]}>{line}</T>
    </View>
  );
}
