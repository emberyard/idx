import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PHONE_REMOTE } from '@idx/protocol/config';
import type { Session } from '@idx/protocol/schemas';
import { useApp } from './store';
import { HAIRLINE, HIT, RADIUS, SPACE, TYPE, useTheme } from './theme';

const A = PHONE_REMOTE.app;
const N = PHONE_REMOTE.native.copy;

export function Screen({ children, testID }: { children: ReactNode; testID: string }) {
  const { c } = useTheme();
  return (
    <SafeAreaView style={[s.fill, { backgroundColor: c.background }]} edges={['top', 'left', 'right', 'bottom']} testID={testID}>
      <ConnectionLine />
      {children}
    </SafeAreaView>
  );
}

export function Bar({ title, subtitle, onBack, action }: { title: string; subtitle?: string | undefined; onBack?: (() => void) | undefined; action?: ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={[s.bar, { borderBottomColor: c.border }]}>
      {onBack ? (
        <Pressable accessibilityRole="button" accessibilityLabel={A.back} onPress={onBack} style={s.barSide} testID="bar-back" hitSlop={SPACE.sm}>
          <Text style={[TYPE.large, { color: c.foreground }]}>‹</Text>
        </Pressable>
      ) : <View style={s.barSide} />}
      <View style={s.barTitle}>
        <Text style={[TYPE.title, s.bold, { color: c['foreground-strong'] }]} numberOfLines={1} accessibilityRole="header">{title}</Text>
        {subtitle ? <Text style={[TYPE.small, { color: c['muted-foreground'] }]} numberOfLines={1}>{subtitle}</Text> : null}
      </View>
      <View style={[s.barSide, s.barAction]}>{action}</View>
    </View>
  );
}

type Kind = 'primary' | 'secondary' | 'quiet';
export function Btn({ label, onPress, kind = 'secondary', disabled, testID, style }: { label: string; onPress: () => void; kind?: Kind; disabled?: boolean; testID: string; style?: StyleProp<ViewStyle> }) {
  const { c } = useTheme();
  const bg = kind === 'primary' ? c.primary : kind === 'secondary' ? c.secondary : 'transparent';
  const fg = kind === 'primary' ? c['primary-foreground'] : c.foreground;
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress} testID={testID}
      style={({ pressed }) => [s.btn, { backgroundColor: bg, borderColor: kind === 'quiet' ? 'transparent' : c.border, opacity: disabled ? 0.5 : pressed ? 0.8 : 1 }, style]}>
      <Text style={[TYPE.body, s.bold, { color: fg }]}>{label}</Text>
    </Pressable>
  );
}

/** `inset` false inside a padded container (the form screens), so the title lines up with what is under it. */
export function SectionTitle({ title, count, inset = true }: { title: string; count?: number; inset?: boolean }) {
  const { c } = useTheme();
  return (
    <Text style={[TYPE.small, s.section, inset ? null : s.flush, { color: c['muted-foreground'] }]} accessibilityRole="header">
      {title}{count ? ` · ${count}` : ''}
    </Text>
  );
}

/** A tappable list row. `loud` is only for Needs you (IDX-737: the one loud thing). */
export function Row({ title, sub, subLines = 2, right, onPress, loud, testID }: { title: string; sub?: string | undefined; subLines?: number; right?: ReactNode; onPress: () => void; loud?: 'needs' | 'error' | undefined; testID: string }) {
  const { c } = useTheme();
  const tone = loud === 'needs' ? { backgroundColor: c['warning-surface'], borderColor: c['warning-border'] }
    : loud === 'error' ? { backgroundColor: c['error-surface'], borderColor: c.error } : { backgroundColor: c.card, borderColor: c.border };
  return (
    <Pressable accessibilityRole="button" onPress={onPress} testID={testID} style={({ pressed }) => [s.row, tone, pressed ? { opacity: 0.85 } : null]}>
      <View style={s.rowMain}>
        <Text style={[TYPE.body, s.bold, { color: c['foreground-strong'] }]} numberOfLines={1}>{title}</Text>
        {sub ? <Text style={[TYPE.small, { color: c['muted-foreground'] }]} numberOfLines={subLines}>{sub}</Text> : null}
      </View>
      {right}
    </Pressable>
  );
}

/** A state in words (never colour alone). */
export function Tag({ text, tone = 'quiet' }: { text: string; tone?: 'quiet' | 'needs' | 'error' | 'new' }) {
  const { c } = useTheme();
  const fg = tone === 'needs' ? c['warning-foreground'] : tone === 'error' ? c.error : tone === 'new' ? c.foreground : c['muted-foreground'];
  return (
    <View style={s.tag}>
      {tone === 'new' ? <View style={[s.dot, { backgroundColor: c['attn-new'] }]} /> : null}
      <Text style={[TYPE.small, { color: fg }]}>{text}</Text>
    </View>
  );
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

/** One quiet line while the socket is not up (never a modal; the screen under it keeps what it showed). */
function ConnectionLine() {
  const { c } = useTheme();
  const conn = useApp((x) => x.conn);
  const since = useApp((x) => x.offlineSince);
  const paired = useApp((x) => (x.hosts?.length ?? 0) > 0);
  // Nothing to connect to before pairing (the pairing screen says what to do).
  if (conn === 'online' || !paired) return null;
  const text = conn === 'unpaired' ? A.unpaired : conn === 'connecting' ? A.connecting
    : since ? N.lastSeen(new Date(since).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })) : A.offline;
  return (
    <View style={[s.conn, { backgroundColor: conn === 'unpaired' ? c['error-surface'] : c.muted }]} testID={`conn-${conn}`} accessibilityRole="alert">
      <Text style={[TYPE.small, { color: conn === 'unpaired' ? c['error-foreground'] : c['muted-foreground'] }]}>{text}</Text>
    </View>
  );
}

export const s = StyleSheet.create({
  fill: { flex: 1 },
  bold: { fontWeight: '600' },
  bar: { flexDirection: 'row', alignItems: 'center', minHeight: HIT, paddingHorizontal: SPACE.sm, borderBottomWidth: HAIRLINE },
  barSide: { minWidth: HIT, minHeight: HIT, justifyContent: 'center' },
  barAction: { alignItems: 'flex-end' },
  barTitle: { flex: 1, alignItems: 'center' },
  btn: { minHeight: HIT, paddingHorizontal: SPACE.lg, borderRadius: RADIUS.control, borderWidth: HAIRLINE, alignItems: 'center', justifyContent: 'center' },
  section: { marginTop: SPACE.lg, marginBottom: SPACE.sm, marginHorizontal: SPACE.lg, textTransform: 'uppercase', letterSpacing: 0.4 },
  flush: { marginHorizontal: 0, marginTop: SPACE.sm, marginBottom: 0 },
  listTop: { paddingTop: SPACE.lg },
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: HIT, marginHorizontal: SPACE.lg, marginBottom: SPACE.sm, padding: SPACE.md, borderRadius: RADIUS.card, borderWidth: HAIRLINE },
  rowMain: { flex: 1, gap: SPACE.xs },
  tag: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs },
  dot: { width: SPACE.sm, height: SPACE.sm, borderRadius: SPACE.xs },
  conn: { paddingVertical: SPACE.xs, paddingHorizontal: SPACE.lg },
  empty: { marginHorizontal: SPACE.lg, marginVertical: SPACE.sm },
  pad: { padding: SPACE.lg, gap: SPACE.md },
});
