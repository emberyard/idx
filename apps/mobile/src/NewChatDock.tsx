import { memo, useContext, useMemo, useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { SIDEBAR_NAV } from '@idx/protocol/config';
import { PHONE_INBOX } from '@idx/protocol/config-phone-inbox';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import type { Project } from '@idx/protocol/schemas';
import { PHONE_DOCK, PHONE_GRID } from '@idx/tokens';
import { useAttentionCount } from './attention';
import { HeldMenu, Icon, Press, T, menuAccess, type MenuItem } from './kit';
import type { TabId } from './lastTab';
import { openNewChat } from './newChatOpen';
import { newChatPrefs } from './newChatPrefs';
import { ProbeLayer, layerIn, useProbe } from './probe';
import { back, go, useApp } from './store';
import { useKeyboardUp } from './ui';
import { HAIRLINE, SEMIBOLD, SPACE, TYPE, liftStyle, useTheme } from './theme';

/** The most projects New chat's hold menu offers (most recently opened first). */
const NEW_IN_MAX = 6;
const PW = PHONE_WORK.copy;
const I = PHONE_NATIVE.inbox;
/** The button to the other root page. */
const PAGE = Object.fromEntries(PHONE_V2.tabs.map((t) => [t.id, t.label])) as Record<TabId, string>;

/**
 * Ticket 2037: the dock floats over the list, which runs under it. `height` is what it covers (measured; before the first layout, the same sum worked
 * out) for what floats just above it; `listEnd` is what a list leaves under its last row so that row can be brought above the dock.
 */
export function useDockRoom(shown: boolean, inset: number): { height: number; listEnd: number; onHeight: (h: number) => void } {
  const [measured, onHeight] = useState<number | null>(null);
  const height = shown ? measured ?? PHONE_DOCK.top + PHONE_DOCK.height + Math.max(inset, PHONE_DOCK.bottom) : 0;
  return { height, listEnd: shown ? height + SPACE.sm : SPACE.lg + inset, onHeight };
}

/** With the Mac away no chat can start: New chat and speak stay where they are, off, and the Mac's one line says when he can answer. */
export function useMacAway(): boolean {
  return useApp((x) => x.conn !== 'online' && x.conn !== 'connecting');
}

/** The colour with no paint, for the fade's top (a plain `transparent` would fade through grey). */
const clear = (rgba: string): string => rgba.replace(/[\d.]+\)$/, '0)');

/**
 * The foot of a page, in the thumb zone: the other root page, New chat (keyboard up; hold to pick a project) and speak. On a project's page New chat
 * names that project and there is no other page.
 */
export const NewChatDock = memo(function NewChatDock({ other, project, onHeight }: { /** The root page the left button goes to. */ other?: TabId | undefined; project?: Project | undefined; onHeight: (h: number) => void }) {
  const { c, name } = useTheme();
  const inset = useContext(SafeAreaInsetsContext)?.bottom ?? 0;
  const { width, fontScale } = useWindowDimensions();
  const large = fontScale >= PHONE_INBOX.stackScale;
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
  const waiting = useAttentionCount();
  const items: MenuItem[] = recent.slice(0, NEW_IN_MAX).map((p) => ({ id: `new-in-${p.id}`, title: SIDEBAR_NAV.copy.newChatNamed(p.name), icon: 'folder' as const, onPress: () => openNewChat({ projectId: p.id }) }));
  const held = !project && items.length > 0 ? items : [];
  const away = useMacAway();
  if (typing) return null;
  const height = large ? PHONE_DOCK.heightLarge : PHONE_DOCK.height;
  const shape = { height, borderRadius: height / 2 };
  const lifted = liftStyle(c, name, 'sheet', 'lift');
  const off = { borderWidth: HAIRLINE, borderColor: c.border };
  const word = (text: string, color: string) => (
    <T style={[TYPE.body, SEMIBOLD, st.shrink, { color }]} numberOfLines={1} cutOk maxFontSizeMultiplier={PHONE_DOCK.maxScale}
      // Large text on a narrow phone: the word gets smaller, it is never cut.
      adjustsFontSizeToFit={large} minimumFontScale={PHONE_DOCK.minScale}>{text}</T>
  );
  const count = other === 'inbox' && waiting > 0 ? waiting : null;
  const label = project && target ? PW.newChatIn(target.name) : PW.newChat;
  const ink = away ? c['ink-3'] : c['on-accent'];
  return (
    <View ref={probe} onLayout={(e) => onHeight(Math.round(e.nativeEvent.layout.height))} pointerEvents="box-none"
      style={[st.dock, { paddingBottom: Math.max(inset, PHONE_DOCK.bottom) }]} testID="inbox-dock">
      <View pointerEvents="none" style={[st.fade, { experimental_backgroundImage: `linear-gradient(to bottom, ${clear(c.background)} 0px, ${c.background} ${PHONE_DOCK.fade + PHONE_DOCK.top / 2}px)` }]} />
      <ProbeLayer.Provider value={layer}>
        {other ? (
          <Press onPress={() => (other === 'inbox' ? back() : go({ name: other }))} testID={`tab-${other}`} label={count ? `${PAGE[other]}, ${count}` : PAGE[other]} hitSlop={0}
            style={[st.button, shape, lifted, large ? { paddingHorizontal: PHONE_DOCK.padLarge } : { width: width <= PHONE_DOCK.narrow ? PHONE_DOCK.sideSmall : PHONE_DOCK.side }]}>
            {large ? null : <Icon name={other} color={c['foreground-strong']} size={PHONE_GRID.icon} />}
            {word(PAGE[other], c['foreground-strong'])}
            {count ? <View style={[st.badge, { backgroundColor: c['attn-surface'] }]}><T style={[TYPE.secondary, TYPE.num, SEMIBOLD, { color: c['attn-text'] }]} maxFontSizeMultiplier={PHONE_DOCK.maxScale}>{count}</T></View> : null}
          </Press>
        ) : null}
        <Press onPress={() => openNewChat(into)} {...(held.length > 0 ? { onLongPress: () => undefined, ...menuAccess(held) } : {})} testID="new-chat" disabled={away}
          label={target ? PW.newChatIn(target.name) : PW.newChat} hint={held.length > 0 ? I.newChatHint : undefined} hitSlop={0}
          style={[st.button, st.grow, shape, away ? off : { backgroundColor: c.accent }]}>
          {large ? null : <Icon name="compose" color={ink} size={PHONE_GRID.icon} />}
          {word(label, ink)}
          <HeldMenu items={held} title={I.newChatIn} testID="new-in-menu" />
        </Press>
        <Press onPress={() => openNewChat({ ...into, record: true })} testID="new-chat-voice" label={PW.speak} disabled={away} hitSlop={0}
          style={[st.button, shape, { width: height }, away ? off : lifted]}>
          <Icon name="mic" color={away ? c['ink-3'] : c['foreground-strong']} size={PHONE_GRID.icon} />
        </Press>
      </ProbeLayer.Provider>
    </View>
  );
});

const st = StyleSheet.create({
  dock: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', alignItems: 'center', gap: PHONE_GRID.gap, paddingTop: PHONE_DOCK.top, paddingHorizontal: PHONE_GRID.edge },
  fade: { position: 'absolute', left: 0, right: 0, top: -PHONE_DOCK.fade, bottom: 0 },
  button: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: PHONE_GRID.gap },
  grow: { flex: 1, minWidth: 0 },
  shrink: { flexShrink: 1 },
  badge: { minWidth: PHONE_DOCK.badge, minHeight: PHONE_DOCK.badge, borderRadius: PHONE_DOCK.badge, alignItems: 'center', justifyContent: 'center', paddingHorizontal: SPACE.sm - SPACE.xs / 2 },
});
