import { PHONE_LINK } from '@idx/protocol/config-phone-link';
import { Pressable, StyleSheet, View } from 'react-native';
import { clockDay } from '@idx/phone-core';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import type { Session } from '@idx/protocol/schemas';
import { STATUS_RULE, WIDGETS, statusIdForSession } from '@idx/tokens';
import { stopIsRetryable } from '@idx/protocol/config';
import { useApp } from '../store';
import { hasAwayAddress } from '../hosts';
import { CHROME_SCALE, HAIRLINE, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme } from '../theme';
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
export function RiskChip({ level, text, testID = 'risk-pill', facts }: { level: RiskLevel; text: string; testID?: string; /** Quiet facts after the word (CLI, project, age). */ facts?: string | undefined }) {
  const { c } = useTheme();
  // Phone v2: the risk is a word in its status colour at the top of the card, not a tinted pill (one signal per fact; the stripe repeats it).
  const tone = TONE_BADGE[WIDGETS.riskChip.tone[level]] ?? 'neutral';
  const ink = tone === 'danger' ? c['danger-text'] : tone === 'attn' ? c['attn-text'] : tone === 'ok' ? c['ok-text'] : c['ink-2'];
  return (
    <View accessibilityLabel={facts ? `${text}, ${facts}` : text} accessible>
      <T style={[TYPE.metaStrong, { color: ink }]} testID={testID} numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE}>
        {text}{facts ? <T style={[TYPE.meta, { color: c['ink-3'] }]}>{`  \u00b7  ${facts}`}</T> : null}
      </T>
    </View>
  );
}

export type StatusState = (typeof WIDGETS.statusChip.states)[number];
const SESSION_STATE: Readonly<Record<string, StatusState>> = { needs_you: 'needs_you', working: 'running', error: 'failed' };

/** The word for a chat's state, in the contract's tone (Needs you amber, Failed red, Working quiet). Nothing for a state with no word. */
export function StatusChip({ status, lastError, testID }: { status: Session['status']; lastError?: string | null; testID?: string }) {
  const retryable = status === 'error' && !!lastError && stopIsRetryable(lastError);
  const id = statusIdForSession(status, retryable);
  const state = retryable ? null : SESSION_STATE[status];
  const text = status === 'working' ? A.working : status === 'needs_you' ? A.waiting : status === 'error' ? STATUS_RULE[id].label : null;
  if (!text || (!state && !retryable)) return null;
  const tone = retryable ? 'neutral' : TONE_BADGE[WIDGETS.statusChip.tone[state!]] ?? 'neutral';
  return <Badge text={text} tone={tone} {...(testID ? { testID } : {})} />;
}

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
  action: { alignSelf: 'flex-start', marginTop: SPACE.sm },
  mac: { marginHorizontal: SPACE.lg, marginTop: SPACE.sm, paddingHorizontal: SPACE.lg, paddingVertical: SPACE.md, borderRadius: RADIUS.card, borderWidth: HAIRLINE },
  top: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md },
  dotBox: { alignSelf: 'flex-start', marginTop: (TYPE.subhead.lineHeight! - SPACE.md) / 2 },
  dot: { width: SPACE.md, height: SPACE.md, borderRadius: SPACE.md, alignSelf: 'flex-start', marginTop: (TYPE.subhead.lineHeight! - SPACE.md) / 2 },
});
