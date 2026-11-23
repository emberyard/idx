import type { ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { HAIRLINE, HIT, RADIUS, SPACE, TYPE, liftStyle, useTheme, type ShadowLevel } from '../theme';
import { Icon, T, type IconName } from './base';
import { Button } from './Button';

/**
 * IDX-1164 (wave 3, lane K5): the native surfaces on the shared contract: Card, Notice, Meter, EmptyState, Loader, Skeleton and Toast. Each one has the
 * variant and size table the manifest (`kit/index.ts`) reads, and one look for the whole app.
 */
/** The 1 pt top light of a lifted thing: a bright line along the top edge, kept off the rounded corners. Decorative, hidden from VoiceOver. */
export function TopLight({ radius = RADIUS.card }: { radius?: number }) {
  const { c } = useTheme();
  return <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[st.topLight, { left: radius * 0.6, right: radius * 0.6, backgroundColor: c.highlight }]} />;
}

/**
 * A lifted sheet: a fill one step above the desk, one rim, a 1 pt top light and a long soft drop. Everything that floats or is grouped is one of these;
 * a card inside a Lift is fill-only (no rim, no shadow), so there is never a box in a box. The shadow lives on the outer view and the clip on the inner,
 * because iOS clips a shadow drawn on a view that also clips its children.
 */
export function Lift({ children, radius = RADIUS.card, level = 'sheet', fill, style, innerStyle, testID }: {
  children: ReactNode; radius?: number; level?: ShadowLevel; fill?: 'card' | 'lift'; style?: StyleProp<ViewStyle>; innerStyle?: StyleProp<ViewStyle>; testID?: string | undefined;
}) {
  const { c, name } = useTheme();
  // On the phone the screen itself is the sheet: a card in it (grouped list, request card) is fill-only, one step up, with no rim, light or shadow.
  // Only what floats over the screen (composer, toasts, sheets, the jump and New chat buttons; level `lift`) is lifted.
  if (level === 'sheet') {
    return <View testID={testID} style={[{ borderRadius: radius, backgroundColor: fill === 'lift' ? c.lift : c.raised }, style]}><View style={[st.clip, { borderRadius: radius }, innerStyle]}>{children}</View></View>;
  }
  const look = liftStyle(c, name, level, fill);
  const { backgroundColor, borderColor, borderWidth, ...shadow } = look;
  return (
    <View testID={testID} style={[{ borderRadius: radius, backgroundColor, ...shadow }, style]}>
      <View style={[st.clip, { borderRadius: radius, borderColor, borderWidth }, innerStyle]}>
        <TopLight radius={radius} />
        {children}
      </View>
    </View>
  );
}

export const CARD_VARIANTS = ['plain', 'raised'] as const;
export const CARD_SIZES = { md: SPACE.lg } as const;
export type CardVariant = (typeof CARD_VARIANTS)[number];

/** A padded surface. `raised` sits above the page (the pinned approval) (ticket 1183: no `alert` edge variant; a status is a chip). */
export function Card({ children, variant = 'plain', testID, padded = true, style }: { children: ReactNode; variant?: CardVariant; testID?: string; padded?: boolean; style?: object }) {
  const { c } = useTheme();
  // `raised` is a lifted sheet (rim, top light, soft drop); `plain` is fill-only so it can sit inside a sheet.
  if (variant === 'raised') return <Lift testID={testID} style={style as StyleProp<ViewStyle>} innerStyle={padded ? st.padded : null}>{children}</Lift>;
  return <View testID={testID} style={[st.card, padded ? st.padded : null, { backgroundColor: c.raised }, style]}>{children}</View>;
}

export const NOTICE_VARIANTS = ['info', 'warning', 'error', 'action'] as const;
export const NOTICE_SIZES = { md: HIT } as const;
export type NoticeVariant = (typeof NOTICE_VARIANTS)[number];

/** A line the reader should not miss, in words: a failure (red), a warning (amber edge), news, or an action. Read out when it appears. */
export function Notice({ text, variant = 'info', action, testID, title }: { text: string; variant?: NoticeVariant; action?: { label: string; onPress: () => void; testID: string }; testID?: string; title?: string }) {
  const { c } = useTheme();
  // Fill only; a status edge (red or amber) is the one border it may have.
  const look = variant === 'error' ? { backgroundColor: c['danger-surface'], borderColor: c['danger-text'] } : variant === 'warning' ? { backgroundColor: c.raised, borderColor: c['attn-border'] } : { backgroundColor: c.raised, borderColor: 'transparent' };
  const ink = variant === 'error' ? c['danger-text'] : c.foreground;
  return (
    <View style={[st.notice, look]} accessibilityRole={variant === 'error' ? 'alert' : 'text'} accessibilityLiveRegion="polite" testID={testID}>
      <View style={st.grow}>
        {title ? <T style={[TYPE.footnote, st.semi, { color: variant === 'warning' ? c['attn-text'] : ink }]}>{title}</T> : null}
        <T style={[TYPE.subhead, { color: ink }]}>{text}</T>
      </View>
      {action ? <Button variant="ghost" label={action.label} onPress={action.onPress} testID={action.testID} /> : null}
    </View>
  );
}

export const METER_VARIANTS = ['bar', 'ring', 'segmented'] as const;
export const METER_SIZES = { bar: SPACE.xs + SPACE.xs / 2 } as const;
/** The Mac's usage rule: amber from here, red at 100 (`WIDGETS.usageMeter`). */
export const METER_NEAR = 80;
export const METER_REACHED = 100;

/** A usage bar. `percent` null = the CLI did not report it: an empty track, never a zero. Amber near the limit, red at it. */
export function Meter({ percent, width, testID, label, tone }: { percent: number | null; width?: number | `${number}%`; testID?: string; label?: string; /** The caller's own verdict (a limit the Mac reported below 100%) wins over the share. */ tone?: 'ok' | 'near' | 'reached' }) {
  const { c } = useTheme();
  const known = percent !== null && Number.isFinite(percent);
  const v = known ? Math.min(100, Math.max(0, percent)) : 0;
  const state = !known ? 'unknown' : tone ?? (v >= METER_REACHED ? 'reached' : v >= METER_NEAR ? 'near' : 'ok');
  const fill = state === 'reached' ? c.danger : state === 'near' ? c.attn : c.accent;
  return (
    <View style={[st.track, { backgroundColor: c.fill }, width !== undefined ? { width } : st.grow]} testID={testID} accessibilityRole="progressbar" accessibilityLabel={label}
      accessibilityValue={known ? { min: 0, max: 100, now: Math.round(v) } : { text: 'Not reported' }}>
      {known ? <View style={[st.fill, { width: `${v}%`, backgroundColor: fill }]} /> : null}
    </View>
  );
}

export const LOADER_VARIANTS = ['spinner'] as const;
export const LOADER_SIZES = { md: SPACE.lg } as const;
/** The one spinner. */
export function Loader({ size = 'small', testID }: { size?: 'small' | 'large' | 'tiny'; testID?: string }) {
  const { c } = useTheme();
  // `tiny` is the status-dot box (12 pt): a list row or the Mac card draws it where a dot would sit, so the text column does not move.
  if (size === 'tiny') {
    return (
      <View style={st.tiny}>
        <View style={st.tinyScale}><ActivityIndicator size="small" color={c.link} testID={testID} accessibilityRole="progressbar" /></View>
      </View>
    );
  }
  return <ActivityIndicator size={size} color={c.link} testID={testID} accessibilityRole="progressbar" />;
}

export const EMPTY_VARIANTS = ['page', 'compact'] as const;
/**
 * IDX-1354: one voice for every empty state (as on the Mac): the title is one short line with no full stop; a second sentence in the title moves to
 * the hint line under it. Callers pass their copy as it is; the words do not change, only where they sit.
 */
export function emptyWords(title: string, hint?: string): { title: string; hint?: string } {
  const t = title.trim();
  const cut = /^(.+?[.!?])\s+(\S.*)$/s.exec(t);
  const head = (cut ? cut[1]! : t).replace(/\.$/, '');
  const rest = [cut?.[2], hint].filter((x): x is string => !!x && x.trim() !== '').join(' ');
  return rest ? { title: head, hint: rest } : { title: head };
}
/** A calm centred state: an icon, a title, one line, and at most one action. `compact` sits inside a card. */
export function EmptyState({ title: rawTitle, hint: rawHint, busy, testID, actionLabel, onAction, icon = 'inbox', variant = 'page' }: { title: string; hint?: string; busy?: boolean; testID?: string; actionLabel?: string; onAction?: () => void; icon?: IconName; variant?: (typeof EMPTY_VARIANTS)[number] }) {
  const { c } = useTheme();
  const { title, hint } = emptyWords(rawTitle, rawHint);
  return (
    <View style={[st.empty, variant === 'compact' ? st.emptyCompact : null]} testID={testID}>
      <View style={st.emptyIcon} accessibilityElementsHidden>
        {busy ? <Loader /> : <Icon name={icon} color={c['ink-3']} size={SPACE.xxl - SPACE.sm} />}
      </View>
      <T style={[TYPE.title3, st.center, { color: c['foreground-strong'] }]}>{title}</T>
      {hint ? <T style={[TYPE.secondary, st.center, { color: c['ink-2'] }]}>{hint}</T> : null}
      {actionLabel && onAction ? <Button variant="primary" label={actionLabel} onPress={onAction} testID={`${testID}-action`} style={st.emptyAction} /> : null}
    </View>
  );
}

export const SKELETON_VARIANTS = ['block', 'rows'] as const;
/** List-shaped placeholders so a screen does not jump from a spinner to rows. Static, so Reduce Motion has nothing to turn off. */
export function Skeleton({ testID, rows = 4, variant = 'rows' }: { testID: string; rows?: number; variant?: (typeof SKELETON_VARIANTS)[number] }) {
  const { c } = useTheme();
  const n = variant === 'block' ? 1 : rows;
  return (
    <View style={st.bones} testID={testID}>
      {Array.from({ length: n }, (_, i) => (
        <View key={i} style={st.bonesRow} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {!i ? null : <View style={[st.line, { backgroundColor: c.hairline }]} />}
          <View style={st.grow}>
            <View style={[st.bone, { width: '62%', backgroundColor: c.fill }]} />
            <View style={[st.bone, st.boneShort, { backgroundColor: c.fill }]} />
          </View>
        </View>
      ))}
    </View>
  );
}

export const TOAST_VARIANTS = ['info', 'undo', 'error'] as const;
/** A line over the content: words, and an Undo while something waits to be sent (`undo`). */
export function Toast({ note, onAction, actionLabel, variant = 'undo', testID, actionTestID }: { note: string | null; onAction?: () => void; actionLabel?: string; variant?: (typeof TOAST_VARIANTS)[number]; testID: string; /** Defaults to `${testID}-undo`. */ actionTestID?: string }) {
  const { c } = useTheme();
  if (!note) return null;
  return (
    <Lift level="lift" fill="lift" style={st.toastOuter} innerStyle={st.toast} testID={testID}>
      <View style={st.toastRow} accessibilityRole="alert">
        <T style={[TYPE.subhead, st.grow, { color: variant === 'error' ? c['danger-text'] : c.foreground }]}>{note}</T>
        {onAction && actionLabel ? <Button variant="ghost" label={actionLabel} onPress={onAction} testID={actionTestID ?? `${testID}-undo`} /> : null}
      </View>
    </Lift>
  );
}

const st = StyleSheet.create({
  grow: { flex: 1 },
  semi: { fontWeight: '600' },
  center: { textAlign: 'center' },
  card: { borderRadius: RADIUS.card },
  clip: { overflow: 'hidden' },
  topLight: { position: 'absolute', top: 0, height: HAIRLINE, zIndex: 1 },
  padded: { padding: CARD_SIZES.md, gap: SPACE.md },
  notice: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md, minHeight: NOTICE_SIZES.md, paddingVertical: SPACE.sm, paddingHorizontal: SPACE.lg, borderRadius: RADIUS.card, borderWidth: HAIRLINE },
  track: { height: METER_SIZES.bar, borderRadius: RADIUS.pill, overflow: 'hidden' },
  fill: { height: METER_SIZES.bar },
  tiny: { width: SPACE.md, height: SPACE.md, alignItems: 'center', justifyContent: 'center' },
  tinyScale: { transform: [{ scale: 0.6 }] },
  empty: { alignItems: 'center', justifyContent: 'center', gap: SPACE.sm, paddingHorizontal: SPACE.xl, paddingVertical: SPACE.xxl },
  emptyCompact: { paddingVertical: SPACE.xl },
  emptyIcon: { width: HIT + SPACE.lg, height: HIT + SPACE.lg, alignItems: 'center', justifyContent: 'center', marginBottom: SPACE.xs },
  bones: { marginHorizontal: 0 },
  emptyAction: { marginTop: SPACE.sm, minWidth: HIT * 3 },
  group: { marginHorizontal: SPACE.lg, borderRadius: RADIUS.card, overflow: 'hidden' },
  bonesRow: { flexDirection: 'row', alignItems: 'center', minHeight: HIT, paddingVertical: SPACE.md, paddingLeft: SPACE.lg, paddingRight: SPACE.md },
  line: { position: 'absolute', top: 0, left: SPACE.lg, right: 0, height: HAIRLINE },
  bone: { height: SPACE.md, borderRadius: RADIUS.well, marginVertical: SPACE.xs / 2 },
  boneShort: { width: '40%', height: SPACE.sm + SPACE.xs / 2 },
  toastOuter: { marginHorizontal: SPACE.lg, marginBottom: SPACE.sm },
  toast: {},
  toastRow: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, paddingLeft: SPACE.lg, paddingRight: SPACE.xs, minHeight: HIT + SPACE.xs },
});
