import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { DANGER_DIALOGS } from '@idx/protocol/config';
import { SPACE, TYPE, useTheme } from '../theme';
import { Button, Input, T } from '../kit';
import { BYPASS_CONFIRM, deviceAuth } from './deviceAuth';

/**
 * IDX-1113: the warning (the desktop's words) and the confirmation on this phone for Run without asking. Face ID, Touch ID or the passcode when the phone has
 * one; otherwise the word RUN typed. `onConfirmed` is called only after that; the caller then sends `confirmBypass: true`.
 */
export function BypassConfirmBody({ onCancel, onConfirmed }: { onCancel: () => void; onConfirmed: () => void }) {
  const { c } = useTheme();
  const [level, setLevel] = useState<'device' | 'none' | null>(null);
  const [typed, setTyped] = useState('');
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { let live = true; void deviceAuth.current.level().then((l) => { if (live) setLevel(l); }); return () => { live = false; }; }, []);
  const go = async () => {
    setFailed(false);
    if (level === 'none') { if (typed.trim() === BYPASS_CONFIRM.typedWord) onConfirmed(); else setFailed(true); return; }
    setBusy(true);
    const ok = await deviceAuth.current.confirm(BYPASS_CONFIRM.prompt);
    setBusy(false);
    if (ok) onConfirmed(); else setFailed(true);
  };
  return (
    <View style={st.gap} testID="bypass-confirm">
      <T style={[TYPE.reading, { color: c.foreground }]}>{DANGER_DIALOGS.bypass.body}</T>
      {level === 'none' ? <Input value={typed} onChangeText={setTyped} placeholder={BYPASS_CONFIRM.typedLabel} accessibilityLabel={BYPASS_CONFIRM.typedLabel} autoCapitalize="characters" autoCorrect={false} testID="bypass-typed" /> : null}
      {failed ? <T style={[TYPE.meta, { color: c['danger-text'] }]} accessibilityRole="alert" testID="bypass-failed">{BYPASS_CONFIRM.notConfirmed}</T> : null}
      <View style={st.buttons}>
        <Button size="big" label={DANGER_DIALOGS.cancel} onPress={onCancel} testID="bypass-cancel" style={st.flex} />
        <Button size="big" variant="primary" label={DANGER_DIALOGS.bypass.confirm} disabled={level === null || busy || (level === 'none' && typed.trim() !== BYPASS_CONFIRM.typedWord)} onPress={() => void go()} testID="bypass-ok" style={st.flex} />
      </View>
    </View>
  );
}

const st = StyleSheet.create({ gap: { gap: SPACE.md }, buttons: { flexDirection: 'row', gap: SPACE.md }, flex: { flex: 1 } });
