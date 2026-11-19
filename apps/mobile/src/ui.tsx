import { useEffect, useState, type ReactNode } from 'react';
import { Keyboard, Platform, StyleSheet, View, type NativeSyntheticEvent, type NativeScrollEvent } from 'react-native';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';
import { GLOSSARY, PHONE_REMOTE, PHONE_USAGE } from '@idx/protocol/config';
import { REVIEW } from '@idx/protocol/config-review';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import type { Session } from '@idx/protocol/schemas';
import { Button, Chevron, Loader, Meter, Press, Row, T } from './kit';
import { useApp, type Place } from './store';
import { CHROME_SCALE, HAIRLINE, HIT, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme } from './theme';

// IDX-1164 (wave 3, lane K5): the controls moved to `./kit` (Button, IconButton, Row, Chip, Badge, Switch, Segmented, SearchField, EmptyState, Skeleton, Loader,
// Sheet, Toast, Meter, Card, Notice and the widgets). This file keeps the layout helpers and re-exports the moved names (with their old spellings) for one release.
export { T, Chevron, Icon, IconButton, Chip, Segmented, SearchField, EmptyState, Row, InfoRow, CliMark, markText, MacCard, badgeColors, type IconName } from './kit';
export { SwitchRow, Skeleton as SkeletonRows, Badge as Tag } from './kit';
export { Button as Btn } from './kit';

const A = PHONE_REMOTE.app;
const N = PHONE_REMOTE.native.copy;

/**
 * IDX-743, round 2: the phone's small UI kit. iOS-shaped (compact nav bar with a chevron back, large titles, inset grouped lists),
 * with the Mac's ink for actions, amber only for what needs you and red only for danger. Every size and colour comes from theme.ts.
 * Rows read title first, then CLI and project, then what happened, all on one left edge (the mark and the status dot share a column).
 */
export function Screen({ children, testID, edges = ['top', 'left', 'right', 'bottom'] }: { children: ReactNode; testID: string; edges?: Edge[] }) {
  const { c } = useTheme();
  return (
    <SafeAreaView style={[s.fill, { backgroundColor: c.background }]} edges={edges} testID={testID}>
      {children}
    </SafeAreaView>
  );
}

/** The name Back shows: the screen this one was opened from. */
export function placeTitle(place: Place, sessions: Readonly<Record<string, Session>>, projects: ReadonlyArray<{ id: string; name: string }>): string {
  const r = place.route;
  if (r.name === 'inbox') return PHONE_V2.tabs.find((t) => t.id === place.tab)?.label ?? N.inbox;
  if (r.name === 'chat') return sessions[r.id]?.title || GLOSSARY.newChat;
  if (r.name === 'project') return projects.find((p) => p.id === r.id)?.name ?? N.project;
  if (r.name === 'new-chat') return GLOSSARY.newChat;
  if (r.name === 'changes') return REVIEW.copy.tabLabel;
  if (r.name === 'results') return N.results;
  if (r.name === 'result') return A.result;
  if (r.name === 'usage') return PHONE_USAGE.copy.title;
  return PHONE_REMOTE.v2.settings.title;
}

/**
 * Compact nav bar: a chevron with no word (a long back label was truncating the title), the title on two lines, an action on the right.
 * The subtitle (project · state) sits under it at footnote size.
 */
export function Bar({ title, subtitle, onBack, backLabel, action }: { title: string; subtitle?: string | undefined; onBack?: (() => void) | undefined; backLabel?: string; action?: ReactNode }) {
  const { c } = useTheme();
  return (
    <View>
      <View style={[s.bar, { borderBottomColor: c.separator }]}>
        {onBack ? (
          <Press onPress={onBack} testID="bar-back" label={backLabel ?? A.back} style={s.back}>
            <Chevron color={c.foreground} dir="left" size={SPACE.lg + SPACE.xs} />
          </Press>
        ) : <View style={s.barSide} />}
        <View style={s.barTitle}>
          <T style={[TYPE.headline, { color: c['foreground-strong'] }]} numberOfLines={2} accessibilityRole="header" maxFontSizeMultiplier={CHROME_SCALE}>{title}</T>
          {subtitle ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE}>{subtitle}</T> : null}
        </View>
        <View style={s.barSide}>{action}</View>
      </View>
      <ConnectionLine />
    </View>
  );
}

/** Large title that becomes the inline bar once `compact` (the list has scrolled). */
export function LargeHeader({ title, action, compact, quiet }: { title: string; action?: ReactNode; compact?: boolean; /** The screen shows the Mac's state itself (the Inbox's Mac card). */ quiet?: boolean }) {
  const { c } = useTheme();
  return (
    <View>
      <View style={[s.largeHeader, compact ? s.largeCompact : null, compact ? { borderBottomColor: c.separator } : null]}>
        <T testID={compact ? 'title-compact' : 'title-large'} style={[compact ? TYPE.headline : TYPE.largeTitle, s.grow, { color: c['foreground-strong'] }]} accessibilityRole="header" numberOfLines={1}
          maxFontSizeMultiplier={CHROME_SCALE} adjustsFontSizeToFit minimumFontScale={0.85}>{title}</T>
        {action}
      </View>
      {quiet ? null : <ConnectionLine />}
    </View>
  );
}

/** Scroll handler for a large title: compact after `titleCollapsePt`. */
export function useCompactHeader(): { compact: boolean; onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => void; scrollEventThrottle: number } {
  const [compact, setCompact] = useState(false);
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const next = e.nativeEvent.contentOffset.y > PHONE_V2.titleCollapsePt;
    setCompact((cur) => (cur === next ? cur : next));
  };
  return { compact, onScroll, scrollEventThrottle: 16 };
}

/** A section heading above a grouped list. Sentence case: capitals are harder to read and VoiceOver spells them. */
export function SectionTitle({ title, count, inset = true, tone }: { title: string; count?: number; inset?: boolean; tone?: 'needs' | undefined; plain?: boolean }) {
  const { c } = useTheme();
  return (
    <T style={[TYPE.footnote, TYPE.num, SEMIBOLD, s.section, inset ? null : s.flush, { letterSpacing: 0, color: tone === 'needs' ? c['attn-text'] : c['muted-foreground'] }]} accessibilityRole="header">
      {title}{count ? `  ${count}` : ''}
    </T>
  );
}

/** An inset grouped list. `tone="error"` is a red-edged group (a failure the reader should not miss). */
export function Group({ children, tone, testID }: { children: ReactNode; tone?: 'needs' | 'error'; testID?: string }) {
  const { c } = useTheme();
  const look = tone === 'error' ? { backgroundColor: c['danger-surface'], borderColor: c.danger, borderWidth: HAIRLINE } : { backgroundColor: c.card };
  return <View style={[s.group, look]} testID={testID} accessibilityLabel={tone === 'needs' ? 'needs' : undefined}>{children}</View>;
}

/** Inbox usage: a short meter, the words, and a chevron. At least 44 pt. */
export function UsageGlance({ text, percent, onPress }: { text: string; percent: number; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <View style={[s.glance, { backgroundColor: c.card }]}>
      <Row variant="nav" first testID="usage-glance" onPress={onPress} accessibilityLabel={text}>
        <View style={s.glanceBody}>
          <Meter percent={percent} width={SPACE.xxl} />
          <T style={[TYPE.subhead, TYPE.num, s.shrink, s.grow, { color: c.foreground }]} numberOfLines={1}>{text}</T>
        </View>
      </Row>
    </View>
  );
}

/** True while the iOS keyboard is up (the composer then drops the home-indicator padding: the keyboard covers it). */
export function useKeyboardUp(): boolean {
  const [up, setUp] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setUp(true));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setUp(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  return up;
}

export function statusWord(st: Session['status']): string | null {
  return st === 'working' ? A.working : st === 'needs_you' ? A.waiting : st === 'error' ? PHONE_WORDS.state.failed : null;
}

const SEC = 1000;
const MIN = 60;
const HOUR = 3600;
const DAY = 86400;
/** A relative time a person can read ("just now", "1 min ago"). */
export function ago(ms: number, now = Date.now()): string {
  const x = Math.max(0, Math.round((now - ms) / SEC));
  if (x < MIN) return 'just now';
  const m = Math.round(x / MIN);
  if (x < HOUR) return m === 1 ? '1 min ago' : `${m} min ago`;
  const h = Math.round(x / HOUR);
  if (x < DAY) return h === 1 ? '1 hr ago' : `${h} hr ago`;
  const d = Math.round(x / DAY);
  return d === 1 ? '1 day ago' : `${d} days ago`;
}

/** A clock time with today or yesterday. */
export function clock(ms: number, now = Date.now()): string {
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
}

/** One quiet capsule under a screen's bar while the socket is not up (never a modal; the screen keeps what it showed). */
export function ConnectionLine() {
  const { c } = useTheme();
  const conn = useApp((x) => x.conn);
  const since = useApp((x) => x.offlineSince);
  const paired = useApp((x) => (x.hosts?.length ?? 0) > 0);
  // Nothing to connect to before pairing (the pairing screen says what to do).
  if (conn === 'online' || !paired) return null;
  const text = conn === 'unpaired' ? A.unpaired : conn === 'connecting' ? A.connecting
    : since ? N.lastSeen(clock(since)) : A.offline;
  const bad = conn === 'unpaired';
  return (
    <View style={[s.conn, { backgroundColor: c.muted }]} testID={`conn-${conn}`} accessibilityRole="alert">
      {conn === 'connecting' ? <Loader size="tiny" /> : <View style={[s.dot, { backgroundColor: c['subtle-foreground'] }]} />}
      <T style={[TYPE.footnote, s.shrink, { color: c.foreground }]}>{text}</T>
    </View>
  );
}

export const s = StyleSheet.create({
  fill: { flex: 1 },
  grow: { flex: 1 },
  shrink: { flexShrink: 1 },
  center: { textAlign: 'center' },
  bold: SEMIBOLD,
  pressed: { opacity: 0.6 },
  bar: { flexDirection: 'row', alignItems: 'center', minHeight: HIT + SPACE.xs, paddingHorizontal: SPACE.sm, paddingVertical: SPACE.xs, borderBottomWidth: HAIRLINE },
  /** The Back chevron: 44 pt, no word, so the title keeps the width. */
  back: { minWidth: 44, minHeight: 44, justifyContent: 'center', alignItems: 'flex-start', paddingHorizontal: SPACE.xs },
  backWord: { fontWeight: '400', flexShrink: 1 },
  barSide: { minWidth: 44, alignItems: 'flex-end', justifyContent: 'center' },
  barTitle: { flex: 1, alignItems: 'center', justifyContent: 'center', minWidth: 0 },
  largeHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: SPACE.lg, paddingTop: SPACE.sm, paddingBottom: SPACE.xs, gap: SPACE.sm, minHeight: HIT + SPACE.md },
  largeCompact: { minHeight: HIT, paddingTop: 0, borderBottomWidth: HAIRLINE },
  section: { marginTop: SPACE.xl, marginBottom: SPACE.sm, marginHorizontal: SPACE.lg + SPACE.lg, letterSpacing: 0.4 },
  flush: { marginHorizontal: SPACE.xs, marginTop: SPACE.md, marginBottom: 0 },
  listTop: { paddingTop: SPACE.sm },
  group: { marginHorizontal: SPACE.lg, borderRadius: RADIUS.card, overflow: 'hidden' },
  dot: { width: SPACE.sm, height: SPACE.sm, borderRadius: SPACE.xs },
  conn: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, alignSelf: 'center', marginTop: SPACE.sm, marginHorizontal: SPACE.lg, paddingVertical: SPACE.xs + SPACE.xs / 2, paddingHorizontal: SPACE.md, borderRadius: RADIUS.pill },
  empty: { marginHorizontal: SPACE.lg, marginVertical: SPACE.sm },
  glance: { marginHorizontal: SPACE.lg, marginTop: SPACE.sm, borderRadius: RADIUS.card, overflow: 'hidden' },
  glanceBody: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: SPACE.md },
  pad: { padding: SPACE.lg, gap: SPACE.md },
});
