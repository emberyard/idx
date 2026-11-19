import { Pressable, StyleSheet, View } from 'react-native';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import type { Session } from '@idx/protocol/schemas';
import { WIDGETS } from '@idx/tokens';
import { useApp } from '../store';
import { HAIRLINE, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme } from '../theme';
import { Chevron, T } from './base';
import { Button } from './Button';
import { Badge, type BadgeTone } from './Chip';
import { Loader } from './Surfaces';

/**
 * IDX-1164 (wave 3, lane K5): the shared widgets on the native surface (`WIDGETS` in `@idx/tokens`): the risk chip, the status chip and the Mac card.
 * Their tone mapping is read from the contract, so a tone changed there changes here.
 */
const A = PHONE_REMOTE.app;
const M = PHONE_NATIVE.mac;

const TONE_BADGE: Readonly<Record<string, BadgeTone>> = { quiet: 'neutral', neutral: 'neutral', attn: 'attn', danger: 'danger', ok: 'ok' };
export type RiskLevel = (typeof WIDGETS.riskChip.levels)[number];

/** The small risk label: words, never colour alone. Serious is red (danger); medium is amber; the rest are quiet (contract: `riskChip.tone`). */
export function RiskChip({ level, text, testID = 'risk-pill' }: { level: RiskLevel; text: string; testID?: string }) {
  return <View accessibilityLabel={text}><Badge text={text} tone={TONE_BADGE[WIDGETS.riskChip.tone[level]] ?? 'neutral'} testID={testID} /></View>;
}

export type StatusState = (typeof WIDGETS.statusChip.states)[number];
const SESSION_STATE: Readonly<Record<string, StatusState>> = { needs_you: 'needs_you', working: 'running', error: 'failed' };

/** The word for a chat's state, in the contract's tone (Needs you amber, Failed red, Working quiet). Nothing for a state with no word. */
export function StatusChip({ status, testID }: { status: Session['status']; testID?: string }) {
  const state = SESSION_STATE[status];
  const text = status === 'working' ? A.working : status === 'needs_you' ? A.waiting : status === 'error' ? PHONE_WORDS.state.failed : null;
  if (!state || !text) return null;
  return <Badge text={text} tone={TONE_BADGE[WIDGETS.statusChip.tone[state]] ?? 'neutral'} {...(testID ? { testID } : {})} />;
}

/** A clock time for "last seen" and "lists from" lines. */
const clock = (ms: number, now = Date.now()): string => {
  const d = new Date(ms);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const day = new Date(d);
  day.setHours(0, 0, 0, 0);
  const diff = Math.round((start.getTime() - day.getTime()) / 86_400_000);
  if (diff === 0) return `${time} today`;
  if (diff === 1) return `${time} yesterday`;
  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${time}`;
};

/**
 * The Mac card at the top of the Inbox: which Mac, whether it answers, and how old the lists below are. Offline it never pretends:
 * it says when the Mac was last seen and when the lists were made. Unpaired it offers Pair again.
 */
export function MacCard({ onRetry, onPairAgain, onOpen }: { onRetry: () => void; onPairAgain: () => void; onOpen: () => void }) {
  const { c } = useTheme();
  const conn = useApp((x) => x.conn);
  const since = useApp((x) => x.offlineSince);
  const host = useApp((x) => x.hosts?.[0] ?? null);
  const homeAt = useApp((x) => x.homeAt);
  const name = host?.label ? host.label.replace(/:\d+$/, '') : M.fallbackName;
  const online = conn === 'online';
  const removed = conn === 'unpaired';
  const sessions = useApp((x) => Object.keys(x.sessions).length);
  const projects = useApp((x) => x.projects.length);
  const hasLists = sessions + projects > 0;
  const dot = online ? c.ok : conn === 'connecting' ? c['muted-foreground'] : c.attn;
  const state = online ? M.connected : removed ? M.removed : conn === 'connecting' ? M.connecting : M.offline;
  const seen = !online && !removed && conn !== 'connecting' && since ? M.lastSeen(clock(since)) : null;
  const lists = online || removed || conn === 'connecting' ? null : hasLists && homeAt ? M.listsFrom(clock(homeAt)) : !hasLists && !homeAt ? M.noLists : null;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={[name, state, lists].filter(Boolean).join(', ')} accessibilityHint={M.openSettings} onPress={onOpen} testID={`mac-card-${conn}`}
      style={({ pressed }) => [st.mac, { backgroundColor: c.card, borderColor: conn === 'offline' ? c.attn : c.separator }, pressed ? { opacity: 0.85 } : null]}>
      <View style={st.top}>
        {conn === 'connecting' ? <View style={st.dotBox}><Loader size="tiny" /></View> : <View style={[st.dot, { backgroundColor: dot }]} />}
        <View style={st.grow}>
          <T style={[TYPE.subhead, SEMIBOLD, { color: c['foreground-strong'] }]} numberOfLines={1}>{name}</T>
          <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} testID="mac-card-state">{state}</T>
          {seen ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} testID="mac-card-seen">{seen}</T> : null}
          {lists ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} testID="mac-card-lists">{lists}</T> : null}
          {!online && !removed && conn !== 'connecting' ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} testID="mac-asleep">{M.asleep}</T> : null}
        </View>
        {conn === 'offline' ? <Button variant="secondary" label={M.retry} onPress={onRetry} testID="mac-card-retry" /> : null}
        {removed ? <Button variant="primary" label={M.pairAgain} onPress={onPairAgain} testID="pair-again" /> : null}
        {online ? <Chevron color={c['subtle-foreground']} dir="right" size={SPACE.md} /> : null}
      </View>
    </Pressable>
  );
}

const st = StyleSheet.create({
  grow: { flex: 1 },
  mac: { marginHorizontal: SPACE.lg, marginTop: SPACE.sm, paddingHorizontal: SPACE.lg, paddingVertical: SPACE.md, borderRadius: RADIUS.card, borderWidth: HAIRLINE },
  top: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md },
  dotBox: { alignSelf: 'flex-start', marginTop: (TYPE.subhead.lineHeight! - SPACE.md) / 2 },
  dot: { width: SPACE.md, height: SPACE.md, borderRadius: SPACE.md, alignSelf: 'flex-start', marginTop: (TYPE.subhead.lineHeight! - SPACE.md) / 2 },
});
