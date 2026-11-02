import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { ActivityIndicator, Keyboard, Platform, Pressable, StyleSheet, Text, TextInput, View, type NativeSyntheticEvent, type NativeScrollEvent, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';
import { CLI_MARK, GLOSSARY, PHONE_REMOTE, PHONE_USAGE } from '@idx/protocol/config';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import type { Session } from '@idx/protocol/schemas';
import { useApp, type Place } from './store';
import { BIG, HAIRLINE, HIT, MAX_SCALE, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme } from './theme';

const A = PHONE_REMOTE.app;
const N = PHONE_REMOTE.native.copy;

/**
 * IDX-743: the phone's small UI kit, iOS-shaped: a compact nav bar with a chevron back button, a large-title header, inset
 * grouped lists, filled / tinted / plain buttons in the accent, and quiet empty states. Every size and colour comes from theme.ts.
 */
export function Screen({ children, testID, edges = ['top', 'left', 'right', 'bottom'] }: { children: ReactNode; testID: string; edges?: Edge[] }) {
  const { c } = useTheme();
  return (
    <SafeAreaView style={[s.fill, { backgroundColor: c.background }]} edges={edges} testID={testID}>
      {children}
    </SafeAreaView>
  );
}

/** Text with Dynamic Type capped at `MAX_SCALE` (the largest accessibility sizes stay readable without breaking rows). */
export function T({ style, children, ...rest }: ComponentProps<typeof Text> & { style?: StyleProp<TextStyle> }) {
  return <Text maxFontSizeMultiplier={MAX_SCALE} style={style} {...rest}>{children}</Text>;
}

/** A thin left-pointing (or right-pointing) chevron drawn with two borders, so it is crisp at any size and needs no icon font. */
const CHEVRON_TURN = { left: '45deg', right: '-135deg', up: '135deg', down: '-45deg' } as const;

/** A chevron drawn with two borders. `up` is the send mark; `down` opens a chip or a folded step. */
export function Chevron({ color, dir = 'left', size = SPACE.md }: { color: string; dir?: 'left' | 'right' | 'up' | 'down'; size?: number }) {
  const w = HAIRLINE * 2.5;
  const shift = dir === 'left' ? size * 0.25 : dir === 'right' ? -size * 0.25 : 0;
  return (
    <View style={{ width: size, height: size, justifyContent: 'center', alignItems: 'center' }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={{ width: size * 0.62, height: size * 0.62, borderLeftWidth: w, borderBottomWidth: w, borderColor: color, transform: [{ rotate: CHEVRON_TURN[dir] }], marginLeft: shift }} />
    </View>
  );
}

/** The name Back shows: the screen this one was opened from. */
export function placeTitle(place: Place, sessions: Readonly<Record<string, Session>>, projects: ReadonlyArray<{ id: string; name: string }>): string {
  const r = place.route;
  if (r.name === 'inbox') return PHONE_V2.tabs.find((t) => t.id === place.tab)?.label ?? N.inbox;
  if (r.name === 'chat') return sessions[r.id]?.title || GLOSSARY.newChat;
  if (r.name === 'project') return projects.find((p) => p.id === r.id)?.name ?? N.project;
  if (r.name === 'new-chat') return GLOSSARY.newChat;
  if (r.name === 'results') return N.results;
  if (r.name === 'result') return A.result;
  if (r.name === 'usage') return PHONE_USAGE.copy.title;
  return PHONE_REMOTE.v2.settings.title;
}

/** Compact nav bar: chevron and the previous screen (sized to that text), then a left-aligned title that takes the rest. */
export function Bar({ title, subtitle, onBack, backLabel, action }: { title: string; subtitle?: string | undefined; onBack?: (() => void) | undefined; backLabel?: string; action?: ReactNode }) {
  const { c } = useTheme();
  const history = useApp((x) => x.history);
  const sessions = useApp((x) => x.sessions);
  const projects = useApp((x) => x.projects);
  const prev = history?.[history.length - 1];
  const from = backLabel ?? (prev ? placeTitle(prev, sessions, projects) : A.back);
  return (
    <View>
      <View style={[s.bar, { borderBottomColor: c.separator }]}>
        {onBack ? (
          <Pressable accessibilityRole="button" accessibilityLabel={`${A.back}, ${from}`} onPress={onBack} testID="bar-back" hitSlop={SPACE.sm}
            style={({ pressed }) => [s.back, pressed ? s.pressed : null]}>
            <Chevron color={c.accent} size={SPACE.lg + SPACE.xs} />
            <T style={[TYPE.body, s.backWord, { color: c.accent }]} numberOfLines={1}>{from}</T>
          </Pressable>
        ) : null}
        <View style={s.barTitle}>
          <T style={[TYPE.headline, { color: c['foreground-strong'] }]} numberOfLines={1} accessibilityRole="header">{title}</T>
          {subtitle ? <T style={[TYPE.caption, { color: c['muted-foreground'] }]} numberOfLines={1}>{subtitle}</T> : null}
        </View>
        {action ? <View style={s.barAction}>{action}</View> : null}
      </View>
      <ConnectionLine />
    </View>
  );
}

/** Large title that becomes the inline bar once `compact` (the list has scrolled). */
export function LargeHeader({ title, action, compact }: { title: string; action?: ReactNode; compact?: boolean }) {
  const { c } = useTheme();
  return (
    <View>
      <View style={[s.largeHeader, compact ? s.largeCompact : null, compact ? { borderBottomColor: c.separator } : null]}>
        <T testID={compact ? 'title-compact' : 'title-large'} style={[compact ? TYPE.headline : TYPE.largeTitle, s.grow, { color: c['foreground-strong'] }]} accessibilityRole="header" numberOfLines={1}>{title}</T>
        {action}
      </View>
      <ConnectionLine />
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

type Kind = 'primary' | 'secondary' | 'tinted' | 'plain' | 'quiet' | 'danger';
/**
 * Buttons. primary: accent fill (one per screen). secondary: neutral fill. tinted: soft accent fill. plain: accent text only.
 * quiet: plain text in the body colour. danger: soft red fill (Stop). `big` = the iOS large button (50 pt), else 44 pt.
 */
export function Btn({ label, onPress, kind = 'secondary', big, disabled, testID, style, accessibilityLabel, icon }: {
  label: string; onPress: () => void; kind?: Kind; big?: boolean; disabled?: boolean; testID: string; style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string; icon?: ReactNode;
}) {
  const { c } = useTheme();
  const bg = kind === 'primary' ? c.accent : kind === 'secondary' ? c.muted : kind === 'tinted' ? c['accent-tint'] : kind === 'danger' ? c['error-surface'] : 'transparent';
  const fg = kind === 'primary' ? c['on-accent'] : kind === 'tinted' || kind === 'plain' ? c.accent : kind === 'danger' ? c['error-foreground'] : c.foreground;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress} testID={testID}
      style={({ pressed }) => [s.btn, big ? s.btnBig : null, kind === 'plain' || kind === 'quiet' ? s.btnBare : null, { backgroundColor: bg, opacity: disabled ? 0.4 : pressed ? 0.7 : 1 }, style]}>
      {icon}
      <T style={[big ? TYPE.headline : [TYPE.body, SEMIBOLD], { color: fg }]} numberOfLines={1}>{label}</T>
    </Pressable>
  );
}

/** A selectable capsule (New chat: project, agent, mode). Selected = tinted accent with an accent edge. */
export function Chip({ label, on, onPress, testID }: { label: string; on: boolean; onPress: () => void; testID: string }) {
  const { c } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: on }} onPress={onPress} testID={testID}
      style={({ pressed }) => [s.chip, { backgroundColor: on ? c['accent-tint'] : c.card, borderColor: on ? c.accent : c.separator }, pressed ? s.pressed : null]}>
      <T style={[TYPE.subhead, on ? SEMIBOLD : null, { color: on ? c.accent : c.foreground }]} numberOfLines={1}>{label}</T>
    </Pressable>
  );
}

/** A section heading above a grouped list. `tone="needs"` is the Needs you heading (the one amber heading). */
export function SectionTitle({ title, count, inset = true, tone }: { title: string; count?: number; inset?: boolean; tone?: 'needs' | undefined }) {
  const { c } = useTheme();
  return (
    <T style={[TYPE.footnote, s.section, inset ? null : s.flush, tone === 'needs' ? SEMIBOLD : null, { color: tone === 'needs' ? c['attn-needs-foreground'] : c['muted-foreground'] }]} accessibilityRole="header">
      {title.toUpperCase()}{count ? `  ${count}` : ''}
    </T>
  );
}

/**
 * An inset grouped list. Needs you stays a neutral card: the amber is the section title and one dot per row.
 * A risk word is a pill on the title line, not a second amber wash on the card.
 */
export function Group({ children, tone, testID }: { children: ReactNode; tone?: 'needs' | 'error'; testID?: string }) {
  const { c } = useTheme();
  const look = tone === 'error' ? { backgroundColor: c['error-surface'], borderColor: c.error, borderWidth: HAIRLINE } : { backgroundColor: c.card };
  return <View style={[s.group, look]} testID={testID} accessibilityLabel={tone === 'needs' ? 'needs' : undefined}>{children}</View>;
}

/**
 * A list row: a top line (CLI mark, project, age), the chat title, and what happened. Tapping opens it (chevron). `first` hides
 * the hairline above; `strong` bolds the title (an unread reply). The row is at least 44 pt tall.
 */
export function Row({ title, eyebrow, kind, age, detail, detailTone, detailLines = 2, detailMark, flag, strong, first, onPress, testID, accessory }: {
  title: string; eyebrow?: string | undefined; kind?: string | undefined; age?: string | undefined; detail?: string | undefined;
  detailTone?: 'needs' | 'error' | 'new' | undefined; detailLines?: number; detailMark?: string | undefined; flag?: string | undefined; strong?: boolean; first?: boolean; onPress: () => void; testID: string; accessory?: ReactNode;
}) {
  const { c } = useTheme();
  const detailColor = detailTone === 'needs' ? c['attn-needs-foreground'] : detailTone === 'error' ? c['error-foreground'] : detailTone === 'new' ? c.foreground : c['muted-foreground'];
  return (
    <Pressable accessibilityRole="button" onPress={onPress} testID={testID} style={({ pressed }) => [s.row, pressed ? { backgroundColor: c.hover } : null]}>
      {!first ? <View style={[s.rowLine, { backgroundColor: c.separator }]} /> : null}
      <View style={s.rowMain}>
        {eyebrow || age || kind ? (
          <View style={s.rowTop}>
            {kind ? <CliMark kind={kind} /> : null}
            <T style={[TYPE.footnote, s.grow, { color: c['muted-foreground'] }]} numberOfLines={1}>{eyebrow ?? ''}</T>
            {age ? <T style={[TYPE.footnote, { color: c['subtle-foreground'] }]}>{age}</T> : null}
          </View>
        ) : null}
        <View style={s.rowTitle}>
          <T style={[strong ? TYPE.headline : TYPE.body, s.shrink, { color: c['foreground-strong'] }]} numberOfLines={1}>{title}</T>
          {flag ? <Tag text={flag} tone={detailTone === 'error' ? 'error' : 'needs'} /> : null}
        </View>
        {detail ? (
          <View style={s.rowDetail}>
            {detailTone ? <View style={[s.dot, s.dotLine, { backgroundColor: detailTone === 'new' ? c.accent : detailColor }]} /> : null}
            <T style={[TYPE.subhead, s.grow, { color: detailTone === 'needs' ? c['muted-foreground'] : detailColor }]} numberOfLines={detailLines}>{markText(detail, detailMark, c.accent)}</T>
          </View>
        ) : null}
      </View>
      {accessory ?? <Chevron color={c['subtle-foreground']} dir="right" size={SPACE.md} />}
    </Pressable>
  );
}

/** A row that only informs (no press, no chevron). A branch name is one of these. */
export function InfoRow({ title, detail, first, testID }: { title: string; detail?: string | undefined; first?: boolean; testID: string }) {
  const { c } = useTheme();
  return (
    <View accessibilityRole="text" testID={testID} style={s.row}>
      {!first ? <View style={[s.rowLine, { backgroundColor: c.separator }]} /> : null}
      <View style={s.rowMain}>
        <T style={[TYPE.body, { color: c['foreground-strong'] }]} numberOfLines={1}>{title}</T>
        {detail ? <T style={[TYPE.subhead, { color: c['muted-foreground'] }]} numberOfLines={2}>{detail}</T> : null}
      </View>
    </View>
  );
}

/** Which CLI a chat runs on: the shared two-letter mark (Cc, Cu, Ge, Gk, Ag), named in words for VoiceOver. */
export function CliMark({ kind }: { kind: string }) {
  const { c } = useTheme();
  const color = c['muted-foreground'];
  const marks = CLI_MARK.marks as Readonly<Record<string, string>>;
  const names = CLI_MARK.names as Readonly<Record<string, string>>;
  const letters = marks[kind] ?? kind.slice(0, 2);
  const name = names[kind] ?? kind;
  return (
    <View style={[s.mark, { borderColor: color }]} accessibilityLabel={CLI_MARK.copy.label(name)} accessible>
      <T style={[TYPE.caption, SEMIBOLD, { color }]} maxFontSizeMultiplier={1}>{letters}</T>
    </View>
  );
}

/** A small inline pill (risk word, New reply). It sits on the title line and does not take a row of its own. */
export function Tag({ text, tone = 'quiet' }: { text: string; tone?: 'quiet' | 'needs' | 'error' | 'new' }) {
  const { c } = useTheme();
  const fg = tone === 'needs' ? c['attn-needs-foreground'] : tone === 'error' ? c['error-foreground'] : tone === 'new' ? c.foreground : c['muted-foreground'];
  const bg = tone === 'needs' ? c['warning-surface'] : tone === 'error' ? c['error-surface'] : tone === 'new' ? c['accent-tint'] : 'transparent';
  return (
    <View style={[s.tag, tone !== 'quiet' ? { backgroundColor: bg, borderColor: fg } : null]}>
      <T style={[TYPE.caption, { color: fg }]}>{text}</T>
    </View>
  );
}

/** Bold the matched words inside a snippet. The rest stays plain. */
export function markText(text: string, mark: string | undefined, color: string): ReactNode {
  const q = mark?.trim();
  if (!q) return text;
  const parts = text.split(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'ig'));
  return parts.map((part, i) => part.toLowerCase() === q.toLowerCase()
    ? <T key={i} style={[TYPE.subhead, SEMIBOLD, { color }]}>{part}</T>
    : part);
}

/** A calm centred state: an icon, a title, one line, and at most one action. */
export function EmptyState({ title, hint, busy, testID, actionLabel, onAction }: { title: string; hint?: string; busy?: boolean; testID?: string; actionLabel?: string; onAction?: () => void }) {
  const { c } = useTheme();
  return (
    <View style={s.emptyState} testID={testID}>
      <View style={[s.emptyIcon, { borderColor: c.separator, backgroundColor: c.card }]} accessibilityElementsHidden>
        <View style={[s.dot, { backgroundColor: c['muted-foreground'] }]} />
      </View>
      {busy ? <ActivityIndicator color={c['muted-foreground']} /> : null}
      <T style={[TYPE.title3, s.center, { color: c['foreground-strong'] }]}>{title}</T>
      {hint ? <T style={[TYPE.subhead, s.center, { color: c['muted-foreground'] }]}>{hint}</T> : null}
      {actionLabel && onAction ? <Btn kind="tinted" label={actionLabel} onPress={onAction} testID={`${testID}-action`} /> : null}
    </View>
  );
}

/** List-shaped placeholders so the inbox does not jump from a spinner to rows. */
export function SkeletonRows({ testID, rows = 4 }: { testID: string; rows?: number }) {
  const { c } = useTheme();
  return (
    <Group testID={testID}>
      {Array.from({ length: rows }, (_, i) => (
        <View key={i} style={s.row} accessibilityElementsHidden>
          {!i ? null : <View style={[s.rowLine, { backgroundColor: c.separator }]} />}
          <View style={s.rowMain}>
            <View style={[s.bone, { width: '46%', backgroundColor: c.muted }]} />
            <View style={[s.bone, s.boneShort, { backgroundColor: c.muted }]} />
          </View>
        </View>
      ))}
    </Group>
  );
}

/** One search box: 44 pt, the hairline and control radius every other field uses, a clear, and Cancel while it is focused. */
export function SearchField({ value, onChange, placeholder, testID, onCancel }: { value: string; onChange: (v: string) => void; placeholder: string; testID: string; onCancel?: () => void }) {
  const { c } = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View style={s.searchRow}>
      <View style={[s.searchBox, { backgroundColor: c.card, borderColor: c.separator }]}>
        <View style={[s.dot, { backgroundColor: c['muted-foreground'] }]} accessibilityElementsHidden />
        <TextInput style={[TYPE.body, s.grow, { color: c.foreground, padding: 0 }]} value={value} onChangeText={onChange} autoCapitalize="none" autoCorrect={false}
          returnKeyType="search" maxFontSizeMultiplier={MAX_SCALE} placeholder={placeholder} placeholderTextColor={c['subtle-foreground']} accessibilityLabel={placeholder}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} testID={testID} />
        {value.length > 0 ? (
          <Pressable accessibilityRole="button" accessibilityLabel={PHONE_V2.copy.search.cancel} onPress={() => onChange('')} testID={`${testID}-clear`} hitSlop={SPACE.sm}>
            <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>×</T>
          </Pressable>
        ) : null}
      </View>
      {focused && onCancel ? <Btn kind="plain" label={PHONE_V2.copy.search.cancel} onPress={onCancel} testID={`${testID}-cancel`} /> : null}
    </View>
  );
}

/** Inbox / Activity usage: a short meter, the words, and a chevron. At least 44 pt. */
export function UsageGlance({ text, percent, onPress }: { text: string; percent: number; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} testID="usage-glance" style={({ pressed }) => [s.glance, pressed ? { backgroundColor: c.hover } : null]}>
      <View style={[s.glanceTrack, { backgroundColor: c.muted }]}>
        <View style={[s.glanceFill, { width: `${Math.min(100, Math.max(0, percent))}%`, backgroundColor: c.accent }]} />
      </View>
      <T style={[TYPE.subhead, s.shrink, { color: c.foreground }]} numberOfLines={1}>{text}</T>
      <Chevron color={c['subtle-foreground']} dir="right" size={SPACE.md} />
    </Pressable>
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
  return st === 'working' ? A.working : st === 'needs_you' ? A.waiting : st === 'error' ? A.failed : null;
}

const SEC = 1000;
const MIN = 60;
const HOUR = 3600;
const DAY = 86400;
/** The web phone app's compact age (`45s`, `3m`, `2h`, `4d`). */
export function ago(ms: number, now = Date.now()): string {
  const x = Math.max(0, Math.round((now - ms) / SEC));
  if (x < MIN) return `${x}s`;
  if (x < HOUR) return `${Math.round(x / MIN)}m`;
  if (x < DAY) return `${Math.round(x / HOUR)}h`;
  return `${Math.round(x / DAY)}d`;
}

/** One quiet capsule under the header while the socket is not up (never a modal; the screen under it keeps what it showed). */
export function ConnectionLine() {
  const { c } = useTheme();
  const conn = useApp((x) => x.conn);
  const since = useApp((x) => x.offlineSince);
  const paired = useApp((x) => (x.hosts?.length ?? 0) > 0);
  // Nothing to connect to before pairing (the pairing screen says what to do).
  if (conn === 'online' || !paired) return null;
  const text = conn === 'unpaired' ? A.unpaired : conn === 'connecting' ? A.connecting
    : since ? N.lastSeen(new Date(since).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })) : A.offline;
  const bad = conn === 'unpaired';
  return (
    <View style={[s.conn, { backgroundColor: bad ? c['error-surface'] : c.muted }]} testID={`conn-${conn}`} accessibilityRole="alert">
      {conn === 'connecting' ? <ActivityIndicator size="small" color={c['muted-foreground']} /> : <View style={[s.dot, { backgroundColor: bad ? c.error : c['attn-running'] }]} />}
      <T style={[TYPE.footnote, s.shrink, { color: bad ? c['error-foreground'] : c['muted-foreground'] }]}>{text}</T>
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
  bar: { flexDirection: 'row', alignItems: 'center', minHeight: HIT, paddingHorizontal: SPACE.sm, paddingVertical: SPACE.xs, borderBottomWidth: HAIRLINE },
  back: { flexDirection: 'row', alignItems: 'center', flexGrow: 0, flexShrink: 1, maxWidth: '42%', minHeight: HIT, gap: SPACE.xs / 2, paddingRight: SPACE.xs },
  backWord: { flexShrink: 1 },
  barAction: { flexGrow: 0, flexShrink: 0, alignItems: 'flex-end', justifyContent: 'center' },
  barTitle: { flex: 1, alignItems: 'flex-start', justifyContent: 'center', minWidth: 0 },
  largeHeader: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', paddingHorizontal: SPACE.lg, paddingTop: SPACE.sm, paddingBottom: SPACE.xs, gap: SPACE.sm },
  largeCompact: { alignItems: 'center', minHeight: HIT, paddingTop: 0, borderBottomWidth: HAIRLINE },
  btn: { minHeight: HIT, paddingHorizontal: SPACE.lg, borderRadius: RADIUS.control, flexDirection: 'row', gap: SPACE.sm, alignItems: 'center', justifyContent: 'center' },
  btnBig: { minHeight: BIG, borderRadius: RADIUS.button },
  btnBare: { paddingHorizontal: SPACE.sm },
  chip: { minHeight: HIT, paddingHorizontal: SPACE.lg, borderRadius: RADIUS.pill, borderWidth: HAIRLINE, alignItems: 'center', justifyContent: 'center' },
  section: { marginTop: SPACE.xl, marginBottom: SPACE.sm, marginHorizontal: SPACE.lg + SPACE.lg, letterSpacing: 0.3 },
  flush: { marginHorizontal: SPACE.xs, marginTop: SPACE.sm, marginBottom: 0 },
  listTop: { paddingTop: SPACE.sm },
  group: { marginHorizontal: SPACE.lg, borderRadius: RADIUS.card, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md, minHeight: HIT, paddingVertical: SPACE.md, paddingLeft: SPACE.lg, paddingRight: SPACE.md },
  rowLine: { position: 'absolute', top: 0, left: SPACE.lg, right: 0, height: HAIRLINE },
  rowMain: { flex: 1, gap: SPACE.xs / 2 },
  rowTitle: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  rowDetail: { flexDirection: 'row', alignItems: 'flex-start', gap: SPACE.sm, marginTop: SPACE.xs / 2 },
  mark: { minWidth: SPACE.lg + SPACE.sm, height: SPACE.lg + SPACE.xs, paddingHorizontal: SPACE.xs, borderRadius: SPACE.sm + SPACE.xs / 2, borderWidth: HAIRLINE * 1.5, alignItems: 'center', justifyContent: 'center' },
  tag: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: SPACE.xs, borderWidth: HAIRLINE, borderRadius: RADIUS.pill, paddingHorizontal: SPACE.sm, paddingVertical: SPACE.xs / 2 },
  dot: { width: SPACE.sm, height: SPACE.sm, borderRadius: SPACE.xs },
  /** Centres a dot on the first line of subhead text. */
  dotLine: { marginTop: (TYPE.subhead.lineHeight! - SPACE.sm) / 2 },
  conn: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, alignSelf: 'center', marginTop: SPACE.sm, marginHorizontal: SPACE.lg, paddingVertical: SPACE.xs + SPACE.xs / 2, paddingHorizontal: SPACE.md, borderRadius: RADIUS.pill },
  empty: { marginHorizontal: SPACE.lg, marginVertical: SPACE.sm },
  emptyState: { alignItems: 'center', justifyContent: 'center', gap: SPACE.sm, paddingHorizontal: SPACE.xxl, paddingVertical: SPACE.xxl },
  emptyIcon: { width: HIT, height: HIT, borderRadius: HIT / 2, borderWidth: HAIRLINE, alignItems: 'center', justifyContent: 'center' },
  bone: { height: SPACE.sm, borderRadius: RADIUS.control },
  boneShort: { width: '72%', marginTop: SPACE.sm },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  searchBox: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: HIT, borderWidth: HAIRLINE, borderRadius: RADIUS.control, paddingHorizontal: SPACE.md },
  glance: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: HIT, marginHorizontal: SPACE.lg, paddingHorizontal: SPACE.md, paddingVertical: SPACE.sm },
  glanceTrack: { width: SPACE.xxl, height: SPACE.sm, borderRadius: RADIUS.pill, overflow: 'hidden' },
  glanceFill: { height: SPACE.sm },
  pad: { padding: SPACE.lg, gap: SPACE.md },
});
