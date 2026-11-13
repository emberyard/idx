import type { ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { HAIRLINE, HIT, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { Icon, T, type IconName } from './base';
import { Button, IconButton } from './Button';

/**
 * IDX-1164 (wave 3, lane K5): the native surfaces on the shared contract: Card, Notice, Meter, EmptyState, Loader, Skeleton and Toast. Each one has the
 * variant and size table the manifest (`kit/index.ts`) reads, and one look for the whole app.
 */
export const CARD_VARIANTS = ['plain', 'raised'] as const;
export const CARD_SIZES = { md: SPACE.lg } as const;
export type CardVariant = (typeof CARD_VARIANTS)[number];

/** A padded surface. `raised` sits above the page (the pinned approval) (ticket 1183: no `alert` edge variant; a status is a chip). */
export function Card({ children, variant = 'plain', testID, padded = true, style }: { children: ReactNode; variant?: CardVariant; testID?: string; padded?: boolean; style?: object }) {
  const { c } = useTheme();
  const look = variant === 'raised' ? { backgroundColor: c.raised, borderColor: c.separator } : { backgroundColor: c.card, borderColor: c.separator };
  return <View testID={testID} style={[st.card, padded ? st.padded : null, look, style]}>{children}</View>;
}

export const NOTICE_VARIANTS = ['info', 'warning', 'error', 'action'] as const;
export const NOTICE_SIZES = { md: HIT } as const;
export type NoticeVariant = (typeof NOTICE_VARIANTS)[number];

/** A line the reader should not miss, in words: a failure (red), a warning (amber edge), news, or an action. Read out when it appears. `onDismiss` is the close, the same control the desktop notice uses. */
export function Notice({ text, variant = 'info', action, testID, title, onDismiss, dismissLabel = 'Close' }: { text: string; variant?: NoticeVariant; action?: { label: string; onPress: () => void; testID: string }; testID?: string; title?: string; onDismiss?: () => void; dismissLabel?: string }) {
  const { c } = useTheme();
  const look = variant === 'error' ? { backgroundColor: c['danger-surface'], borderColor: c['danger-text'] } : variant === 'warning' ? { backgroundColor: c.card, borderColor: c['attn-border'] } : { backgroundColor: c.card, borderColor: c.separator };
  const ink = variant === 'error' ? c['danger-text'] : c.foreground;
  return (
    <View style={[st.notice, look]} accessibilityRole={variant === 'error' ? 'alert' : 'text'} accessibilityLiveRegion="polite" testID={testID}>
      <View>
        {title ? <T style={[TYPE.footnote, st.semi, { color: variant === 'warning' ? c['attn-text'] : ink }]}>{title}</T> : null}
        <T style={[TYPE.subhead, { color: ink }]}>{text}</T>
      </View>
      {action || onDismiss ? (
        <View style={st.noticeActions}>
          {action ? <Button variant="quiet" label={action.label} onPress={action.onPress} testID={action.testID} style={st.noticeAction} labelStyle={[TYPE.footnote, { fontWeight: '400' }]} /> : null}
          {onDismiss ? <IconButton name="close" label={dismissLabel} onPress={onDismiss} testID={testID ? `${testID}-dismiss` : 'notice-dismiss'} variant="quiet" /> : null}
        </View>
      ) : null}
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
    <View style={[st.track, { backgroundColor: c.muted }, width !== undefined ? { width } : st.grow]} testID={testID} accessibilityRole="progressbar" accessibilityLabel={label}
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
        <View style={st.tinyScale}><ActivityIndicator size="small" color={c['muted-foreground']} testID={testID} accessibilityRole="progressbar" /></View>
      </View>
    );
  }
  return <ActivityIndicator size={size} color={c['muted-foreground']} testID={testID} accessibilityRole="progressbar" />;
}

export const EMPTY_VARIANTS = ['page', 'compact'] as const;
/** A calm centred state: an icon, a title, one line, and at most one action. `compact` sits inside a card. */
export function EmptyState({ title, hint, busy, testID, actionLabel, onAction, icon = 'inbox', variant = 'page' }: { title: string; hint?: string; busy?: boolean; testID?: string; actionLabel?: string; onAction?: () => void; icon?: IconName; variant?: (typeof EMPTY_VARIANTS)[number] }) {
  const { c } = useTheme();
  return (
    <View style={[st.empty, variant === 'compact' ? st.emptyCompact : null]} testID={testID}>
      <View style={[st.emptyIcon, { backgroundColor: c.muted }]} accessibilityElementsHidden>
        {busy ? <Loader /> : <Icon name={icon} color={c['muted-foreground']} size={SPACE.xl + SPACE.xs} />}
      </View>
      <T style={[TYPE.title3, st.center, { color: c['foreground-strong'] }]}>{title}</T>
      {hint ? <T style={[TYPE.subhead, st.center, { color: c['muted-foreground'] }]}>{hint}</T> : null}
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
    <View style={[st.group, { backgroundColor: c.card }]} testID={testID}>
      {Array.from({ length: n }, (_, i) => (
        <View key={i} style={st.bonesRow} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {!i ? null : <View style={[st.line, { backgroundColor: c.separator }]} />}
          <View style={st.grow}>
            <View style={[st.bone, { width: '62%', backgroundColor: c.muted }]} />
            <View style={[st.bone, st.boneShort, { backgroundColor: c.muted }]} />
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
    <View style={[st.toast, { backgroundColor: c.card, borderColor: c.separator }]} accessibilityRole="alert" testID={testID}>
      <T style={[TYPE.subhead, st.grow, { color: variant === 'error' ? c['danger-text'] : c.foreground }]}>{note}</T>
      {onAction && actionLabel ? <Button variant="ghost" label={actionLabel} onPress={onAction} testID={actionTestID ?? `${testID}-undo`} /> : null}
    </View>
  );
}

const st = StyleSheet.create({
  grow: { flex: 1 },
  semi: { fontWeight: '600' },
  center: { textAlign: 'center' },
  card: { borderRadius: RADIUS.card, borderWidth: HAIRLINE * 2 },
  padded: { padding: CARD_SIZES.md, gap: SPACE.md },
  notice: { alignItems: 'stretch', gap: SPACE.xs, minHeight: NOTICE_SIZES.md, paddingVertical: SPACE.xs, paddingHorizontal: SPACE.md, borderRadius: RADIUS.card, borderWidth: HAIRLINE },
  noticeActions: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: SPACE.xs },
  noticeAction: { minHeight: 28, paddingHorizontal: SPACE.sm, paddingVertical: 0 },
  track: { height: METER_SIZES.bar, borderRadius: RADIUS.pill, overflow: 'hidden' },
  fill: { height: METER_SIZES.bar },
  tiny: { width: SPACE.md, height: SPACE.md, alignItems: 'center', justifyContent: 'center' },
  tinyScale: { transform: [{ scale: 0.6 }] },
  empty: { alignItems: 'center', justifyContent: 'center', gap: SPACE.sm, paddingHorizontal: SPACE.xl, paddingVertical: SPACE.xxl },
  emptyCompact: { paddingVertical: SPACE.xl },
  emptyIcon: { width: HIT + SPACE.lg, height: HIT + SPACE.lg, borderRadius: (HIT + SPACE.lg) / 2, alignItems: 'center', justifyContent: 'center', marginBottom: SPACE.xs },
  emptyAction: { marginTop: SPACE.sm, minWidth: HIT * 3 },
  group: { marginHorizontal: SPACE.lg, borderRadius: RADIUS.card, overflow: 'hidden' },
  bonesRow: { flexDirection: 'row', alignItems: 'center', minHeight: HIT, paddingVertical: SPACE.md, paddingLeft: SPACE.lg, paddingRight: SPACE.md },
  line: { position: 'absolute', top: 0, left: SPACE.lg, right: 0, height: HAIRLINE },
  bone: { height: SPACE.md, borderRadius: RADIUS.control, marginVertical: SPACE.xs / 2 },
  boneShort: { width: '40%', height: SPACE.sm + SPACE.xs / 2 },
  toast: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, marginHorizontal: SPACE.lg, marginBottom: SPACE.sm, paddingLeft: SPACE.lg, paddingVertical: SPACE.xs, borderRadius: RADIUS.control, borderWidth: HAIRLINE },
});
