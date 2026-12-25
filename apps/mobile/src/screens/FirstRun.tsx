import { Image, StyleSheet, View } from 'react-native';
import { PRODUCT_NAME, WORDS } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { Button, T } from '../kit';
import { useApp } from '../store';
import { RADIUS, SPACE, TYPE, useTheme } from '../theme';

/**
 * Ticket 2041: Chats before there is any chat: the app's mark, that there are none, and which Mac they will come from. `onNew` is given only where
 * nothing else on the screen starts a chat (no dock).
 */
export function FirstRun({ onNew }: { onNew?: (() => void) | undefined }) {
  const { c } = useTheme();
  const mac = useApp((x) => x.hosts?.[0]?.label?.replace(/:\d+$/, '')) || PHONE_NATIVE.mac.fallbackName;
  return (
    <View style={st.page} testID="chats-welcome">
      <Image source={require('../../assets/icon.png')} style={st.mark} accessibilityLabel={PRODUCT_NAME} />
      <T style={[TYPE.title3, st.words, { color: c['foreground-strong'] }]} accessibilityRole="header">{WORDS.phone.noChats}</T>
      <T style={[TYPE.secondary, st.words, st.line, { color: c['ink-2'] }]}>{WORDS.phone.connected(mac)}</T>
      {onNew ? <Button label={WORDS.newChat.button} onPress={onNew} variant="primary" testID="chats-welcome-new" /> : null}
    </View>
  );
}

/** The drawing's column: 64 pt mark, the lines no wider than 280. */
const MARK = SPACE.xxl * 2;
const st = StyleSheet.create({
  page: { alignItems: 'center', gap: SPACE.md, paddingTop: SPACE.xxl * 7 - SPACE.xs, paddingHorizontal: SPACE.xl },
  mark: { width: MARK, height: MARK, borderRadius: RADIUS.card },
  words: { textAlign: 'center' },
  line: { maxWidth: SPACE.xxl * 9 - SPACE.sm },
});
