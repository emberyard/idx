import type { LimitBar } from '@idx/protocol/limit-view';
import { useEffect, useState, type ReactNode } from 'react';
import { WAY_COPY, clockDay, relTime } from '@idx/phone-core';
import { Keyboard, Platform, StyleSheet, View, type NativeSyntheticEvent, type NativeScrollEvent } from 'react-native';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';
import { GLOSSARY, PHONE_REMOTE, PHONE_USAGE } from '@idx/protocol/config';
import { REVIEW } from '@idx/protocol/config-review';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { PHONE_INBOX } from '@idx/protocol/config-phone-inbox';
import type { Session } from '@idx/protocol/schemas';
import { Button, Chevron, Loader, Meter, Press, Row, T } from './kit';
import { useApp, type Place } from './store';
import { CHROME_SCALE, HAIRLINE, HIT, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme } from './theme';
import { ProbeLayer, useOwnLayer, useProbe } from './probe';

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
  if (r.name === 'inbox') return N.inbox;
  if (r.name === 'projects') return PHONE_V2.copy.projects.title;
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
  const probe = useProbe('chrome', 'bar', title, { strict: true });
  const layer = useOwnLayer('bar');
  return (
    <View>
      <View ref={probe} style={[s.bar, { borderBottomColor: c.hairline }]}><ProbeLayer.Provider value={layer}>
        {onBack ? (
          <Press onPress={onBack} testID="bar-back" label={backLabel ?? A.back} style={s.back}>
            <Chevron color={c.foreground} dir="left" size={SPACE.lg + SPACE.xs} />
          </Press>
        ) : <View style={s.barSide} />}
        <View style={s.barTitle}>
          <T style={[TYPE.navTitle, { color: c['foreground-strong'] }]} numberOfLines={1} ellipsizeMode="middle" cutOk accessibilityRole="header" accessibilityLabel={title} maxFontSizeMultiplier={CHROME_SCALE}>{title}</T>
          {subtitle ? <T style={[TYPE.meta, { color: c['ink-3'] }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE}>{subtitle}</T> : null}
        </View>
        <View style={s.barSide}>{action}</View>
      </ProbeLayer.Provider></View>
      <ConnectionLine />
    </View>
  );
}

/** Large title that becomes the inline bar once `compact` (the list has scrolled). */
export function LargeHeader({ title, action, compact, quiet }: { title: string; action?: ReactNode; compact?: boolean; /** The screen shows the Mac's state itself (the Inbox's Mac card). */ quiet?: boolean }) {
  const { c } = useTheme();
  const probe = useProbe('chrome', 'large-header', title, { strict: true });
  const layer = useOwnLayer('large-header');
  return (
    <View>
      <View ref={probe} style={[s.largeHeader, compact ? s.largeCompact : null, compact ? { borderBottomColor: c.hairline } : null]}><ProbeLayer.Provider value={layer}>
        <T testID={compact ? 'title-compact' : 'title-large'} style={[compact ? TYPE.navTitle : TYPE.largeTitle, s.grow, { color: c['foreground-strong'] }]} accessibilityRole="header" numberOfLines={1}
          maxFontSizeMultiplier={CHROME_SCALE} adjustsFontSizeToFit minimumFontScale={0.85}>{title}</T>
        {action}
      </ProbeLayer.Provider></View>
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

/** A section heading above a list: 15 semibold in the second ink, sentence case (capitals are harder to read and VoiceOver spells them), the count in the third ink. */
export function SectionTitle({ title, count, inset = true, tone }: { title: string; count?: number; inset?: boolean; tone?: 'needs' | undefined; plain?: boolean }) {
  const { c } = useTheme();
  return (
    <T style={[TYPE.section, s.section, inset ? null : s.flush, { color: tone === 'needs' ? c['attn-text'] : c['ink-2'] }]} accessibilityRole="header" maxFontSizeMultiplier={CHROME_SCALE}>
      {title}{count ? <T style={[TYPE.section, TYPE.num, { color: c['ink-3'] }]}>{`  ${count}`}</T> : null}
    </T>
  );
}

/** An inset grouped list. `tone="error"` is a red-edged group (a failure the reader should not miss). */
export function Group({ children, tone, testID, raised }: { children: ReactNode; tone?: 'needs' | 'error'; testID?: string; /** A raised card with a hairline (Settings groups). */ raised?: boolean }) {
  const { c } = useTheme();
  const look = tone === 'error' ? { backgroundColor: c['danger-surface'], borderColor: c.danger, borderWidth: HAIRLINE } : { backgroundColor: c.raised, borderColor: c.hairline, borderWidth: HAIRLINE };
  void raised;
  return <View style={[s.group, look]} testID={testID} accessibilityLabel={tone === 'needs' ? 'needs' : undefined}>{children}</View>;
}

/** Inbox usage: one quiet row at the end of the list (no box). A short meter, the words in the second ink, a chevron. At least 44 pt. */
export function UsageGlance({ text, bar, onPress }: { text: string; bar: LimitBar; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Row variant="nav" first testID="usage-glance" onPress={onPress} accessibilityLabel={text}>
      <View style={s.glanceBody}>
        <Meter bar={bar} width={SPACE.xxl} />
        <T style={[TYPE.secondary, TYPE.num, s.shrink, s.grow, { color: c['ink-2'] }]} numberOfLines={1}>{text}</T>
      </View>
    </Row>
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

/** The keyboard's height while it is up, else 0. For a sheet, whose foot is the screen's foot (the system avoider mismeasures there). */
export function useKeyboardHeight(): number {
  const [height, setHeight] = useState(() => Keyboard.metrics()?.height ?? 0);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', (e) => setHeight(e.endCoordinates.height));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setHeight(0));
    return () => { show.remove(); hide.remove(); };
  }, []);
  return height;
}

/** True once `active` has lasted `ms`: a state that passes quickly is never announced. */
export function useLate(active: boolean, ms: number): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!active) { setLate(false); return undefined; }
    const t = setTimeout(() => setLate(true), ms);
    return () => clearTimeout(t);
  }, [active, ms]);
  return active && late;
}

export function statusWord(st: Session['status']): string | null {
  return st === 'working' ? A.working : st === 'needs_you' ? A.waiting : st === 'error' ? PHONE_WORDS.state.failed : null;
}

export const ago = relTime;
export const clock = clockDay;

/** One quiet capsule under a screen's bar while the socket is not up (never a modal; the screen keeps what it showed). */
export function ConnectionLine() {
  const { c } = useTheme();
  const conn = useApp((x) => x.conn);
  const since = useApp((x) => x.offlineSince);
  const paired = useApp((x) => (x.hosts?.length ?? 0) > 0);
  // Nothing to connect to before pairing (the pairing screen says what to do).
  const way = useApp((x) => x.way);
  const why = useApp((x) => x.connWhy ?? null);
  // Ticket 1899: "Away from home" is said only on the Inbox and Settings; a reconnect speaks only once it has taken a while.
  const route = useApp((x) => x.route.name);
  const slow = useLate(conn === 'connecting', PHONE_INBOX.reconnectingAfterMs);
  // IDX-1113: at home nothing is shown; away from home the line says so, and when the Mac cannot be reached it says that.
  if (!paired || (conn === 'online' && (way === null || way === 'home' || (route !== 'inbox' && route !== 'settings'))) || (conn === 'connecting' && !slow)) return null;
  const text = conn === 'online' ? WAY_COPY.line('online', way) : conn === 'unpaired' ? A.unpaired : conn === 'connecting' ? A.connecting
    : since ? N.lastSeen(clock(since)) : A.offline;
  const bad = conn === 'unpaired';
  return (
    <View style={s.conn} testID={`conn-${conn}`} {...(conn === 'offline' || conn === 'unpaired' ? { accessibilityRole: 'alert' as const } : null)}>
      {conn === 'connecting' ? <Loader size="tiny" /> : <View style={[s.dot, { backgroundColor: bad ? c.danger : c['ink-3'] }]} />}
      <T style={[TYPE.meta, s.shrink, { color: c['ink-2'] }]}>{text}</T>
      {why && conn !== 'online' && conn !== 'unpaired' ? <T style={[TYPE.meta, s.shrink, { color: c['ink-3'] }]} testID="conn-why">{why}</T> : null}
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
  /** IDX-1256: every section heading sits on the page edge (16 pt), the same line as the cards and the Needs you heading. */
  section: { marginTop: SPACE.xl + SPACE.xs, marginBottom: SPACE.sm, marginHorizontal: SPACE.lg },
  flush: { marginHorizontal: SPACE.xs, marginTop: SPACE.md, marginBottom: 0 },
  listTop: { paddingTop: SPACE.sm },
  group: { marginHorizontal: SPACE.lg, borderRadius: RADIUS.card, overflow: 'hidden' },
  dot: { width: SPACE.sm, height: SPACE.sm, borderRadius: SPACE.xs },
  /** One quiet line on the page edge: a dot (or a spinner) and the words. No pill. */
  conn: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: SPACE.sm, marginTop: SPACE.xs, marginHorizontal: SPACE.lg, minHeight: SPACE.xl },
  empty: { marginHorizontal: SPACE.lg, marginVertical: SPACE.sm },
  glanceBody: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: SPACE.md },
  pad: { padding: SPACE.lg, gap: SPACE.md },
});
