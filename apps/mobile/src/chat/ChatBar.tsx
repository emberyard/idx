import type { ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import { PHONE_GRID } from '@idx/tokens';
import { BrandMark, isBrandIcon } from '../BrandMark';
import { Chevron, cliName, GlassButton, Press, T } from '../kit';
import { ProbeLayer, useOwnLayer, useProbe } from '../probe';
import { useBoxFocus } from './boxFocus';
import { CHROME_SCALE, HIT, SPACE, TYPE, useTheme } from '../theme';

/**
 * ticket 2038: the one chat header. Back, the whole title (two lines at most) and "..."; under it the agent and the project, with the plan limit at the
 * right. The title and "..." open the same sheet. An unreachable Mac is said by the one line under this, never here.
 */
export function ChatBar({ id, title, agent, project, asks, onBack, onTitle, limit }: { id: string; title: string; /** The chat's agent (its kind): named by its mark and name. */ agent?: string | undefined; project: string | undefined; /** A request waits: the project it is about stays in view. */ asks: boolean; onBack: () => void; /** Opens "This chat". */ onTitle: () => void; /** This chat's plan limit. */ limit?: ReactNode }) {
  const { c } = useTheme();
  // At the largest text one more line, rather than a title cut to a few words.
  const large = useWindowDimensions().fontScale > PHONE_CHAT.wrapFromScale;
  const lines = large ? 3 : 2;
  // Ticket 2050: at large text the second line steps aside while he types, so the box leaves the chat in view.
  const typing = useBoxFocus((x) => x.typing === id);
  const brief = large && typing && !asks;
  const probe = useProbe('chrome', 'nav-bar', title, { strict: true });
  const layer = useOwnLayer('nav-bar');
  return (
    <View ref={probe} testID="nav-bar"><ProbeLayer.Provider value={layer}>
      <View style={st.bar}>
        <GlassButton label={PHONE_REMOTE.app.back} onPress={onBack} testID="bar-back"><Chevron color={c['foreground-strong']} dir="left" size={SPACE.lg + SPACE.xs + SPACE.xs / 2} /></GlassButton>
        <Press label={title} hint={PHONE_WORK.copy.chat} onPress={onTitle} disabled={title === ''} testID="chat-title" hitSlop={0} style={st.title}>
          <T style={[TYPE.navTitle, { color: c['foreground-strong'] }]} numberOfLines={lines} cutOk maxFontSizeMultiplier={CHROME_SCALE} testID="chat-title-text">{title}</T>
        </Press>
        <GlassButton name="more" label={PHONE_WORK.copy.chat} onPress={onTitle} testID="chat-menu-open" />
      </View>
      {agent || project ? (
        // `limit` stays mounted: it reads the figures and holds the limits sheet.
        <View style={[st.sub, brief ? st.brief : null]} testID="chat-under">
          {brief ? null : <View style={st.who}>
            {agent && isBrandIcon(agent) ? <BrandMark id={agent} size={14} mono={c['ink-2']} /> : null}
            <T style={[TYPE.meta, st.shrink, { color: c['ink-2'] }]} numberOfLines={2}>{[agent ? cliName(agent) : undefined, project].filter(Boolean).join(' \u00b7 ')}</T>
          </View>}
          {limit}
        </View>
      ) : null}
    </ProbeLayer.Provider></View>
  );
}

const st = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: PHONE_GRID.gap, minHeight: HIT + SPACE.sm, paddingTop: SPACE.xs, paddingHorizontal: PHONE_GRID.edge },
  title: { flex: 1, minWidth: 0, minHeight: HIT, justifyContent: 'center' },
  sub: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', columnGap: SPACE.md, minHeight: SPACE.xxl, paddingTop: SPACE.sm - SPACE.xs / 2, paddingLeft: PHONE_GRID.text, paddingRight: PHONE_GRID.edge },
  brief: { minHeight: 0, paddingTop: 0 },
  who: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm - SPACE.xs / 2, maxWidth: '100%', flexShrink: 1 },
  shrink: { flexShrink: 1 },
});
