import { memo, useContext, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { SIDEBAR_NAV } from '@idx/protocol/config';
import { PHONE_INBOX } from '@idx/protocol/config-phone-inbox';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import type { Project } from '@idx/protocol/schemas';
import { HeldMenu, Icon, Press, T, menuAccess, type MenuItem } from './kit';
import { openNewChat } from './newChatOpen';
import { newChatPrefs } from './newChatPrefs';
import { ProbeLayer, layerIn, useProbe } from './probe';
import { useApp } from './store';
import { useKeyboardUp } from './ui';
import { CHROME_SCALE, HAIRLINE, HIT, RADIUS, SPACE, TYPE, useTheme } from './theme';

/** Ticket 1375: the New chat field at the foot of a page, 52 pt. */
const BAR_H = HIT + SPACE.sm;
/** The most projects the field's hold menu offers (most recently opened first). */
const NEW_IN_MAX = 6;
/** The fade above the band: its height and the opacity of each step, top to bottom. */
const FADE_H = SPACE.xl;
const FADE_STEPS = [0.15, 0.35, 0.55, 0.75, 0.9] as const;
const PW = PHONE_WORK.copy;
const I = PHONE_NATIVE.inbox;

/**
 * The room the band takes at the foot of a page: `height` is the band itself (measured; before the first layout, the same sum worked out),
 * `listEnd` what a list leaves under its last row so it scrolls fully clear of the band and its fade.
 */
export function useDockRoom(shown: boolean, inset: number): { height: number; listEnd: number; onHeight: (h: number) => void } {
  const [measured, onHeight] = useState<number | null>(null);
  const height = shown ? measured ?? SPACE.sm + BAR_H + Math.max(inset, SPACE.md) : 0;
  return { height, listEnd: shown ? height + FADE_H + SPACE.lg : SPACE.lg + inset, onHeight };
}

/**
 * The foot of a page, in the thumb zone: it looks like the message box and opens New chat with the keyboard up; the mic opens it recording.
 * On a project's page it names that project; else the one New chat was last started with (hold it to pick another).
 */
export const NewChatDock = memo(function NewChatDock({ project, inset, onHeight }: { project?: Project | undefined; /** The home indicator, when no tab bar takes it. */ inset: number; onHeight: (h: number) => void }) {
  const { c } = useTheme();
  const probe = useProbe('chrome', 'inbox-dock', PW.newChat, { strict: true });
  const layer = layerIn(useContext(ProbeLayer), 'inbox-dock');
  const projects = useApp((x) => x.projects);
  // Back from New chat the last project may have changed: the route is what says so.
  const route = useApp((x) => x.route.name);
  const recent = useMemo(() => projects.filter((p) => !p.archived && !p.quick).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt), [projects]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `route`: see above
  const target = useMemo(() => (project ? (project.quick ? undefined : project) : recent.find((p) => p.id === newChatPrefs().projectId)), [project, recent, route]);
  // Ticket 1970: the no-project page says no project, never the one used last.
  const into = project ? { projectId: target ? target.id : null } : {};
  // Ticket 2020: with the Mac away the field keeps its place, dimmed; the Mac card above says why. With the keyboard up it covers nothing.
  const away = useApp((x) => x.conn !== 'online' && x.conn !== 'connecting');
  const typing = useKeyboardUp();
  const items: MenuItem[] = recent.slice(0, NEW_IN_MAX).map((p) => ({ id: `new-in-${p.id}`, title: SIDEBAR_NAV.copy.newChatNamed(p.name), icon: 'folder' as const, onPress: () => openNewChat({ projectId: p.id }) }));
  const held = !project && items.length > 0 ? items : [];
  if (typing) return null;
  return (
      <View ref={probe} onLayout={(e) => onHeight(Math.round(e.nativeEvent.layout.height))}
        style={[st.dock, { paddingBottom: Math.max(inset, SPACE.md), backgroundColor: c.background }]} pointerEvents="box-none" testID="inbox-dock">
        {/* A soft fade above the band (the page colour, steps of rising opacity; no gradient module): a row passing under it fades out instead of being sliced. */}
        <View style={st.fade} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID="inbox-dock-fade">
          {FADE_STEPS.map((o) => <View key={o} style={[st.fadeStep, { backgroundColor: c.background, opacity: o }]} />)}
        </View>
        <ProbeLayer.Provider value={layer}>
          <View style={[st.bar, { backgroundColor: c.card, borderColor: c.separator }]} testID="new-chat-bar">
            <Press disabled={away} onPress={() => openNewChat(into)} {...(held.length > 0 ? { onLongPress: () => undefined, ...menuAccess(held) } : {})} testID="new-chat" label={target ? PW.newChatIn(target.name) : PW.newChat} hint={away ? PHONE_INBOX.newChat.offline : held.length > 0 ? I.newChatHint : undefined} hitSlop={0} style={[st.barPress, away ? st.away : null]}>
              <T style={[TYPE.body, { color: c['ink-2'] }]} numberOfLines={1} cutOk maxFontSizeMultiplier={CHROME_SCALE}>{target ? PW.newChatIn(target.name) : PW.newChat}</T>
              <HeldMenu items={held} title={I.newChatIn} testID="new-in-menu" />
            </Press>
            <Press disabled={away} onPress={() => openNewChat({ ...into, record: true })} testID="new-chat-voice" label={PW.speak} hint={away ? PHONE_INBOX.newChat.offline : undefined} hitSlop={0} style={[st.mic, away ? st.away : null]}>
              <Icon name="mic" color={c['foreground-strong']} size={SPACE.lg + SPACE.xs} />
            </Press>
          </View>
        </ProbeLayer.Provider>
      </View>
  );
});

const st = StyleSheet.create({
  /** The band is in the page colour: the list ends above it (its bottom padding), so no row hides under it. */
  dock: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: SPACE.lg, paddingTop: SPACE.sm },
  fade: { position: 'absolute', left: 0, right: 0, top: -FADE_H, height: FADE_H },
  fadeStep: { flex: 1 },
  away: { opacity: 0.38 },
  bar: { flexDirection: 'row', alignItems: 'center', minHeight: BAR_H, borderRadius: RADIUS.composer, borderWidth: HAIRLINE, paddingRight: SPACE.xs },
  barPress: { flex: 1, minHeight: BAR_H, justifyContent: 'center', paddingLeft: SPACE.lg + SPACE.xs },
  mic: { width: HIT, height: HIT, alignItems: 'center', justifyContent: 'center' },
});
