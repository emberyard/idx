import type { LimitBar } from '@idx/protocol/limit-view';
import { limitTone, limitWords } from './LimitBar';
import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { AGENT_CHOICE_LABEL, CLI_MARK } from '@idx/protocol/config';
import { BrandMark, isBrandIcon } from '../BrandMark';
import { PHONE_GRID, QUIET_RAIL, STATE_MARK } from '@idx/tokens';
import { HAIRLINE, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme } from '../theme';
import { Chevron, Icon, IconTile, T, type IconName } from './base';
import { HeldMenu, heldOnly, menuAccess, type MenuItem } from './ContextMenu';
import { tapHaptic } from '../haptic';
import { Badge } from './Chip';
import { Loader, Rail, useInset, type RailColor } from './Surfaces';
import { PHONE_INBOX } from '@idx/protocol/config-phone-inbox';
import { useMacAway } from '../store';
import { useProbe } from '../probe';

/**
 * IDX-1164 (wave 3, lane K5): the native Row on the shared contract (`KIT.Row`): `list` and `nav` (a chevron), `selectable` (a check when picked) and
 * `setting` (informs, or carries a control). One minimum height (`PHONE_GRID.row`) and one pressed state for every list in the app. Its words start
 * on the screen's one text edge; a chat row, and every row of a list on the page, has the rail to the left of them. `children` replaces the
 * standard title lines when a row needs its own content (a tool step, a note); the rail, the height, the press and the role stay.
 */
export const ROW_VARIANTS = ['list', 'setting', 'selectable', 'nav'] as const;
export type RowVariant = (typeof ROW_VARIANTS)[number];
export const ROW_SIZES = { md: 56, lg: 64 } as const;
/** The status column before a chat title (a spinner, a dot). */
const LEAD = SPACE.lg;
/** From the words of a row with an icon tile back to the tile. */
const ICON_STEP = SPACE.xl + SPACE.xs + SPACE.md;

/** With the Mac away a state is what was last known (the one line over the list says as of when): its word stays, its colour goes. Failed stays red: that has happened. */
function useTone(tone: RowProps['detailTone']): RowProps['detailTone'] {
  const away = useMacAway();
  return away && tone !== 'error' ? undefined : tone;
}
/** The rail of a row's state (`STATE_MARK`); a row with nothing to say has the quiet one, so the column still reads. */
function railRole(tone: RowProps['detailTone']): RailColor {
  return tone === 'needs' ? STATE_MARK.needs.rail : tone === 'error' ? STATE_MARK.failed.rail : tone === 'running' ? STATE_MARK.working.rail : tone === 'new' ? STATE_MARK.reply.rail : QUIET_RAIL;
}
/** The room above and below a row's rail. */
const RAIL_INSET = SPACE.md - 1;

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

/** A search's words marked where they stand (the fill behind them; the letters stay as they are). */
export function hitText(text: string, mark: string | undefined, fill: string): ReactNode {
  const q = mark?.trim();
  if (!q) return text;
  return text.split(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'ig'))
    .map((part, i) => (part.toLowerCase() === q.toLowerCase() ? <T key={i} style={{ backgroundColor: fill }}>{part}</T> : part));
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
  /** Chat rows: what did not pass, in red after the quiet facts. */
  bad?: string | undefined;
  /** Chat rows: a third line in the same column (the command it wants to run). */
  line?: ReactNode;
  /** Chat rows: the one action at the right, 44 pt, centred. It is its own target: a tap anywhere else is the row's. */
  trailing?: ReactNode;
  /** Chat rows: he pinned it. */
  pinned?: boolean;
  /** Chat rows: the searched words, marked in the title. */
  titleMark?: string | undefined;
  /** IDX-1592: a third quiet line for a chat that needs the Mac ("Needs the Mac · terminal chat"). */
  macLine?: string | undefined;
  /** Chat rows: the rail's colour when it is not the state's (a request card's risk). */
  rail?: RailColor | undefined;
  /** Chat rows: name the agent by its mark even when it is the default one (the Inbox). */
  marked?: boolean;
  /** Chat rows: a card of its own, the `footer` buttons inside it and clear of the area that opens the chat. */
  card?: boolean;
  /** Cards: `detail` is words of any length (a question, an error): at most this many lines, on their own, the project under them (the age stays beside the title). */
  detailCap?: number | undefined;
}

/** One list row. A chat (`kind` given) and everything else are two layouts on one contract. */
export function Row(p: RowProps) {
  if (p.kind === undefined || (p.variant !== undefined && p.variant !== 'list')) return <PlainRow {...p} />;
  return <ChatRow {...p} kind={p.kind} />;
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

/** A chat row names its agent by its mark where it is not the default one (as in the Mac's lists), or always when asked (`marked`). */
function AgentMark({ kind, always }: { kind: string; always?: boolean | undefined }) {
  const { c } = useTheme();
  const id = kind === 'shell' ? 'terminal' : kind;
  return (always || id !== CLI_MARK.fallbackDefault) && isBrandIcon(id) ? <BrandMark id={id} size={14} mono={c['ink-3']} /> : null;
}

/** The thin line under a row at large text, where rows are tall and need the edge. It stands on the text edge of the row it is in. */
export function RowLine() {
  const { c } = useTheme();
  const inset = useInset();
  return <View style={[st.under, { backgroundColor: c.hairline, left: PHONE_GRID.text - inset }]} />;
}

/**
 * Ticket 2028: a chat, the same on every list. The title (two lines at most) and its age; under it the state in words (only these are coloured), then
 * the project or branch and whatever else is quiet; a third line where one is needed. The rail at the left says the state too. Its words start on
 * the screen's text edge. At large text the age goes under the title.
 */
function ChatRow({ title = '', eyebrow, kind, age, note, bad, detail, detailTone: said, detailLines = 2, detailMark, line, trailing, pinned, titleMark, onPress, onPressIn, testID, accessibilityLabel, accessibilityHint, accessibilityState, disabled, footer, menu, gauge, macLine, card, rail, marked: always, detailCap }: RowProps & { kind: string }) {
  const { c } = useTheme();
  const detailTone = useTone(said);
  // Ticket 1899: at large text sizes a title and its quiet line take a second line instead of being cut.
  const { fontScale } = useWindowDimensions();
  const large = fontScale >= PHONE_INBOX.stackScale;
  const lines = large ? 2 : 1;
  // From the accessibility sizes up the action stands under the words: beside them it left two words to a line.
  const below = !!trailing && fontScale >= ACTION_UNDER_SCALE;
  const [pressed, setPressed] = useState(false);
  const m = rowMenu(menu);
  const probe = useProbe('target', testID, accessibilityLabel ?? title, { row: true });
  // A card is its own box, one page edge in: what is inside it stands that much closer to its own left side.
  const inset = useInset() + (card ? PHONE_GRID.edge : 0);
  const pad = { paddingLeft: PHONE_GRID.text - inset, paddingRight: PHONE_GRID.edge };
  const preview = detailLines > 2;
  const words = preview ? '' : detail ?? '';
  const quiet = [eyebrow, note].filter(Boolean).join(' \u00b7 ');
  const tone = detailTone === 'error' ? c['danger-text'] : detailTone === 'needs' ? c['attn-text'] : detailTone === 'new' || detailTone === 'running' ? c['ink-2'] : c['ink-3'];
  const state = words ? <T style={[TYPE.meta, TYPE.num, detailTone === 'needs' ? SEMIBOLD : null, { color: tone }]}>{markText(words, detailMark, c['foreground-strong'])}</T> : null;
  const dot = quiet && words ? ' \u00b7 ' : '';
  const agent = always || kind !== CLI_MARK.fallbackDefault;
  const when = age ? <T style={[TYPE.meta, TYPE.num, { color: c['ink-3'] }]}>{age}</T> : null;
  const extras = (
    <>
      {gauge !== undefined ? <View style={st.gauge} accessible accessibilityLabel={limitWords(gauge)} testID={`${testID}-gauge`}><Icon name="gauge" color={limitTone(c, gauge.state).text} size={TYPE.footnote.fontSize!} /><T style={[TYPE.metaStrong, TYPE.num, { color: limitTone(c, gauge.state).text }]}>{gauge.figure}</T></View> : null}
      {pinned ? <Icon name="pin" color={c['ink-3']} size={SPACE.lg} /> : null}
    </>
  );
  const text = (
    <View style={st.chatMain}>
      <View style={large ? st.titleStack : st.titleLine}>
        <T style={[TYPE.rowTitle, large ? null : st.grow, { color: c['foreground-strong'] }]} numberOfLines={2} cutOk>{hitText(title, titleMark, c['attn-surface'])}</T>
        {large ? <View style={st.titleEnd}>{when}{extras}</View> : <>{extras}{when}</>}
      </View>
      {quiet || state || agent || bad ? (
        <View style={st.chatLine}>
          <AgentMark kind={kind} always={always} />
          {/* Two lines: what tells two chats of one title apart is never cut away. A card's own words stay whole unless they are capped. */}
          <T style={[TYPE.meta, TYPE.num, st.shrink, { color: c['ink-3'] }]} numberOfLines={card ? detailCap : 2} cutOk>{state}{detailCap ? null : <>{dot}{quiet}</>}{bad ? <T style={[TYPE.meta, { color: c['danger-text'] }]}>{`${quiet || state ? ' \u00b7 ' : ''}${bad}`}</T> : null}{!quiet && !state && !bad ? cliName(kind) : null}</T>
        </View>
      ) : null}
      {detailCap && quiet ? <T style={[TYPE.meta, TYPE.num, { color: c['ink-3'] }]} numberOfLines={2} cutOk>{quiet}</T> : null}
      {preview && detail ? <T style={[TYPE.secondary, { color: c['ink-2'] }]} numberOfLines={detailLines} cutOk>{markText(detail, detailMark, c['foreground-strong'])}</T> : null}
      {line}
      {macLine ? <T style={[TYPE.meta, { color: c['ink-3'] }]} numberOfLines={lines} cutOk testID={`${testID}-mac`}>{macLine}</T> : null}
    </View>
  );
  const bar = <Rail role={rail ?? railRole(detailTone)} x={card ? 0 : PHONE_GRID.edge - inset} inset={card ? 0 : RAIL_INSET} />;
  // Ticket 1899: chips sit under the row, outside its press (VoiceOver reaches each one).
  const under = footer ? <View style={[card ? st.cardFooter : st.chatFooter, pad]}>{footer}</View> : null;
  const reach = trailing && !below ? { top: 0, bottom: 0, left: 0, right: REACH } : undefined;
  if (!onPress) return <View><View accessibilityRole="text" accessibilityLabel={accessibilityLabel} testID={testID} style={[st.chatRow, st.chatPad, pad]}>{text}</View>{under}{bar}{large && !card ? <RowLine /> : null}</View>;
  return (
    <View style={card ? [st.card, { backgroundColor: c.raised }] : null}>
      <View style={[below ? null : st.chatRow, pressed ? { backgroundColor: c.pressed } : null]}>
        <Pressable ref={probe} accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityHint={accessibilityHint} accessibilityState={{ ...accessibilityState, ...(disabled ? { disabled: true } : null) }} disabled={disabled}
          onPress={onPress} onPressIn={() => { setPressed(true); onPressIn?.(); }} onPressOut={() => setPressed(false)} {...m.props} testID={testID} hitSlop={reach} style={[below ? st.chatRow : st.chatPress, st.chatPad, pad, trailing && !below ? st.chatPressNarrow : null]}>
          {text}
          <HeldMenu items={m.items} testID={`${testID}-menu`} hitSlop={reach} />
        </Pressable>
        {trailing ? <View style={below ? [st.chatActionBelow, pad] : st.chatAction} pointerEvents="box-none">{trailing}</View> : null}
      </View>
      {under}
      {bar}
      {large && !card ? <RowLine /> : null}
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
  const inset = useInset();
  // A row of a list on the page always has the rail; inside a group or of another kind, only one with a state to say.
  const railed = (variant === 'list' && inset === 0) || detailTone !== undefined;
  const padLeft = PHONE_GRID.text - inset;
  const marked = dotColor !== null || detailTone === 'running';
  const trailing = accessory !== undefined ? accessory
    : variant === 'setting' ? null
    : variant === 'selectable' ? (selected ? <Check color={c.accent} /> : null)
    : <Chevron color={c['ink-3']} dir="right" size={SPACE.md} />;
  const second = eyebrow || detail;
  const body = (
    <>
      {/* List rows have no divider lines; grouped cards keep their inner hairlines, from where the words start. */}
      {railed ? <Rail role={railRole(detailTone)} x={PHONE_GRID.edge - inset} inset={RAIL_INSET} /> : null}
      {!first && variant !== 'list' ? <View style={[st.line, { backgroundColor: c.hairline, left: padLeft + (marked ? LEAD + SPACE.sm : icon ? ICON_STEP : 0) }]} /> : null}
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
  const rowStyle = [st.row, { paddingLeft: padLeft }, trailing === null || (variant === 'selectable' && accessory === undefined) ? st.rowEnd : null];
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
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md, minHeight: PHONE_GRID.row, paddingVertical: SPACE.sm, paddingRight: SPACE.md },
  /** No chevron at the end: the same 16 pt edge as the left. */
  rowEnd: { paddingRight: PHONE_GRID.edge },
  line: { position: 'absolute', top: 0, right: 0, height: HAIRLINE },
  under: { position: 'absolute', bottom: 0, right: 0, height: HAIRLINE },
  main: { flex: 1, gap: SPACE.xs },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  meta: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm - SPACE.xs / 2 },
  metaInset: { marginLeft: LEAD + SPACE.sm },
  lead: { width: LEAD, alignItems: 'center', justifyContent: 'center' },
  age: {},
  gauge: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs },
  /** The project gives way to what is waiting when both do not fit. */
  eyebrow: { flexShrink: 1, maxWidth: '50%' },
  chatRow: { flexDirection: 'row', alignItems: 'center' },
  chatPad: { minHeight: PHONE_GRID.row, paddingVertical: SPACE.sm, gap: SPACE.md },
  chatPress: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  /** The text ends 12 pt before the action at the right. */
  chatPressNarrow: { paddingRight: SPACE.md },
  chatAction: { alignSelf: 'stretch', justifyContent: 'center', paddingRight: SPACE.lg },
  chatActionBelow: { alignItems: 'flex-start', paddingBottom: SPACE.md },
  chatMain: { flex: 1, minWidth: 0 },
  chatLine: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm - SPACE.xs / 2 },
  chatFooter: { marginTop: -SPACE.xs, marginBottom: SPACE.md },
  titleLine: { flexDirection: 'row', alignItems: 'baseline', gap: SPACE.sm },
  titleStack: { gap: SPACE.xs / 2 },
  titleEnd: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: SPACE.sm },
  card: { marginHorizontal: PHONE_GRID.edge, marginVertical: SPACE.xs, borderRadius: RADIUS.groupCard, overflow: 'hidden' },
  /** The space above is the room between the area that opens the chat and the buttons. */
  cardFooter: { paddingTop: SPACE.sm, paddingBottom: SPACE.md },
  dot: { width: SPACE.sm + SPACE.xs / 2, height: SPACE.sm + SPACE.xs / 2, borderRadius: SPACE.sm },
});
