import type { ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PHONE_CHAT_V2 } from '@idx/protocol/config';
import { HAIRLINE, RADIUS, SPACE, useTheme } from '../theme';

/** IDX-746 P6: a bottom sheet (grabber, scrim; the scrim and the Android back key close it). Content is the caller's. */
export function Sheet({ visible, onClose, children, testID }: { visible: boolean; onClose: () => void; children: ReactNode; testID: string }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={st.fill}>
        <Pressable accessibilityRole="button" accessibilityLabel={PHONE_CHAT_V2.copy.close} style={[st.scrim, { backgroundColor: c.foreground }]} onPress={onClose} testID={`${testID}-scrim`} />
        <View style={[st.sheet, { backgroundColor: c.background, borderColor: c.separator, paddingBottom: Math.max(insets.bottom, SPACE.lg) }]} testID={testID} accessibilityViewIsModal>
          <View style={[st.grab, { backgroundColor: c['subtle-foreground'] }]} />
          {children}
        </View>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  fill: { flex: 1, justifyContent: 'flex-end' },
  scrim: { ...StyleSheet.absoluteFill, opacity: 0.4 },
  sheet: { borderTopLeftRadius: RADIUS.bubble, borderTopRightRadius: RADIUS.bubble, borderWidth: HAIRLINE, paddingHorizontal: SPACE.lg, paddingTop: SPACE.sm, gap: SPACE.md },
  grab: { alignSelf: 'center', width: SPACE.xl + SPACE.md, height: SPACE.xs, borderRadius: SPACE.xs / 2, opacity: 0.5 },
});
