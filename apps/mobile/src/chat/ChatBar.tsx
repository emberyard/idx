import type { ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import { Chevron, CliMark, cliName, GlassButton, Press, T } from '../kit';
import { ProbeLayer, useOwnLayer, useProbe } from '../probe';
import { CHROME_SCALE, HIT, SPACE, TYPE, useTheme } from '../theme';

/** The Mac this chat runs on, in words; `online` colours its dot. */
export interface MacState { words: string; online: boolean }

/**
 * ticket 1904: the chat's title row: Back, the title on one line beside it, and under it the project and the Mac with its state (ticket 2000).
 * A tap on the title opens "This chat"; the account's limit stands at the right.
 */
export function ChatBar({ title, agent, project, mac, onBack, onTitle, limit, more }: { title: string; /** The chat's agent (its kind): named by its mark and name. */ agent?: string | undefined; project: string | undefined; mac: MacState | undefined; onBack: () => void; onTitle: () => void; /** This chat's plan limit. Draws nothing when none is reported. */ limit?: ReactNode; /** The "..." button and its menu. */ more: ReactNode }) {
  const { c } = useTheme();
  // Large text: the title takes a second line beside the limit, and the Mac goes under the project instead of pushing it out.
  const lines = useWindowDimensions().fontScale > PHONE_CHAT.wrapFromScale ? 2 : 1;
  const probe = useProbe('chrome', 'nav-bar', title, { strict: true });
  const layer = useOwnLayer('nav-bar');
  return (
    <View ref={probe} style={st.bar} testID="nav-bar"><ProbeLayer.Provider value={layer}>
      <GlassButton label={PHONE_REMOTE.app.back} onPress={onBack} testID="bar-back"><Chevron color={c['foreground-strong']} dir="left" size={SPACE.lg + SPACE.xs + SPACE.xs / 2} /></GlassButton>
      <Press label={[title, agent ? cliName(agent) : undefined, project, mac?.words].filter(Boolean).join(', ')} hint={PHONE_WORK.copy.chat} onPress={onTitle} disabled={title === ''} testID="chat-title" hitSlop={0} style={st.title}>
        {/* Ticket 2013: the small arrow says the title opens something. */}
        <View style={st.name}>
          <T style={[TYPE.navTitle, st.nameText, { color: c['foreground-strong'] }]} numberOfLines={lines} cutOk maxFontSizeMultiplier={CHROME_SCALE} testID="chat-title-text">{title}</T>
          {title ? <Chevron color={c['ink-3']} dir="down" size={SPACE.md} /> : null}
        </View>
        {agent || project || mac ? (
          <View style={st.under} testID="chat-under">
            {agent ? (
              <View style={st.agent} testID="chat-agent">
                <CliMark kind={agent} />
                <T style={[TYPE.meta, { color: c['ink-2'] }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE}>{project || mac ? `${cliName(agent)} \u00b7` : cliName(agent)}</T>
              </View>
            ) : null}
            {project ? <T style={[TYPE.meta, st.project, { color: c['ink-2'] }]} numberOfLines={1} cutOk maxFontSizeMultiplier={CHROME_SCALE}>{mac ? `${project} \u00b7` : project}</T> : null}
            {mac ? <View style={[st.dot, { backgroundColor: mac.online ? c.ok : c['ink-3'] }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" /> : null}
            {mac ? <T style={[TYPE.meta, st.mac, { color: c['ink-2'] }]} numberOfLines={2} cutOk maxFontSizeMultiplier={CHROME_SCALE} testID="chat-mac">{mac.words}</T> : null}
          </View>
        ) : null}
      </Press>
      {limit}
      {more}
    </ProbeLayer.Provider></View>
  );
}

const st = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md, minHeight: HIT + SPACE.md, paddingHorizontal: SPACE.lg },
  title: { flex: 1, minWidth: 0, minHeight: HIT, justifyContent: 'center' },
  name: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs },
  nameText: { flexShrink: 1 },
  under: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: SPACE.xs },
  agent: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs },
  project: { flexShrink: 1 },
  mac: { flexShrink: 1 },
  dot: { width: SPACE.sm, height: SPACE.sm, borderRadius: SPACE.xs },
});
