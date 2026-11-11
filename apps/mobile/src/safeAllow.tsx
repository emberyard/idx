import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { tapHaptic } from './haptic';
import { HAIRLINE, RADIUS, SPACE, TYPE, useTheme } from './theme';
import { Button, T } from './kit';

const V = PHONE_V2.copy;

/** Arm an action. It runs after `ms` unless Undo runs first. A buzz marks the arm. */
export function useArmedAction(ms: number) {
  const [note, setNote] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancel = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setNote(null);
  }, []);
  useEffect(() => cancel, [cancel]);
  const arm = useCallback((text: string, run: () => void) => {
    cancel();
    tapHaptic();
    setNote(text);
    timer.current = setTimeout(() => { timer.current = null; setNote(null); run(); }, ms);
  }, [cancel, ms]);
  return { note, cancel, arm };
}

/** The Undo line. Nothing has been sent yet. */
export function UndoToast({ note, onUndo, testID }: { note: string | null; onUndo: () => void; testID: string }) {
  const { c } = useTheme();
  if (!note) return null;
  return (
    <View style={[st.bar, { backgroundColor: c.card, borderColor: c.separator }]} accessibilityRole="alert" testID={testID}>
      <T style={[TYPE.subhead, st.grow, { color: c.foreground }]}>{note}</T>
      <Button variant="ghost" label={V.undo} onPress={onUndo} testID={`${testID}-undo`} />
    </View>
  );
}

const st = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, marginHorizontal: SPACE.lg, marginBottom: SPACE.sm, paddingLeft: SPACE.lg, paddingVertical: SPACE.xs, borderRadius: RADIUS.control, borderWidth: HAIRLINE },
  grow: { flex: 1 },
});
