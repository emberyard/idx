import { PHONE_LINK } from '@idx/protocol/config-phone-link';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { clockDay } from '@idx/phone-core';
import { PHONE_INBOX } from '@idx/protocol/config-phone-inbox';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { CARD_RAIL } from '@idx/tokens';
import { WORDS } from '@idx/protocol/config';
import { useApp } from '../store';
import { hasAwayAddress } from '../hosts';
import { HAIRLINE, HIT, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme } from '../theme';
import { Chevron, Icon, T } from './base';
import { Button } from './Button';
import { Loader, Rail } from './Surfaces';

/**
 * IDX-1164 (wave 3, lane K5): the Mac card, the shared widget the native surface draws (`WIDGETS` in `@idx/tokens`).
 */
const M = PHONE_NATIVE.mac;

/** A clock time for "last seen" and "lists from" lines. */
const clock = clockDay;

/** The lists are as old as the moment the Mac was last seen: that time is said once. */
const SAME_MOMENT_MS = 15 * 60_000;

/**
 * The Mac card at the top of the Inbox: which Mac, whether it answers, and how old the lists below are. Offline it never pretends:
 * it says when the Mac was last seen and when the lists were made. Unpaired it offers Pair again.
 */
export function MacCard({ onRetry, onPairAgain, onOpen }: { onRetry: () => void; onPairAgain: () => void; onOpen: () => void }) {
  const { c } = useTheme();
  const large = useWindowDimensions().fontScale >= PHONE_INBOX.stackScale;
  const conn = useApp((x) => x.conn);
  const since = useApp((x) => x.offlineSince);
  const host = useApp((x) => x.hosts?.[0] ?? null);
  const homeAt = useApp((x) => x.homeAt);
  // IDX-1347: why home Wi-Fi does not work for this phone, when the Mac said so (each picks the words only; neither changes how it connects).
  const stranded = useApp((x) => x.sealedStranded === true);
  const plainOff = useApp((x) => x.plainOffAtHome === true);
  const notKnown = useApp((x) => x.sealNotKnown === true);
  // IDX-1682: with a Tailscale or away address the likely causes are Tailscale off on the phone or the Mac asleep.
  const away = host !== null && hasAwayAddress(host);
  const name = host?.label ? host.label.replace(/:\d+$/, '') : M.fallbackName;
  const online = conn === 'online';
  const removed = conn === 'unpaired';
  const sessions = useApp((x) => Object.keys(x.sessions).length);
  const projects = useApp((x) => x.projects.length);
  const hasLists = sessions + projects > 0;
  const dot = online ? c.ok : conn === 'connecting' ? c['muted-foreground'] : c.attn;
  const seen = !online && !removed && conn !== 'connecting' && since ? M.lastSeen(clock(since)) : null;
  const state = online ? M.connected : removed ? M.removed : conn === 'connecting' ? M.connecting : [M.offline, seen].filter(Boolean).join(' \u00b7 ');
  const lists = online || removed || conn === 'connecting' ? null : hasLists && homeAt && !(since && since - homeAt < SAME_MOMENT_MS) ? M.listsFrom(clock(homeAt)) : !hasLists && !homeAt ? M.noLists : null;
  // ticket 2024: away, with lists to show and nothing special to fix: one line that says when he can answer, when the Mac was last seen
  // (so the lists under it are never undated) and, with more than one Mac, which one.
  if (conn === 'offline' && hasLists && !stranded && !plainOff && !notKnown) {
    const at = homeAt ?? since;
    const saved = at ? (new Date(at).toDateString() === new Date().toDateString() ? new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : clock(at)) : undefined;
    return (
      <View style={[st.line, large ? st.lineLarge : null, { backgroundColor: c.fill }]} testID="mac-card-offline">
        <Rail role={CARD_RAIL.waits} />
        <Icon name="offline" color={c.foreground} size={SPACE.lg + SPACE.xs / 2} />
        {/* At large text the words have the line and Try again goes under them. */}
        <Pressable accessibilityRole="button" accessibilityHint={M.openSettings} onPress={onOpen} style={large ? st.lineWords : st.grow}>
          <T style={[TYPE.meta, { color: c.foreground }]} testID="mac-card-state">{WORDS.phone.away(name, saved)}</T>
        </Pressable>
        <Button label={M.retry} onPress={onRetry} testID="mac-card-retry" style={st.lineButton} labelStyle={st.lineRetry} />
      </View>
    );
  }
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={[name, state, lists].filter(Boolean).join(', ')} accessibilityHint={M.openSettings} onPress={onOpen} testID={`mac-card-${conn}`}
      style={({ pressed }) => [st.mac, { backgroundColor: c.card, borderColor: conn === 'offline' ? c.attn : c.separator }, pressed ? { opacity: 0.85 } : null]}>
      <View style={st.top}>
        {conn === 'connecting' ? <View style={st.dotBox}><Loader size="tiny" /></View> : <View style={[st.dot, { backgroundColor: dot }]} />}
        <View style={st.grow}>
          <T style={[TYPE.subhead, SEMIBOLD, { color: c['foreground-strong'] }]} numberOfLines={1}>{name}</T>
          <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} testID="mac-card-state">{state}</T>
          {lists ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} testID="mac-card-lists">{lists}</T> : null}
          {!online && !removed && conn !== 'connecting' ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} testID={stranded ? 'mac-reconnect' : plainOff ? 'mac-plain-off' : notKnown ? 'mac-not-known' : 'mac-asleep'}>{stranded ? PHONE_LINK.copy.reconnect : plainOff ? PHONE_LINK.copy.plainOffPhone : notKnown ? PHONE_LINK.copy.notKnown : away ? M.awayUnreachable : M.asleep}</T> : null}
          {/* The one action sits under the words, on their left edge: it never covers them, at any text size. */}
          {conn === 'offline' ? <Button variant="secondary" label={M.retry} onPress={onRetry} testID="mac-card-retry" style={st.action} /> : null}
          {removed ? <Button variant="primary" label={M.pairAgain} onPress={onPairAgain} testID="pair-again" style={st.action} /> : null}
        </View>
        {online ? <Chevron color={c['subtle-foreground']} dir="right" size={SPACE.md} /> : null}
      </View>
    </Pressable>
  );
}

const st = StyleSheet.create({
  grow: { flex: 1 },
  // Its button keeps 8 pt clear of the round buttons of a head above it.
  line: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, paddingVertical: SPACE.xs, paddingLeft: SPACE.md, paddingRight: SPACE.xs, marginTop: SPACE.xs, marginHorizontal: SPACE.lg, marginBottom: SPACE.xs, borderRadius: RADIUS.button, overflow: 'hidden' },
  lineLarge: { flexWrap: 'wrap' },
  lineWords: { flexGrow: 1, flexBasis: '80%' },
  lineButton: { paddingHorizontal: SPACE.lg },
  lineRetry: { ...TYPE.section, lineHeight: TYPE.meta.lineHeight },
  action: { alignSelf: 'flex-start', marginTop: SPACE.sm },
  mac: { marginHorizontal: SPACE.lg, marginTop: SPACE.sm, paddingHorizontal: SPACE.lg, paddingVertical: SPACE.md, borderRadius: RADIUS.card, borderWidth: HAIRLINE },
  top: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md },
  dotBox: { alignSelf: 'flex-start', marginTop: (TYPE.subhead.lineHeight! - SPACE.md) / 2 },
  dot: { width: SPACE.md, height: SPACE.md, borderRadius: SPACE.md, alignSelf: 'flex-start', marginTop: (TYPE.subhead.lineHeight! - SPACE.md) / 2 },
});
