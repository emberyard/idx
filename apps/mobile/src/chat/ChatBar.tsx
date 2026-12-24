import { StyleSheet, View } from 'react-native';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import { Chevron, GlassButton, Press, T } from '../kit';
import { ProbeLayer, useOwnLayer, useProbe } from '../probe';
import { CHROME_SCALE, HIT, SPACE, TYPE, useTheme } from '../theme';

/**
 * ticket 1904: the chat's title row: Back, the title on one line beside it, and under it the project, the agent and the model. A tap on the title opens
 * "This chat" (model, mode, limits, changes). `bare`: only Back (a phone on its side with a request that needs the room).
 */
export function ChatBar({ title, under, bare, onBack, onTitle, onMenu }: { title: string; under: string; bare: boolean; onBack: () => void; onTitle: () => void; onMenu: () => void }) {
  const { c } = useTheme();
  const probe = useProbe('chrome', 'nav-bar', title, { strict: true });
  const layer = useOwnLayer('nav-bar');
  return (
    <View ref={probe} style={st.bar} testID="nav-bar"><ProbeLayer.Provider value={layer}>
      <GlassButton label={PHONE_REMOTE.app.back} onPress={onBack} testID="bar-back"><Chevron color={c['foreground-strong']} dir="left" size={SPACE.lg + SPACE.xs + SPACE.xs / 2} /></GlassButton>
      {bare ? null : (
        <>
          <Press label={[title, under].filter(Boolean).join(', ')} hint={PHONE_WORK.copy.chat} onPress={onTitle} disabled={title === ''} testID="chat-title" hitSlop={0} style={st.title}>
            <T style={[TYPE.navTitle, { color: c['foreground-strong'] }]} numberOfLines={1} cutOk maxFontSizeMultiplier={CHROME_SCALE} testID="chat-title-text">{title}</T>
            {under ? <T style={[TYPE.meta, { color: c['ink-2'] }]} numberOfLines={1} cutOk maxFontSizeMultiplier={CHROME_SCALE} testID="chat-under">{under}</T> : null}
          </Press>
          <GlassButton name="more" label={PHONE_WEB.copy.chatMenu.open} onPress={onMenu} testID="chat-menu-open" />
        </>
      )}
    </ProbeLayer.Provider></View>
  );
}

const st = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md, minHeight: HIT + SPACE.md, paddingHorizontal: SPACE.lg },
  title: { flex: 1, minWidth: 0, minHeight: HIT, justifyContent: 'center' },
});
