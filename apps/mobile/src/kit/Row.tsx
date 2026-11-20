import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { MenuView } from '@react-native-menu/menu';
import { AGENT_CHOICE_LABEL, CLI_MARK } from '@idx/protocol/config';
import { BrandMark, isBrandIcon } from '../BrandMark';
import { HAIRLINE, MEDIUM, SEMIBOLD, SPACE, TYPE, useTheme } from '../theme';
import { Chevron, T } from './base';
import { ContextMenu, type MenuItem } from './ContextMenu';
import { Badge } from './Chip';
import { Loader } from './Surfaces';

/**
 * IDX-1164 (wave 3, lane K5): the native Row on the shared contract (`KIT.Row`): `list` and `nav` (a chevron), `selectable` (a check when picked) and
 * `setting` (informs, or carries a control). One minimum height (`ROW_SIZES.md`, 56 pt) and one pressed state for every list in the app. `children`
 * replaces the standard title lines when a row needs its own content (a tool step, a note); the hairline, the height, the press and the role stay.
 */
export const ROW_VARIANTS = ['list', 'setting', 'selectable', 'nav'] as const;
export type RowVariant = (typeof ROW_VARIANTS)[number];
export const ROW_SIZES = { md: 56, lg: 64 } as const;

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
}

/**
 * A list row: the chat title first (full width, with its age), then the CLI mark and project, then what happened behind a status dot. The mark and the dot
 * share one 16 pt column, so every line starts on the same edge. `strong` bolds the title (an unread reply).
 */
export function Row({ title = '', eyebrow, kind, age, detail, detailTone, detailLines = 2, detailMark, flag, strong, first, onPress, testID, accessory, variant = 'list', selected, accessibilityLabel, accessibilityHint, accessibilityState, disabled, children, role = 'button', footer, menu }: RowProps) {
  const { c } = useTheme();
  // PH6 (phone web, mirrored): Working draws the loader glyph, an unread reply a dot at the row's right edge; needs and failed keep their dots.
  const dotColor = detailTone === 'needs' ? c.attn : detailTone === 'error' ? c.danger : null;
  const detailColor = detailTone === 'error' ? c['danger-text'] : detailTone === 'new' ? c['foreground-strong'] : c['muted-foreground'];
  const trailing = accessory !== undefined ? accessory
    : variant === 'setting' ? null
    : variant === 'selectable' ? (selected ? <Check color={c['foreground-strong']} /> : null)
    : <Chevron color={c['subtle-foreground']} dir="right" size={SPACE.md} />;
  const body = (
    <>
      {!first ? <View style={[st.line, { backgroundColor: c.separator }]} /> : null}
      <View style={st.main}>
        {children ?? (
          <>
            <View style={st.titleRow}>
              <T style={[TYPE.body, strong ? SEMIBOLD : MEDIUM, st.shrink, st.grow, { color: c['foreground-strong'] }]} numberOfLines={2}>{title}</T>
              {flag ? <Badge text={flag} tone={detailTone === 'error' ? 'danger' : 'attn'} /> : null}
              {age ? <T style={[TYPE.footnote, TYPE.num, st.age, { color: c['subtle-foreground'] }]}>{age}</T> : null}
              {detailTone === 'new' ? <View style={[st.unread, { backgroundColor: c.foreground }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID={`${testID}-unread`} /> : null}
            </View>
            {eyebrow || (kind && !detail) ? (
              <View style={st.meta}>
                <View style={st.lead}>{kind ? <CliMark kind={kind} /> : null}</View>
                <T style={[TYPE.footnote, st.shrink, { color: c['muted-foreground'] }]} numberOfLines={1}>{eyebrow ?? ''}</T>
              </View>
            ) : null}
            {detail ? (
              <View style={st.meta}>
                {kind && !eyebrow ? <View style={[st.lead, st.leadTop]}><CliMark kind={kind} /></View> : null}
                {dotColor || detailTone === 'running' ? (
                  <View style={[st.lead, st.leadTop]}>
                    {dotColor ? <View style={[st.dot, { backgroundColor: dotColor }]} /> : <Loader size="tiny" />}
                  </View>
                ) : null}
                <T style={[TYPE.subhead, st.grow, { color: detailColor }]} numberOfLines={detailLines}>{markText(detail, detailMark, c['foreground-strong'])}</T>
              </View>
            ) : null}
            {footer}
          </>
        )}
      </View>
      {trailing}
    </>
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const rowStyle = trailing === null || (variant === 'selectable' && accessory === undefined) ? [st.row, st.rowEnd] : st.row;
  if (!onPress) return <View accessibilityRole="text" accessibilityLabel={accessibilityLabel} testID={testID} style={rowStyle}>{body}</View>;
  const pressable = (
    <Pressable accessibilityRole={role} accessibilityLabel={accessibilityLabel} accessibilityHint={accessibilityHint} accessibilityState={{ ...(variant === 'selectable' ? { selected: !!selected } : null), ...accessibilityState, ...(disabled ? { disabled: true } : null) }} disabled={disabled} onPress={onPress} onLongPress={menu && menu.length > 0 ? () => setMenuOpen(true) : undefined} testID={testID}
      style={({ pressed }) => [rowStyle, pressed ? { backgroundColor: c.hover } : null]}>
      {body}
    </Pressable>
  );
  if (!menu || menu.length === 0) return pressable;
  const run = (id: string) => { setMenuOpen(false); menu.find((item) => item.id === id)?.onPress(); };
  return (
    <View>
      <MenuView actions={menu.map((item) => ({ id: item.id, title: item.title }))} onPressAction={({ nativeEvent }) => run(nativeEvent.event)} shouldOpenOnLongPress>
        {pressable}
      </MenuView>
      {menuOpen ? menu.map((item) => (
        <Pressable key={item.id} accessibilityRole="button" onPress={() => run(item.id)} testID={`menu-${item.id}`} style={{ minHeight: 44, justifyContent: 'center' }}>
          <T style={[TYPE.body, { color: c.foreground }]}>{item.title}</T>
        </Pressable>
      )) : null}
    </View>
  );
}

/** A row that only informs (no press, no chevron). A branch name is one of these. */
export function InfoRow({ title, detail, first, testID }: { title: string; detail?: string | undefined; first?: boolean; testID: string }) {
  const { c } = useTheme();
  return (
    <Row variant="setting" first={first} testID={testID}>
      <T style={[TYPE.body, { color: c['foreground-strong'] }]} numberOfLines={2}>{title}</T>
      {detail ? <T style={[TYPE.subhead, { color: c['muted-foreground'] }]} numberOfLines={2}>{detail}</T> : null}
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
  grow: { flex: 1 },
  shrink: { flexShrink: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md, minHeight: ROW_SIZES.md, paddingVertical: SPACE.md, paddingLeft: SPACE.lg, paddingRight: SPACE.md },
  /** No chevron at the end: the same 16 pt edge as the left. */
  rowEnd: { paddingRight: SPACE.lg },
  line: { position: 'absolute', top: 0, left: SPACE.lg, right: 0, height: HAIRLINE },
  main: { flex: 1, gap: SPACE.xs },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: SPACE.sm },
  meta: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  lead: { width: SPACE.lg, alignItems: 'center', justifyContent: 'center' },
  /** Puts the status dot on the first line of subhead text. */
  leadTop: { alignSelf: 'flex-start', height: TYPE.subhead.lineHeight },
  age: { marginTop: (TYPE.body.lineHeight! - TYPE.footnote.lineHeight!) / 2 },
  dot: { width: SPACE.sm, height: SPACE.sm, borderRadius: SPACE.xs },
  unread: { width: SPACE.sm, height: SPACE.sm, borderRadius: SPACE.xs, marginTop: (TYPE.body.lineHeight! - SPACE.sm) / 2 },
});
