import type { LimitBar } from '@idx/protocol/limit-view';
import { limitTone, limitWords } from './LimitBar';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Easing, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { AGENT_CHOICE_LABEL, CLI_MARK } from '@idx/protocol/config';
import { BrandMark, isBrandIcon } from '../BrandMark';
import { HAIRLINE, MEDIUM, SEMIBOLD, SPACE, TYPE, useReduceMotion, useTheme } from '../theme';
import { Chevron, Icon, IconTile, T, type IconName } from './base';
import { MenuSheet, type MenuItem } from './ContextMenu';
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
/** The agent mark's column on a chat row. */
const MARK_COL = SPACE.lg + SPACE.xs;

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
  first?: boolean | undefined; onPress?: (() => void) | undefined; testID: string; accessory?: ReactNode; variant?: RowVariant; selected?: boolean;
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
  /** IDX-1592: a third quiet line for a chat that needs the Mac ("Needs the Mac · terminal chat"). */
  macLine?: string | undefined;
}

/**
 * A list row: the chat title first (full width, with its age), then the CLI mark and project, then what happened behind a status dot. The mark and the dot
 * share one 16 pt column, so every line starts on the same edge. `strong` bolds the title (an unread reply).
 */
export function Row({ title = '', eyebrow, kind, age, detail, detailTone, detailLines = 2, detailMark, flag, strong, first, onPress, testID, accessory, variant = 'list', selected, accessibilityLabel, accessibilityHint, accessibilityState, disabled, children, role = 'button', footer, menu, icon, gauge, macLine }: RowProps) {
  const { c } = useTheme();
  // Ticket 1899: at large text sizes a title and its quiet line take a second line instead of being cut.
  const large = useWindowDimensions().fontScale >= PHONE_INBOX.stackScale;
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
  // The second line: what the chat is waiting on or what happened, after the CLI mark and the project. One line; the title says which chat.
  const second = eyebrow || detail;
  const body = (
    <>
      {/* IDX-1113 look pass: list rows (chats) have no divider lines and no side rail: the state is the dot, the ring or the words. Grouped cards keep their inner hairlines. */}
      {railColor && variant !== 'list' ? <StateRail color={railColor} breathe={detailTone === 'running'} /> : null}
      {!first && variant !== 'list' ? <View style={[st.line, { backgroundColor: c.hairline }, marked || kind ? st.lineInset : null, icon ? st.lineIcon : null]} /> : null}
      {icon ? <IconTile name={icon} color={c.foreground} fill={c.fill} /> : null}
      <View style={st.main}>
        {children ?? (
          <>
            <View style={st.titleRow}>
              {marked || kind ? (
                <View style={st.lead} testID={detailTone === 'new' ? `${testID}-unread` : undefined} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                  {detailTone === 'running' ? <Loader size="tiny" /> : detailTone === 'error' ? <Icon name="failed" color={c.danger} size={SPACE.md + SPACE.xs} /> : dotColor ? <View style={[st.dot, { backgroundColor: dotColor }]} /> : null}
                </View>
              ) : null}
              <T style={[TYPE.rowTitle, strong || detailTone === 'new' || detailTone === 'needs' ? SEMIBOLD : null, st.shrink, st.grow, { color: c['foreground-strong'] }]} numberOfLines={detailLines > 1 && !kind ? 2 : 1} cutOk>{title}</T>
              {flag ? <Badge text={flag} tone={detailTone === 'error' ? 'danger' : 'attn'} /> : null}
              {gauge !== undefined ? (
                <View style={st.gauge} accessible accessibilityLabel={limitWords(gauge)} testID={`${testID}-gauge`}>
                  <Icon name="gauge" color={limitTone(c, gauge.state).text} size={TYPE.footnote.fontSize!} />
                  <T style={[TYPE.metaStrong, TYPE.num, { color: limitTone(c, gauge.state).text }]}>{gauge.short}</T>
                </View>
              ) : null}
              {age ? <T style={[TYPE.meta, TYPE.num, st.age, { color: c['ink-3'] }]}>{age}</T> : null}
            </View>
            {second || kind ? (
              <View style={[st.meta, marked || kind ? st.metaInset : null]}>
                {kind ? <CliMark kind={kind} /> : null}
                {/* A mark alone on a line reads as a stray glyph: with nothing else to say, the agent is named beside it. */}
                {kind && !second ? <T style={[TYPE.secondary, st.grow, { color: c['ink-3'] }]} numberOfLines={1}>{cliName(kind)}</T> : null}
                {eyebrow ? <T style={[TYPE.secondary, detail ? st.eyebrow : st.grow, { color: c['ink-2'] }]} numberOfLines={1}>{detail ? `${eyebrow} \u00b7` : eyebrow}</T> : null}
                {/* A row's second line is a preview: it is cut on purpose, the chat or the result screen shows it whole. */}
                {detail ? <T style={[TYPE.secondary, detailTone === 'running' ? TYPE.num : null, st.shrink, st.grow, { color: detailColor }]} numberOfLines={kind && detailLines <= 2 ? 1 : detailLines} cutOk>{markText(detail, detailMark, c['foreground-strong'])}</T> : null}
              </View>
            ) : null}
            {footer ? <View style={marked || kind ? st.metaInset : null}>{footer}</View> : null}
          </>
        )}
      </View>
      {trailing}
    </>
  );
  // Ticket 1899: a chat row is the agent's mark, ONE line for the title and ONE quiet line under it (project, time, the state in words),
  // coloured only in its state words. No card, no divider, no rail. A longer preview (the Results list) gets its own lines under that.
  const chat = variant === 'list' && kind !== undefined;
  const preview = detailLines > 2;
  const stateWords = preview ? '' : detail ?? '';
  const quiet = [eyebrow, age].filter(Boolean).join(' \u00b7 ');
  const stateColor = detailTone === 'error' ? c['danger-text'] : detailTone === 'needs' ? c['attn-text'] : detailTone === 'new' ? c['foreground-strong'] : c['ink-3'];
  const lines = large ? 2 : 1;
  const chatBody = (
    <>
      <View style={st.markCol} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">{kind && isBrandIcon(kind === 'shell' ? 'terminal' : kind) ? <BrandMark id={kind === 'shell' ? 'terminal' : kind} size={20} /> : null}</View>
      <View style={st.chatMain}>
        <T style={[TYPE.rowTitle, MEDIUM, { color: c['foreground-strong'] }, strong || detailTone === 'new' ? SEMIBOLD : null]} numberOfLines={lines} cutOk>{title}</T>
        {quiet || stateWords ? (
          <T style={[TYPE.secondary, TYPE.num, { color: c['ink-3'] }]} numberOfLines={lines} cutOk>
            {quiet}{quiet && stateWords ? ' \u00b7 ' : ''}{stateWords ? <T style={[TYPE.secondary, { color: stateColor }]}>{markText(stateWords, detailMark, c['foreground-strong'])}</T> : null}
          </T>
        ) : null}
        {preview && detail ? <T style={[TYPE.secondary, { color: c['ink-2'] }]} numberOfLines={detailLines} cutOk>{markText(detail, detailMark, c['foreground-strong'])}</T> : null}
        {macLine ? <T style={[TYPE.secondary, { color: c['ink-3'] }]} numberOfLines={lines} cutOk testID={`${testID}-mac`}>{macLine}</T> : null}
      </View>
      {gauge !== undefined ? <View style={st.gauge} accessible accessibilityLabel={limitWords(gauge)} testID={`${testID}-gauge`}><Icon name="gauge" color={limitTone(c, gauge.state).text} size={TYPE.footnote.fontSize!} /><T style={[TYPE.metaStrong, TYPE.num, { color: limitTone(c, gauge.state).text }]}>{gauge.short}</T></View> : null}
      <View style={st.stateCol} testID={detailTone === 'new' ? `${testID}-unread` : undefined} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {detailTone === 'running' ? <Loader size="tiny" /> : detailTone === 'error' ? <View style={[st.stateDot, { backgroundColor: c.danger }]} testID="icon-failed" />
          : detailTone === 'needs' ? <View style={[st.stateDot, { backgroundColor: c.attn }, st.halo, { shadowColor: c.attn }]} /> : detailTone === 'new' ? <View style={[st.stateDot, { backgroundColor: c.link }]} /> : null}
      </View>
    </>
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const probe = useProbe('target', testID, accessibilityLabel ?? title, { row: true });
  const rowStyle = chat ? st.chatRow : trailing === null || (variant === 'selectable' && accessory === undefined) ? [st.row, st.rowEnd] : st.row;
  const shown = chat ? chatBody : body;
  // Ticket 1899: a chat row's buttons and chips sit under the row, on the text's left edge, outside its press (VoiceOver reaches each one).
  const under = chat && footer ? <View style={st.chatFooter}>{footer}</View> : null;
  if (!onPress) return <View><View accessibilityRole="text" accessibilityLabel={accessibilityLabel} testID={testID} style={rowStyle}>{shown}</View>{under}</View>;
  const pressable = (
    <Pressable ref={probe} accessibilityRole={role} accessibilityLabel={accessibilityLabel} accessibilityHint={accessibilityHint} accessibilityState={{ ...(variant === 'selectable' ? { selected: !!selected } : null), ...accessibilityState, ...(disabled ? { disabled: true } : null) }} disabled={disabled} onPress={onPress} onLongPress={menu && menu.length > 0 ? () => { tapHaptic(); setMenuOpen(true); } : undefined} testID={testID}
      {...(menu && menu.length > 0 ? { accessibilityActions: [{ name: 'longpress' }, ...menu.map((m) => ({ name: m.id, label: m.title }))], onAccessibilityAction: (e: { nativeEvent: { actionName: string } }) => { const a = e.nativeEvent.actionName; if (a === 'longpress') setMenuOpen(true); else menu.find((m) => m.id === a)?.onPress(); } } : null)}
      style={({ pressed }) => [rowStyle, pressed ? { backgroundColor: c.pressed } : null]}>
      {shown}
    </Pressable>
  );
  if (!menu || menu.length === 0) return under ? <View>{pressable}{under}</View> : pressable;
  return (
    <View>
      {pressable}
      {under}
      <MenuSheet visible={menuOpen} onClose={() => setMenuOpen(false)} {...(title ? { title } : {})} items={menu} testID={`${testID}-menu`} />
    </View>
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
  chatRow: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md, minHeight: ROW_SIZES.md, paddingVertical: SPACE.md, paddingHorizontal: SPACE.lg },
  /** The mark's column and the gap, so what sits under a chat row starts where its title does. */
  chatFooter: { marginTop: -SPACE.xs, marginBottom: SPACE.md, paddingLeft: SPACE.lg + MARK_COL + SPACE.md, paddingRight: SPACE.lg },
  markCol: { width: MARK_COL, alignItems: 'center', justifyContent: 'center' },
  chatMain: { flex: 1, minWidth: 0, gap: SPACE.xs / 2 },
  stateCol: { width: SPACE.lg, alignItems: 'center', justifyContent: 'center' },
  stateDot: { width: SPACE.sm, height: SPACE.sm, borderRadius: SPACE.sm },
  halo: { shadowOpacity: 0.9, shadowRadius: SPACE.xs, shadowOffset: { width: 0, height: 0 } },
  dot: { width: SPACE.sm + SPACE.xs / 2, height: SPACE.sm + SPACE.xs / 2, borderRadius: SPACE.sm },
});
