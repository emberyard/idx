import { StyleSheet, View } from 'react-native';
import { DANGER_DIALOGS } from '@idx/protocol/config';
import { SPACE, TYPE, useTheme } from '../theme';
import { Button, T } from '../kit';

/**
 * IDX-1343: the desktop's warning and one tap to turn on Run without asking, once per project (as on the Mac). No Face ID, no
 * passcode, no typed word: the phone is already paired and unlocked, and the Mac asks no more than this. The caller remembers the
 * project (`rememberBypass`) and sends `confirmBypass: true`, which the Mac records.
 */
export function BypassConfirmBody({ onCancel, onConfirmed }: { onCancel: () => void; onConfirmed: () => void }) {
  const { c } = useTheme();
  return (
    <View style={st.gap} testID="bypass-confirm">
      <T style={[TYPE.reading, { color: c.foreground }]}>{DANGER_DIALOGS.bypass.body}</T>
      <View style={st.buttons}>
        <Button size="big" label={DANGER_DIALOGS.cancel} onPress={onCancel} testID="bypass-cancel" style={st.flex} />
        <Button size="big" variant="primary" label={DANGER_DIALOGS.bypass.confirm} onPress={onConfirmed} testID="bypass-ok" style={st.flex} />
      </View>
    </View>
  );
}

const st = StyleSheet.create({ gap: { gap: SPACE.md }, buttons: { flexDirection: 'row', gap: SPACE.lg }, flex: { flex: 1 } });
