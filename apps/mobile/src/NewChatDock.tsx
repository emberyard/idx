import { memo, useContext, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { SIDEBAR_NAV } from '@idx/protocol/config';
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
const PW = PHONE_WORK.copy;
const I = PHONE_NATIVE.inbox;

/**
 * The band stands under the list, never over it (ticket 2024), so it covers no row and no button. `height` is the band (measured; before the first
 * layout, the same sum worked out) for what floats just above it; `listEnd` is what a list leaves under its last row.
 */
export function useDockRoom(shown: boolean, inset: number): { height: number; listEnd: number; onHeight: (h: number) => void } {
  const [measured, onHeight] = useState<number | null>(null);
  const height = shown ? measured ?? SPACE.sm + BAR_H + Math.max(inset, SPACE.md) : 0;
  return { height, listEnd: shown ? SPACE.lg : SPACE.lg + inset, onHeight };
}

/** With the Mac away no chat can start: the screens pass `shown` false, and the Mac's one line says when he can answer. */
export function useMacAway(): boolean {
  return useApp((x) => x.conn !== 'online' && x.conn !== 'connecting');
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
  const typing = useKeyboardUp();
  const items: MenuItem[] = recent.slice(0, NEW_IN_MAX).map((p) => ({ id: `new-in-${p.id}`, title: SIDEBAR_NAV.copy.newChatNamed(p.name), icon: 'folder' as const, onPress: () => openNewChat({ projectId: p.id }) }));
  const held = !project && items.length > 0 ? items : [];
  const away = useMacAway();
  if (typing) return null;
  // Away: no field, only the room that keeps a row's button off the tab bar.
  if (away) return <View style={{ height: SPACE.sm }} />;
  return (
      <View ref={probe} onLayout={(e) => onHeight(Math.round(e.nativeEvent.layout.height))}
        style={[st.dock, { paddingBottom: Math.max(inset, SPACE.md), backgroundColor: c.background }]} testID="inbox-dock">
        <ProbeLayer.Provider value={layer}>
          <View style={[st.bar, { backgroundColor: c.card, borderColor: c.separator }]} testID="new-chat-bar">
            <Press onPress={() => openNewChat(into)} {...(held.length > 0 ? { onLongPress: () => undefined, ...menuAccess(held) } : {})} testID="new-chat" label={target ? PW.newChatIn(target.name) : PW.newChat} hint={held.length > 0 ? I.newChatHint : undefined} hitSlop={0} style={st.barPress}>
              <T style={[TYPE.body, { color: c['ink-2'] }]} numberOfLines={1} cutOk maxFontSizeMultiplier={CHROME_SCALE}>{target ? PW.newChatIn(target.name) : PW.newChat}</T>
              <HeldMenu items={held} title={I.newChatIn} testID="new-in-menu" />
            </Press>
            <Press onPress={() => openNewChat({ ...into, record: true })} testID="new-chat-voice" label={PW.speak} hitSlop={0} style={st.mic}>
              <Icon name="mic" color={c['foreground-strong']} size={SPACE.lg + SPACE.xs} />
            </Press>
          </View>
        </ProbeLayer.Provider>
      </View>
  );
});

const st = StyleSheet.create({
  dock: { paddingHorizontal: SPACE.lg, paddingTop: SPACE.sm },
  bar: { flexDirection: 'row', alignItems: 'center', minHeight: BAR_H, borderRadius: RADIUS.composer, borderWidth: HAIRLINE, paddingRight: SPACE.xs },
  barPress: { flex: 1, minHeight: BAR_H, justifyContent: 'center', paddingLeft: SPACE.lg + SPACE.xs },
  mic: { width: HIT, height: HIT, alignItems: 'center', justifyContent: 'center' },
});
