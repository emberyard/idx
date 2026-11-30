import { useContext } from 'react';
import { Image, Modal, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { HIT, SPACE, useTheme } from '../theme';
import { Icon } from './base';
import { Press } from './Press';

/** Full screen: the picture on black, pinch to zoom, a round close button, tap outside the picture to close. */
export function PictureViewer({ uri, onClose }: { uri: string | null; onClose: () => void }) {
  const { c } = useTheme();
  const insets = useContext(SafeAreaInsetsContext) ?? { top: 0, bottom: 0, left: 0, right: 0 };
  return (
    <Modal visible={uri !== null} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={[st.viewer, { backgroundColor: c.background }]} testID="picture-viewer">
        <ScrollView style={st.fill} contentContainerStyle={st.zoom} maximumZoomScale={4} minimumZoomScale={1} centerContent showsHorizontalScrollIndicator={false} showsVerticalScrollIndicator={false} bouncesZoom>
          {uri ? <Image source={{ uri }} style={st.full} resizeMode="contain" accessibilityLabel="Picture" /> : null}
        </ScrollView>
        <Press onPress={onClose} testID="picture-close" label="Close" hitSlop={0} style={[st.close, { top: insets.top + SPACE.sm, backgroundColor: c.fill }]}>
          <Icon name="close" color={c['foreground-strong']} size={SPACE.lg + SPACE.xs} />
        </Press>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  viewer: { flex: 1 },
  fill: { flex: 1 },
  zoom: { flexGrow: 1, alignItems: 'center', justifyContent: 'center' },
  full: { width: '100%', height: '100%' },
  close: { position: 'absolute', left: SPACE.lg, width: HIT, height: HIT, borderRadius: HIT / 2, alignItems: 'center', justifyContent: 'center' },
});
