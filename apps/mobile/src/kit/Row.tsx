import type { LimitBar } from '@idx/protocol/limit-view';
import { limitTone, limitWords } from './LimitBar';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Easing, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { AGENT_CHOICE_LABEL, CLI_MARK } from '@idx/protocol/config';
import { BrandMark, isBrandIcon } from '../BrandMark';
import { HAIRLINE, HIT, MEDIUM, RADIUS, SEMIBOLD, SPACE, TYPE, useReduceMotion, useTheme } from '../theme';
import { Chevron, Icon, IconTile, T, type IconName } from './base';
import { HeldMenu, heldOnly, menuAccess, type MenuItem } from './ContextMenu';
import { tapHaptic } from '../haptic';
import { Badge } from './Chip';
import { Loader } from './Surfaces';
import { PHONE_INBOX } from '@idx/protocol/config-phone-inbox';
import { useProbe } from '../probe';

/**
 * IDX-1164 (wave 3, lane K5): the native Row on the shared contract (`KIT.Row`): `list` and `nav` (a chevron), `selectable` (a check when picked) and
 * `setting` (informs, or carries a control). One minimum height (`ROW_SIZES.md`, 56 pt) and one pressed state for every list in the app. `children`
 * replaces the standard title lines when a row needs its own content (a tool step, a note); the hairline, the height, the press and the role stay.
 */
export const ROW_VARIANTS = ['list', 'setting', 'selectable', 'nav'] as const;
export type RowVariant = (typeof ROW_VARIANTS)[number];
export const ROW_SIZES = { md: 56, lg: 64 } as const;
/** The status column before a chat title (a spinner, a dot). */
const LEAD = SPACE.lg;

/** One breath of the working rail, in and out (ms). */
const BREATH_MS = 2400;
/** The 3 pt state rail at a row's left edge: amber needs you, red failed, steel working (breathing; held still under Reduce Motion). Colour is never the only cue: the glyph and the word say it too. */
function StateRail({ color, breathe }: { color: string; breathe: boolean }) {
  const reduce = useReduceMotion();
  const o = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!breathe || reduce) { o.setValue(1); return undefined; }
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(o, { toValue: 0.35, duration: BREATH_MS / 2, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      Animated.timing(o, { toValue: 1, duration: BREATH_MS / 2, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
    ]));
    loop.start();
    return () => { loop.stop(); };
  }, [breathe, reduce, o]);
  return <Animated.View style={[st.rail, { backgroundColor: color, opacity: o }]} testID="state-rail" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />;
}

/** The agent's name for a chat kind (a plain terminal chat is the terminal). */
export function cliName(raw: string): string {
  const kind = raw === 'shell' ? 'terminal' : raw;
  return (AGENT_CHOICE_LABEL as Readonly<Record<string, string>>)[kind] ?? (CLI_MARK.names as Readonly<Record<string, string>>)[kind] ?? kind;
}

/** Which CLI a chat runs on: the company mark (ticket 813), with the name for VoiceOver. */
export function CliMark({ kind: raw }: { kind: string }) {
  const { c } = useTheme();
  // A plain terminal chat draws the terminal mark rather than two letters.
  const kind = raw === 'shell' ? 'terminal' : raw;
  const name = (AGENT_CHOICE_LABEL as Readonly<Record<string, string>>)[kind] ?? (CLI_MARK.names as Readonly<Record<string, string>>)[kind] ?? kind;
  if (!isBrandIcon(kind)) return <T style={[TYPE.caption, { color: c['muted-foreground'] }]} numberOfLines={1}>{name.slice(0, 2)}</T>;
  return <BrandMark id={kind} size={14} mono={c['muted-foreground']} />;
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

export interface RowProps {
  title?: string; eyebrow?: string | undefined; kind?: string | undefined; age?: string | undefined; detail?: string | undefined;
  detailTone?: 'needs' | 'error' | 'new' | 'running' | undefined; detailLines?: number; detailMark?: string | undefined; flag?: string | undefined; strong?: boolean;
  /** Hides the hairline above (the first row of a group). */
  first?: boolean | undefined; onPress?: (() => void) | undefined; /** The finger is down (a chat's row): what the page needs is read before it slides in. */ onPressIn?: (() => void) | undefined; testID: string; accessory?: ReactNode; variant?: RowVariant; selected?: boolean;
  accessibilityLabel?: string | undefined; accessibilityHint?: string | undefined; accessibilityState?: { expanded?: boolean; selected?: boolean } | undefined; /** Shown, but does nothing: the Mac cannot do this yet. */ disabled?: boolean; children?: ReactNode;
  /** A line under the detail (the pull request chip on a Done row). */
  footer?: ReactNode;
  /** `radio` for a one-of-many list (Appearance). */
  role?: 'button' | 'radio';
  /** Long-press context menu (Open, Later, Copy). Omit it and the row is a plain press. */
  menu?: readonly MenuItem[];
  /** A leading symbol tile (Settings rows). */
  icon?: IconName;
  /** A chat on an account near or at its limit: the one limit bar rule's figure ("9% left" / "Limit reached") in its state colour, with a small gauge glyph. */
  gauge?: LimitBar | undefined;
  /** Chat rows: more quiet facts after the project and the time ("2 files"). */
  note?: string | undefined;
  /** Chat rows: `detail` leads the second line (what it asks, what it does now), before the project and the time. */
  detailFirst?: boolean;
  /** Chat rows: a third line in the same column (the command it wants to run). */
  line?: ReactNode;
  /** Chat rows: the one action at the right, 44 pt, centred. It is its own target: a tap anywhere else is the row's. */
  trailing?: ReactNode;
  /** Chat rows: he pinned it. */
  pinned?: boolean;
  /** IDX-1592: a third quiet line for a chat that needs the Mac ("Needs the Mac · terminal chat"). */
  macLine?: string | undefined;
  /** Ticket 2001: a chat on one line: the title, then its one mark (`detail` as the word, `detailTone` as the shape). */
  oneLine?: boolean;
  /** One-line rows: what tells this chat from another with the same title, after the title. */
  apart?: string | undefined;
  /** The head of the long-press menu (what a one-line row leaves out). */
  menuTitle?: string | undefined;
  /** Chat rows: a card of its own, the `footer` buttons inside it and clear of the area that opens the chat. */
  card?: boolean;
  /** Cards: `detail` is words of any length (a question, an error): at most this many lines, on their own, the project and age under them. */
  detailCap?: number | undefined;
}

/** One list row. A chat (`kind` given) and everything else are two layouts on one contract. */
export function Row(p: RowProps) {
  if (p.kind === undefined || (p.variant !== undefined && p.variant !== 'list')) return <PlainRow {...p} />;
  return p.oneLine ? <LineRow {...p} /> : <ChatRow {...p} kind={p.kind} />;
}

/** A row's commands: the system menu on a long press, and the same entries as VoiceOver actions on the row. */
function rowMenu(menu: readonly MenuItem[] | undefined) {
  const items = menu ?? [];
  return { items, props: items.length > 0 ? { onLongPress: heldOnly, ...menuAccess(items) } : null };
}

/** How far a chat row's touch area reaches under the action at its right (the action itself wins). */
const REACH = SPACE.xxl * 5;
/** Text this large (the first accessibility size) puts a row's button under its words. */
const ACTION_UNDER_SCALE = 1.5;

/** The mark of a one-line row, a shape and a word: a triangle needs you, a still ring works, a dot is a new reply. Only the first is amber. */
function LineMark({ word, tone }: { word: string; tone: RowProps['detailTone'] }) {
  const { c } = useTheme();
  const ink = tone === 'needs' ? c['attn-text'] : tone === 'new' ? c['foreground-strong'] : c['ink-3'];
  return (
    <View style={st.lineMark}>
      {tone === 'needs' ? <Icon name="warn" color={c.attn} size={TYPE.footnote.fontSize!} />
        : <View style={tone === 'new' ? [st.dot, { backgroundColor: ink }] : [st.ring, { borderColor: ink }]} />}
      <T style={[TYPE.secondary, { color: ink }]} numberOfLines={1}>{word}</T>
    </View>
  );
}

/** A chat row names its agent by its mark where it is not the default one (as in the Mac's lists). */
function AgentMark({ kind }: { kind: string | undefined }) {
  const { c } = useTheme();
  const id = kind === 'shell' ? 'terminal' : kind;
  return id && id !== CLI_MARK.fallbackDefault && isBrandIcon(id) ? <BrandMark id={id} size={14} mono={c['ink-3']} /> : null;
}

/**
 * Ticket 2001: a chat in a browsing list: one line, at least a touch target tall. What tells two same-titled chats apart goes under the title,
 * whole: cut short, both rows would read the same. At large text the title takes two lines and the state mark goes under it.
 */
function LineRow({ title = '', kind, detail, detailTone, apart, menu, menuTitle, onPress, onPressIn, testID, accessibilityLabel }: RowProps) {
  const { c } = useTheme();
  const { fontScale } = useWindowDimensions();
  const large = fontScale >= PHONE_INBOX.stackScale;
  const under = fontScale >= ACTION_UNDER_SCALE;
  const m = rowMenu(menu);
  const probe = useProbe('target', testID, accessibilityLabel ?? title, { row: true });
  const mark = detail ? <LineMark word={detail} tone={detailTone} /> : null;
  const extra = apart ? <T style={[TYPE.secondary, { color: c['ink-3'] }]}>{apart}</T> : null;
  return (
    <Pressable ref={probe} accessibilityRole="button" accessibilityLabel={accessibilityLabel} onPress={onPress} onPressIn={onPressIn} {...m.props} testID={testID}
      style={({ pressed }) => [st.oneLine, under ? st.oneLineStacked : null, pressed ? { backgroundColor: c.pressed } : null]}>
      <View style={under ? st.oneLineText : st.oneLineTitle}>
        <View style={st.lineHead}>
          <AgentMark kind={kind} />
          <T style={[TYPE.rowTitle, MEDIUM, st.shrink, { color: c['foreground-strong'] }]} numberOfLines={large ? 2 : 1} cutOk>{title}</T>
        </View>
        {extra}
      </View>
      {mark}
      <HeldMenu items={m.items} testID={`${testID}-menu`} title={menuTitle} />
    </Pressable>
  );
}

/**
 * ticket 1904: a chat. Everything starts on the page's left edge: the title, then one quiet line (project, time, facts, the state in words; only the state words
 * are coloured), and a third line where one is needed. The agent is named by its mark where it is not the default one (as in the Mac's lists).
 */
function ChatRow({ title = '', eyebrow, kind, age, note, detail, detailTone, detailLines = 2, detailMark, strong, detailFirst, line, trailing, pinned, onPress, onPressIn, testID, accessibilityLabel, accessibilityHint, accessibilityState, disabled, footer, menu, gauge, macLine, card, detailCap }: RowProps & { kind: string }) {
  const { c } = useTheme();
  // Ticket 1899: at large text sizes a title and its quiet line take a second line instead of being cut.
  const { fontScale } = useWindowDimensions();
  const lines = fontScale >= PHONE_INBOX.stackScale ? 2 : 1;
  // From the accessibility sizes up the action stands under the words: beside them it left two words to a line.
  const below = !!trailing && fontScale >= ACTION_UNDER_SCALE;
  const [pressed, setPressed] = useState(false);
  const m = rowMenu(menu);
  const probe = useProbe('target', testID, accessibilityLabel ?? title, { row: true });
  const preview = detailLines > 2;
  const words = preview ? '' : detail ?? '';
  const quiet = [eyebrow, age, note].filter(Boolean).join(' \u00b7 ');
  const tone = detailTone === 'error' ? c['danger-text'] : detailTone === 'needs' ? c['attn-text'] : detailTone === 'new' ? c['foreground-strong'] : c['ink-3'];
  const state = words ? <T style={[TYPE.secondary, TYPE.num, { color: tone }]}>{markText(words, detailMark, c['foreground-strong'])}</T> : null;
  const dot = quiet && words ? ' \u00b7 ' : '';
  const marked = kind !== CLI_MARK.fallbackDefault;
  // A row with an action or a third line is a little taller.
  const tall = trailing || line ? st.chatTall : null;
  const text = (
    <View style={st.chatMain}>
      <T style={[TYPE.rowTitle, strong ? SEMIBOLD : MEDIUM, { color: c['foreground-strong'] }]} numberOfLines={lines} cutOk>{title}</T>
      {quiet || state || marked ? (
        <View style={st.chatLine}>
          <AgentMark kind={kind} />
          <T style={[TYPE.secondary, TYPE.num, st.shrink, { color: c['ink-3'] }]} numberOfLines={card ? detailCap : lines} cutOk>{detailCap ? state : detailFirst ? <>{state}{dot}{quiet}</> : <>{quiet}{dot}{state}</>}{!quiet && !state ? cliName(kind) : null}</T>
        </View>
      ) : null}
      {detailCap && quiet ? <T style={[TYPE.secondary, TYPE.num, { color: c['ink-3'] }]} numberOfLines={lines} cutOk>{quiet}</T> : null}
      {preview && detail ? <T style={[TYPE.secondary, { color: c['ink-2'] }]} numberOfLines={detailLines} cutOk>{markText(detail, detailMark, c['foreground-strong'])}</T> : null}
      {line}
      {macLine ? <T style={[TYPE.secondary, { color: c['ink-3'] }]} numberOfLines={lines} cutOk testID={`${testID}-mac`}>{macLine}</T> : null}
    </View>
  );
  const end = (
    <>
      {gauge !== undefined ? <View style={st.gauge} accessible accessibilityLabel={limitWords(gauge)} testID={`${testID}-gauge`}><Icon name="gauge" color={limitTone(c, gauge.state).text} size={TYPE.footnote.fontSize!} /><T style={[TYPE.metaStrong, TYPE.num, { color: limitTone(c, gauge.state).text }]}>{gauge.figure}</T></View> : null}
      {pinned ? <Icon name="pin" color={c['ink-3']} size={SPACE.lg} /> : null}
    </>
  );
  // Ticket 1899: chips sit under the row, outside its press (VoiceOver reaches each one).
  const under = footer ? <View style={card ? st.cardFooter : st.chatFooter}>{footer}</View> : null;
  const reach = trailing && !below ? { top: 0, bottom: 0, left: 0, right: REACH } : undefined;
  if (!onPress) return <View><View accessibilityRole="text" accessibilityLabel={accessibilityLabel} testID={testID} style={[st.chatRow, st.chatPad, tall]}>{text}{end}</View>{under}</View>;
  return (
    <View style={card ? [st.card, { backgroundColor: c.raised }] : null}>
      <View style={[below ? null : st.chatRow, pressed ? { backgroundColor: c.pressed } : null]}>
        <Pressable ref={probe} accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityHint={accessibilityHint} accessibilityState={{ ...accessibilityState, ...(disabled ? { disabled: true } : null) }} disabled={disabled}
          onPress={onPress} onPressIn={() => { setPressed(true); onPressIn?.(); }} onPressOut={() => setPressed(false)} {...m.props} testID={testID} hitSlop={reach} style={[below ? st.chatRow : st.chatPress, st.chatPad, tall, trailing && !below ? st.chatPressNarrow : null]}>
          {text}{end}
          <HeldMenu items={m.items} testID={`${testID}-menu`} hitSlop={reach} />
        </Pressable>
        {trailing ? <View style={below ? st.chatActionBelow : st.chatAction} pointerEvents="box-none">{trailing}</View> : null}
      </View>
      {under}
    </View>
  );
}

/**
 * A row that is not a chat: the title first (full width, with its age), then what happened behind a status dot. The dot has its own 16 pt column, so every
 * line starts on the same edge. `strong` bolds the title.
 */
function PlainRow({ title = '', eyebrow, age, detail, detailTone, detailLines = 2, detailMark, flag, strong, first, onPress, testID, accessory, variant = 'list', selected, accessibilityLabel, accessibilityHint, accessibilityState, disabled, children, role = 'button', footer, menu, icon, gauge }: RowProps) {
  const { c } = useTheme();
  // PH6 (phone web, mirrored): Working draws the loader glyph, an unread reply a dot at the row's right edge; needs and failed keep their dots.
  // IDX-1256: one status mark per row, in a fixed 16 pt column before the title: working spins, needs you and failed are dots in
  // their status colour, an unread reply is a dot in the link blue. Done and idle draw nothing.
  const dotColor = detailTone === 'needs' ? c.attn : detailTone === 'error' ? c.danger : detailTone === 'new' ? c.link : null;
  const detailColor = detailTone === 'error' ? c['danger-text'] : detailTone === 'needs' ? c['attn-text'] : detailTone === 'new' ? c.foreground : c['ink-2'];
  // Failed draws an exclamation glyph (not a dot), so the state reads without colour.
  const railColor = detailTone === 'needs' ? c.attn : detailTone === 'error' ? c.danger : detailTone === 'running' ? c.accent : null;
  const marked = dotColor !== null || detailTone === 'running';
  const trailing = accessory !== undefined ? accessory
    : variant === 'setting' ? null
    : variant === 'selectable' ? (selected ? <Check color={c.accent} /> : null)
    : <Chevron color={c['ink-3']} dir="right" size={SPACE.md} />;
  const second = eyebrow || detail;
  const body = (
    <>
      {/* IDX-1113 look pass: list rows (chats) have no divider lines and no side rail: the state is the dot, the ring or the words. Grouped cards keep their inner hairlines. */}
      {railColor && variant !== 'list' ? <StateRail color={railColor} breathe={detailTone === 'running'} /> : null}
      {!first && variant !== 'list' ? <View style={[st.line, { backgroundColor: c.hairline }, marked ? st.lineInset : null, icon ? st.lineIcon : null]} /> : null}
      {icon ? <IconTile name={icon} color={c.foreground} fill={c.fill} /> : null}
      <View style={st.main}>
        {children ?? (
          <>
            <View style={st.titleRow}>
              {marked ? (
                <View style={st.lead} testID={detailTone === 'new' ? `${testID}-unread` : undefined} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                  {detailTone === 'running' ? <Loader size="tiny" /> : detailTone === 'error' ? <Icon name="failed" color={c.danger} size={SPACE.md + SPACE.xs} /> : dotColor ? <View style={[st.dot, { backgroundColor: dotColor }]} /> : null}
                </View>
              ) : null}
              <T style={[TYPE.rowTitle, strong || detailTone === 'new' || detailTone === 'needs' ? SEMIBOLD : null, st.shrink, st.grow, { color: c['foreground-strong'] }]} numberOfLines={detailLines > 1 ? 2 : 1} cutOk>{title}</T>
              {flag ? <Badge text={flag} tone={detailTone === 'error' ? 'danger' : 'attn'} /> : null}
              {gauge !== undefined ? (
                <View style={st.gauge} accessible accessibilityLabel={limitWords(gauge)} testID={`${testID}-gauge`}>
                  <Icon name="gauge" color={limitTone(c, gauge.state).text} size={TYPE.footnote.fontSize!} />
                  <T style={[TYPE.metaStrong, TYPE.num, { color: limitTone(c, gauge.state).text }]}>{gauge.figure}</T>
                </View>
              ) : null}
              {age ? <T style={[TYPE.meta, TYPE.num, st.age, { color: c['ink-3'] }]}>{age}</T> : null}
            </View>
            {second ? (
              <View style={[st.meta, marked ? st.metaInset : null]}>
                {eyebrow ? <T style={[TYPE.secondary, detail ? st.eyebrow : st.grow, { color: c['ink-2'] }]} numberOfLines={1}>{detail ? `${eyebrow} \u00b7` : eyebrow}</T> : null}
                {/* A row's second line is a preview: it is cut on purpose, the chat or the result screen shows it whole. */}
                {detail ? <T style={[TYPE.secondary, detailTone === 'running' ? TYPE.num : null, st.shrink, st.grow, { color: detailColor }]} numberOfLines={detailLines} cutOk>{markText(detail, detailMark, c['foreground-strong'])}</T> : null}
              </View>
            ) : null}
            {footer ? <View style={marked ? st.metaInset : null}>{footer}</View> : null}
          </>
        )}
      </View>
      {trailing}
    </>
  );
  const m = rowMenu(menu);
  const probe = useProbe('target', testID, accessibilityLabel ?? title, { row: true });
  const rowStyle = trailing === null || (variant === 'selectable' && accessory === undefined) ? [st.row, st.rowEnd] : st.row;
  if (!onPress) return <View accessibilityRole="text" accessibilityLabel={accessibilityLabel} testID={testID} style={rowStyle}>{body}</View>;
  return (
    <Pressable ref={probe} accessibilityRole={role} accessibilityLabel={accessibilityLabel} accessibilityHint={accessibilityHint} accessibilityState={{ ...(variant === 'selectable' ? { selected: !!selected } : null), ...accessibilityState, ...(disabled ? { disabled: true } : null) }} disabled={disabled} onPress={onPress} {...m.props} testID={testID}
      style={({ pressed }) => [rowStyle, pressed ? { backgroundColor: c.pressed } : null]}>
      {body}
      <HeldMenu items={m.items} testID={`${testID}-menu`} />
    </Pressable>
  );
}

/** A row that only informs (no press, no chevron). A branch name is one of these. */
/**
 * IDX-1354: one meta line that ends in a branch or a path. The words before it keep their place and the path gives way, cut in the middle so both
 * its ends stay (a branch cut at its end read "feature/NW-4821-customer-onb…" on the iPhone SE).
 */
export function MetaPath({ lead, path, color, testID }: { lead: ReactNode; path?: string | null | undefined; color: string; testID?: string }) {
  return (
    <View style={st.metaPath} testID={testID}>
      <T style={[TYPE.secondary, st.metaLead, { color }]} numberOfLines={1}>{lead}{lead && path ? ' \u00b7 ' : ''}</T>
      {path ? <T style={[TYPE.secondary, st.metaTail, { color }]} numberOfLines={1} ellipsizeMode="middle" cutOk>{path}</T> : null}
    </View>
  );
}

export function InfoRow({ title, detail, first, testID }: { title: string; detail?: string | undefined; first?: boolean; testID: string }) {
  const { c } = useTheme();
  return (
    <Row variant="setting" first={first} testID={testID}>
      <T style={[TYPE.rowTitle, { color: c['foreground-strong'] }]} numberOfLines={2}>{title}</T>
      {detail ? <T style={[TYPE.secondary, { color: c['ink-2'] }]} numberOfLines={2}>{detail}</T> : null}
    </Row>
  );
}

/** A drawn check mark for a picked `selectable` row. */
function Check({ color }: { color: string }) {
  const w = HAIRLINE * 3;
  return (
    <View style={{ width: SPACE.lg, height: SPACE.lg, alignItems: 'center', justifyContent: 'center' }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={{ width: SPACE.md, height: SPACE.sm + SPACE.xs / 2, borderLeftWidth: w, borderBottomWidth: w, borderColor: color, transform: [{ rotate: '-45deg' }], marginTop: -SPACE.xs / 2 }} />
    </View>
  );
}

const st = StyleSheet.create({
  metaPath: { flexDirection: 'row', alignItems: 'baseline', minWidth: 0 },
  metaLead: { flexShrink: 0, maxWidth: '70%' },
  metaTail: { flexShrink: 1, minWidth: 0 },
  grow: { flex: 1 },
  shrink: { flexShrink: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md, minHeight: ROW_SIZES.md, paddingVertical: SPACE.md, paddingLeft: SPACE.lg, paddingRight: SPACE.md },
  /** No chevron at the end: the same 16 pt edge as the left. */
  rowEnd: { paddingRight: SPACE.lg },
  line: { position: 'absolute', top: 0, left: SPACE.lg, right: 0, height: HAIRLINE },
  /** A row with a status column: the hairline starts where the title does, as in Mail and Messages. */
  lineInset: { left: SPACE.lg + LEAD + SPACE.sm },
  /** After an icon tile the hairline starts at the text, as in iOS Settings. */
  lineIcon: { left: SPACE.lg + SPACE.xl + SPACE.xs + SPACE.md },
  main: { flex: 1, gap: SPACE.xs },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  meta: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm - SPACE.xs / 2 },
  metaInset: { marginLeft: LEAD + SPACE.sm },
  lead: { width: LEAD, alignItems: 'center', justifyContent: 'center' },
  age: {},
  gauge: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs },
  rail: { position: 'absolute', left: 0, top: 0, bottom: 0, width: HAIRLINE * 3 },
  /** The project gives way to what is waiting when both do not fit. */
  eyebrow: { flexShrink: 1, maxWidth: '50%' },
  chatRow: { flexDirection: 'row', alignItems: 'center' },
  chatPad: { minHeight: ROW_SIZES.lg, paddingVertical: SPACE.sm, paddingHorizontal: SPACE.lg, gap: SPACE.md },
  chatPress: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  chatTall: { paddingVertical: SPACE.md },
  /** The text ends 12 pt before the action at the right. */
  chatPressNarrow: { paddingRight: SPACE.md },
  chatAction: { alignSelf: 'stretch', justifyContent: 'center', paddingRight: SPACE.lg },
  chatActionBelow: { alignItems: 'flex-start', paddingHorizontal: SPACE.lg, paddingBottom: SPACE.md },
  chatMain: { flex: 1, minWidth: 0, gap: SPACE.xs / 2 },
  chatLine: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm - SPACE.xs / 2 },
  chatFooter: { marginTop: -SPACE.xs, marginBottom: SPACE.md, paddingHorizontal: SPACE.lg },
  ring: { width: SPACE.sm + SPACE.xs / 2, height: SPACE.sm + SPACE.xs / 2, borderRadius: SPACE.sm, borderWidth: HAIRLINE * 3 },
  oneLine: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md, minHeight: HIT, paddingVertical: SPACE.sm, paddingHorizontal: SPACE.lg },
  oneLineStacked: { flexDirection: 'column', alignItems: 'flex-start', gap: SPACE.xs },
  oneLineTitle: { flex: 1, minWidth: 0, gap: SPACE.xs / 2 },
  oneLineText: { alignSelf: 'stretch', gap: SPACE.xs / 2 },
  lineHead: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm - SPACE.xs / 2 },
  lineMark: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs },
  card: { marginHorizontal: SPACE.lg, marginVertical: SPACE.xs, borderRadius: RADIUS.groupCard, overflow: 'hidden' },
  /** The space above is the room between the area that opens the chat and the buttons. */
  cardFooter: { paddingTop: SPACE.sm, paddingBottom: SPACE.md, paddingHorizontal: SPACE.lg },
  dot: { width: SPACE.sm + SPACE.xs / 2, height: SPACE.sm + SPACE.xs / 2, borderRadius: SPACE.sm },
});
