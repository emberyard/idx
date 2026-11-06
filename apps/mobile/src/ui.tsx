import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { ActivityIndicator, Keyboard, Platform, Pressable, StyleSheet, Text, TextInput, View, type NativeSyntheticEvent, type NativeScrollEvent, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';
import { AGENT_CHOICE_LABEL, CLI_MARK, GLOSSARY, PHONE_REMOTE, PHONE_USAGE } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { BrandMark, isBrandIcon } from './BrandMark';
import type { Session } from '@idx/protocol/schemas';
import { useApp, type Place } from './store';
import { BIG, CHROME_SCALE, CODE_SCALE, HAIRLINE, HIT, MAX_SCALE, MEDIUM, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme, type Palette } from './theme';

const A = PHONE_REMOTE.app;
const N = PHONE_REMOTE.native.copy;
const M = PHONE_NATIVE.mac;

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

/** Text with Dynamic Type capped at `MAX_SCALE`; code (the monospaced face) at `CODE_SCALE`. A caller's own cap wins. */
export function T({ style, children, ...rest }: ComponentProps<typeof Text> & { style?: StyleProp<TextStyle> }) {
  const mono = StyleSheet.flatten(style)?.fontFamily === TYPE.code.fontFamily;
  return <Text maxFontSizeMultiplier={mono ? CODE_SCALE : MAX_SCALE} style={style} {...rest}>{children}</Text>;
}

/** A thin chevron drawn with two borders, so it is crisp at any size and needs no icon font. */
const CHEVRON_TURN = { left: '45deg', right: '-135deg', up: '135deg', down: '-45deg' } as const;

/** A chevron drawn with two borders. `up` is the send mark; `down` opens a chip or a folded step. */
export function Chevron({ color, dir = 'left', size = SPACE.md }: { color: string; dir?: 'left' | 'right' | 'up' | 'down'; size?: number }) {
  const w = HAIRLINE * 2.5;
  const shift = dir === 'left' ? size * 0.25 : dir === 'right' ? -size * 0.25 : 0;
  const lift = dir === 'up' ? size * 0.2 : dir === 'down' ? -size * 0.2 : 0;
  return (
    <View style={{ width: size, height: size, justifyContent: 'center', alignItems: 'center' }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={{ width: size * 0.62, height: size * 0.62, borderLeftWidth: w, borderBottomWidth: w, borderColor: color, transform: [{ rotate: CHEVRON_TURN[dir] }], marginLeft: shift, marginTop: lift }} />
    </View>
  );
}

export type IconName = 'inbox' | 'folder' | 'search' | 'pulse' | 'plus' | 'gear' | 'arrow-up' | 'stop' | 'close';

/**
 * The app's drawn icons (no icon font, no image assets): one stroke weight, one box. Inbox is a tray, Projects a folder, Search a lens,
 * Activity three lines of a feed, Settings a toothed ring.
 */
export function Icon({ name, color, size = SPACE.xl }: { name: IconName; color: string; size?: number }) {
  const sw = Math.max(1.5, size / 13);
  const box = { width: size, height: size } as const;
  const hide = { accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' as const };
  if (name === 'folder') {
    return (
      <View style={[box, { justifyContent: 'flex-end', paddingBottom: size * 0.1 }]} {...hide}>
        <View style={{ height: size * 0.62, borderWidth: sw, borderColor: color, borderRadius: size * 0.14 }} />
        <View style={{ position: 'absolute', top: size * 0.14, left: 0, width: size * 0.44, height: size * 0.2, borderWidth: sw, borderBottomWidth: 0, borderColor: color, borderTopLeftRadius: size * 0.12, borderTopRightRadius: size * 0.12 }} />
      </View>
    );
  }
  if (name === 'search') {
    return (
      <View style={box} {...hide}>
        <View style={{ position: 'absolute', top: size * 0.08, left: size * 0.08, width: size * 0.62, height: size * 0.62, borderRadius: size, borderWidth: sw, borderColor: color }} />
        <View style={{ position: 'absolute', width: size * 0.34, height: sw, borderRadius: sw, backgroundColor: color, bottom: size * 0.17, right: size * 0.02, transform: [{ rotate: '45deg' }] }} />
      </View>
    );
  }
  if (name === 'pulse') {
    return (
      <View style={[box, { justifyContent: 'center', gap: size * 0.17, paddingHorizontal: size * 0.06 }]} {...hide}>
        {[1, 0.72, 0.44].map((w) => <View key={w} style={{ height: sw, width: `${w * 100}%`, borderRadius: sw, backgroundColor: color }} />)}
      </View>
    );
  }
  if (name === 'plus' || name === 'close') {
    return (
      <View style={[box, { alignItems: 'center', justifyContent: 'center', transform: name === 'close' ? [{ rotate: '45deg' }] : [] }]} {...hide}>
        <View style={{ position: 'absolute', width: size * 0.7, height: sw, borderRadius: sw, backgroundColor: color }} />
        <View style={{ position: 'absolute', width: sw, height: size * 0.7, borderRadius: sw, backgroundColor: color }} />
      </View>
    );
  }
  if (name === 'gear') {
    const tooth = { position: 'absolute' as const, top: 0, left: size / 2 - sw, width: sw * 2, height: size * 0.22, borderRadius: sw / 2, backgroundColor: color };
    return (
      <View style={[box, { alignItems: 'center', justifyContent: 'center' }]} {...hide}>
        {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => (
          <View key={deg} style={[StyleSheet.absoluteFill, { transform: [{ rotate: `${deg}deg` }] }]}><View style={tooth} /></View>
        ))}
        <View style={{ width: size * 0.68, height: size * 0.68, borderRadius: size, borderWidth: sw, borderColor: color, alignItems: 'center', justifyContent: 'center' }}>
          <View style={{ width: size * 0.22, height: size * 0.22, borderRadius: size, borderWidth: sw, borderColor: color }} />
        </View>
      </View>
    );
  }
  if (name === 'arrow-up') {
    return (
      <View style={[box, { alignItems: 'center', justifyContent: 'center' }]} {...hide}>
        <View style={{ position: 'absolute', width: sw * 1.2, height: size * 0.62, top: size * 0.24, borderRadius: sw, backgroundColor: color }} />
        <View style={{ position: 'absolute', top: size * 0.2, width: size * 0.44, height: size * 0.44, borderLeftWidth: sw * 1.2, borderTopWidth: sw * 1.2, borderColor: color, transform: [{ rotate: '45deg' }] }} />
      </View>
    );
  }
  if (name === 'stop') {
    return <View style={[box, { alignItems: 'center', justifyContent: 'center' }]} {...hide}><View style={{ width: size * 0.42, height: size * 0.42, borderRadius: size * 0.08, backgroundColor: color }} /></View>;
  }
  // inbox: a tray with a lip
  return (
    <View style={[box, { justifyContent: 'flex-end', paddingBottom: size * 0.1 }]} {...hide}>
      <View style={{ height: size * 0.42, borderWidth: sw, borderColor: color, borderBottomLeftRadius: size * 0.14, borderBottomRightRadius: size * 0.14, borderTopLeftRadius: size * 0.04, borderTopRightRadius: size * 0.04 }} />
      <View style={{ position: 'absolute', bottom: size * 0.1 + size * 0.42 - sw, left: size * 0.1, right: size * 0.1, height: size * 0.36, borderWidth: sw, borderBottomWidth: 0, borderColor: color, borderTopLeftRadius: size * 0.12, borderTopRightRadius: size * 0.12 }} />
      <View style={{ position: 'absolute', bottom: size * 0.1 + size * 0.18, left: size * 0.3, right: size * 0.3, height: sw, borderRadius: sw, backgroundColor: color }} />
    </View>
  );
}

/** A round 44 pt icon button in the header (Settings, New chat). The label is for VoiceOver. */
export function IconButton({ name, label, onPress, testID, tone = 'plain' }: { name: IconName; label: string; onPress: () => void; testID: string; tone?: 'plain' | 'filled' }) {
  const { c } = useTheme();
  const filled = tone === 'filled';
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} testID={testID} hitSlop={SPACE.xs}
      style={({ pressed }) => [s.iconBtn, { backgroundColor: filled ? c.accent : c.muted }, pressed ? s.pressed : null]}>
      <Icon name={name} color={filled ? c['on-accent'] : c.foreground} size={SPACE.lg + SPACE.xs} />
    </Pressable>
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

/**
 * Compact nav bar: a chevron and the previous screen's name (a short word: the tab, or "Back"), then the title on its own line
 * so a long chat name gets the whole width. The subtitle (project · state) sits under it at footnote size.
 */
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
            <Chevron color={c.foreground} size={SPACE.lg + SPACE.xs} />
            <T style={[TYPE.body, s.backWord, { color: c.foreground }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE}>{from}</T>
          </Pressable>
        ) : null}
        <View style={s.barTitle}>
          <T style={[TYPE.headline, { color: c['foreground-strong'] }]} numberOfLines={1} accessibilityRole="header" maxFontSizeMultiplier={CHROME_SCALE}>{title}</T>
          {subtitle ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE}>{subtitle}</T> : null}
        </View>
        {action ? <View style={s.barAction}>{action}</View> : null}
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
          maxFontSizeMultiplier={CHROME_SCALE} adjustsFontSizeToFit minimumFontScale={0.7}>{title}</T>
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

type Kind = 'primary' | 'secondary' | 'tinted' | 'plain' | 'quiet' | 'danger' | 'destructive';
/**
 * Buttons. primary: ink fill (one per screen or card). secondary: neutral fill. tinted: soft neutral fill. plain: ink text only.
 * quiet: muted text. danger: soft red fill (Stop, Deny on a serious request). destructive: red fill with white text (the one
 * serious Allow). `big` = the iOS large button (50 pt), else 44 pt.
 */
export function Btn({ label, onPress, kind = 'secondary', big, disabled, testID, style, accessibilityLabel, icon }: {
  label: string; onPress: () => void; kind?: Kind; big?: boolean; disabled?: boolean; testID: string; style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string; icon?: ReactNode;
}) {
  const { c } = useTheme();
  const { bg, fg } = btnColors(kind, c);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress} testID={testID}
      style={({ pressed }) => [s.btn, big ? s.btnBig : null, kind === 'plain' || kind === 'quiet' ? s.btnBare : null, { backgroundColor: bg, opacity: disabled ? 0.38 : pressed ? 0.72 : 1 }, style]}>
      {icon}
      <T style={[big ? TYPE.headline : [TYPE.body, SEMIBOLD], { color: fg }]} numberOfLines={1}>{label}</T>
    </Pressable>
  );
}

export function btnColors(kind: Kind, c: Palette): { bg: string; fg: string } {
  switch (kind) {
    case 'primary': return { bg: c.accent, fg: c['on-accent'] };
    case 'tinted': return { bg: c['accent-tint'], fg: c['foreground-strong'] };
    case 'plain': return { bg: 'transparent', fg: c['foreground-strong'] };
    case 'quiet': return { bg: 'transparent', fg: c['muted-foreground'] };
    case 'danger': return { bg: c['error-surface'], fg: c['error-foreground'] };
    case 'destructive': return { bg: c.error, fg: c['error-contrast'] };
    default: return { bg: c.muted, fg: c['foreground-strong'] };
  }
}

/** A selectable capsule (New chat: project, agent, mode). Selected = ink edge and a soft fill, plus a check for VoiceOver's sake. */
export function Chip({ label, on, onPress, testID, mark }: { label: string; on: boolean; onPress: () => void; testID: string; mark?: string }) {
  const { c } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: on }} onPress={onPress} testID={testID}
      style={({ pressed }) => [s.chip, { backgroundColor: on ? c['accent-tint'] : c.card, borderColor: on ? c.accent : c.separator, borderWidth: on ? HAIRLINE * 1.5 : HAIRLINE }, pressed ? s.pressed : null]}>
      {mark ? <BrandMark id={mark} size={16} /> : null}
      <T style={[TYPE.subhead, on ? SEMIBOLD : MEDIUM, { color: on ? c['foreground-strong'] : c.foreground }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE}>{label}</T>
    </Pressable>
  );
}

/** A settings switch. The track and thumb use surface tokens; the on state uses the ink accent, never a second colour. */
export function SwitchRow({ label, value, onChange, disabled, testID, first }: {
  label: string; value: boolean; onChange: (next: boolean) => void; disabled?: boolean; testID: string; first?: boolean;
}) {
  const { c } = useTheme();
  return (
    <Pressable accessibilityRole="switch" accessibilityLabel={label} accessibilityState={{ checked: value, disabled: !!disabled }}
      disabled={disabled} onPress={() => onChange(!value)} testID={testID}
      style={({ pressed }) => [s.switchRow, { borderTopWidth: first ? 0 : HAIRLINE, borderTopColor: c.separator, opacity: disabled ? 0.38 : pressed ? 0.72 : 1 }]}>
      <T style={[TYPE.body, s.grow, { color: c['foreground-strong'] }]}>{label}</T>
      <View style={[s.switchTrack, { backgroundColor: value ? c.accent : c.muted }]}>
        <View style={[s.switchThumb, { backgroundColor: value ? c['on-accent'] : c.card, alignSelf: value ? 'flex-end' : 'flex-start' }]} />
      </View>
    </Pressable>
  );
}

/** A segmented control (Appearance: System, Light, Dark). One row, equal parts, 44 pt tall. */
export function Segmented<V extends string>({ value, options, onChange, testID }: { value: V; options: ReadonlyArray<{ id: V; label: string }>; onChange: (v: V) => void; testID: string }) {
  const { c } = useTheme();
  return (
    <View style={[s.segment, { backgroundColor: c.muted }]} accessibilityRole="radiogroup" testID={testID}>
      {options.map((o) => {
        const on = o.id === value;
        return (
          <Pressable key={o.id} accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={o.label} onPress={() => onChange(o.id)} testID={`${testID}-${o.id}`}
            style={[s.segmentPart, on ? { backgroundColor: c.raised, borderColor: c.separator, borderWidth: HAIRLINE } : null]}>
            <T style={[TYPE.subhead, on ? SEMIBOLD : MEDIUM, { color: on ? c['foreground-strong'] : c['muted-foreground'] }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE}>{o.label}</T>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A section heading above a grouped list. `tone="needs"` is the Needs you heading (the one amber heading). */
export function SectionTitle({ title, count, inset = true, tone }: { title: string; count?: number; inset?: boolean; tone?: 'needs' | undefined }) {
  const { c } = useTheme();
  return (
    <T style={[TYPE.footnote, SEMIBOLD, s.section, inset ? null : s.flush, { color: tone === 'needs' ? c['attn-needs-foreground'] : c['muted-foreground'] }]} accessibilityRole="header">
      {title.toUpperCase()}{count ? `  ${count}` : ''}
    </T>
  );
}

/** An inset grouped list. `tone="error"` is a red-edged group (a failure the reader should not miss). */
export function Group({ children, tone, testID }: { children: ReactNode; tone?: 'needs' | 'error'; testID?: string }) {
  const { c } = useTheme();
  const look = tone === 'error' ? { backgroundColor: c['error-surface'], borderColor: c.error, borderWidth: HAIRLINE } : { backgroundColor: c.card };
  return <View style={[s.group, look]} testID={testID} accessibilityLabel={tone === 'needs' ? 'needs' : undefined}>{children}</View>;
}

/**
 * A list row: the chat title first (full width, with its age), then the CLI mark and project, then what happened behind a status
 * dot. The mark and the dot share one 16 pt column, so every line starts on the same edge. `first` hides the hairline above;
 * `strong` bolds the title (an unread reply). The row is at least 44 pt tall.
 */
export function Row({ title, eyebrow, kind, age, detail, detailTone, detailLines = 2, detailMark, flag, strong, first, onPress, testID, accessory }: {
  title: string; eyebrow?: string | undefined; kind?: string | undefined; age?: string | undefined; detail?: string | undefined;
  detailTone?: 'needs' | 'error' | 'new' | 'running' | undefined; detailLines?: number; detailMark?: string | undefined; flag?: string | undefined; strong?: boolean; first?: boolean; onPress: () => void; testID: string; accessory?: ReactNode;
}) {
  const { c } = useTheme();
  const dotColor = detailTone === 'needs' ? c['attn-needs'] : detailTone === 'error' ? c.error : detailTone === 'new' ? c['attn-new'] : detailTone === 'running' ? c['attn-running'] : null;
  const detailColor = detailTone === 'error' ? c['error-foreground'] : detailTone === 'new' ? c['foreground-strong'] : c['muted-foreground'];
  return (
    <Pressable accessibilityRole="button" onPress={onPress} testID={testID} style={({ pressed }) => [s.row, pressed ? { backgroundColor: c.hover } : null]}>
      {!first ? <View style={[s.rowLine, { backgroundColor: c.separator }]} /> : null}
      <View style={s.rowMain}>
        <View style={s.rowTitle}>
          <T style={[TYPE.body, strong ? SEMIBOLD : MEDIUM, s.shrink, s.grow, { color: c['foreground-strong'] }]} numberOfLines={2}>{title}</T>
          {flag ? <Tag text={flag} tone={detailTone === 'error' ? 'error' : 'needs'} /> : null}
          {age ? <T style={[TYPE.footnote, s.age, { color: c['subtle-foreground'] }]}>{age}</T> : null}
        </View>
        {eyebrow || (kind && !detail) ? (
          <View style={s.rowMeta}>
            <View style={s.lead}>{kind ? <CliMark kind={kind} /> : null}</View>
            <T style={[TYPE.footnote, s.shrink, { color: c['muted-foreground'] }]} numberOfLines={1}>{eyebrow ?? ''}</T>
          </View>
        ) : null}
        {detail ? (
          <View style={s.rowMeta}>
            {kind && !eyebrow ? <View style={[s.lead, s.leadTop]}><CliMark kind={kind} /></View> : null}
            <View style={[s.lead, s.leadTop]}>{dotColor ? <View style={[s.dot, { backgroundColor: dotColor }]} /> : null}</View>
            <T style={[TYPE.subhead, s.grow, { color: detailColor }]} numberOfLines={detailLines}>{markText(detail, detailMark, c['foreground-strong'])}</T>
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
        <T style={[TYPE.body, { color: c['foreground-strong'] }]} numberOfLines={2}>{title}</T>
        {detail ? <T style={[TYPE.subhead, { color: c['muted-foreground'] }]} numberOfLines={2}>{detail}</T> : null}
      </View>
    </View>
  );
}

/** Which CLI a chat runs on: the company mark (ticket 813), with the name for VoiceOver. */
export function CliMark({ kind: raw }: { kind: string }) {
  const { c } = useTheme();
  // A plain terminal chat draws the terminal mark rather than two letters.
  const kind = raw === 'shell' ? 'terminal' : raw;
  const name = (AGENT_CHOICE_LABEL as Readonly<Record<string, string>>)[kind] ?? (CLI_MARK.names as Readonly<Record<string, string>>)[kind] ?? kind;
  if (!isBrandIcon(kind)) return <T style={[TYPE.caption, { color: c['muted-foreground'] }]} numberOfLines={1}>{name.slice(0, 2)}</T>;
  return <BrandMark id={kind} size={14} />;
}

/** A small inline pill (risk word, New reply). Words carry the meaning; colour only repeats it. */
export function Tag({ text, tone = 'quiet', testID }: { text: string; tone?: 'quiet' | 'needs' | 'error' | 'new' | 'danger'; testID?: string }) {
  const { c } = useTheme();
  const look = tagColors(tone, c);
  return (
    <View style={[s.tag, { backgroundColor: look.bg }]} testID={testID}>
      <T style={[TYPE.caption, SEMIBOLD, { color: look.fg }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE}>{text}</T>
    </View>
  );
}

export function tagColors(tone: 'quiet' | 'needs' | 'error' | 'new' | 'danger', c: Palette): { bg: string; fg: string } {
  if (tone === 'needs') return { bg: c['warning-surface'], fg: c['warning-foreground'] };
  if (tone === 'error' || tone === 'danger') return { bg: c['error-surface'], fg: c['error-foreground'] };
  if (tone === 'new') return { bg: c['accent-tint'], fg: c['foreground-strong'] };
  return { bg: c.muted, fg: c['muted-foreground'] };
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
export function EmptyState({ title, hint, busy, testID, actionLabel, onAction, icon = 'inbox' }: { title: string; hint?: string; busy?: boolean; testID?: string; actionLabel?: string; onAction?: () => void; icon?: IconName }) {
  const { c } = useTheme();
  return (
    <View style={s.emptyState} testID={testID}>
      <View style={[s.emptyIcon, { backgroundColor: c.muted }]} accessibilityElementsHidden>
        {busy ? <ActivityIndicator color={c['muted-foreground']} /> : <Icon name={icon} color={c['muted-foreground']} size={SPACE.xl + SPACE.xs} />}
      </View>
      <T style={[TYPE.title3, s.center, { color: c['foreground-strong'] }]}>{title}</T>
      {hint ? <T style={[TYPE.subhead, s.center, { color: c['muted-foreground'] }]}>{hint}</T> : null}
      {actionLabel && onAction ? <Btn kind="primary" label={actionLabel} onPress={onAction} testID={`${testID}-action`} style={s.emptyAction} /> : null}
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
            <View style={[s.bone, { width: '62%', backgroundColor: c.muted }]} />
            <View style={[s.bone, s.boneShort, { backgroundColor: c.muted }]} />
          </View>
        </View>
      ))}
    </Group>
  );
}

/** One search box: 44 pt, a lens, a clear button, and Cancel while it is focused. */
export function SearchField({ value, onChange, placeholder, testID, onCancel }: { value: string; onChange: (v: string) => void; placeholder: string; testID: string; onCancel?: () => void }) {
  const { c } = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View style={s.searchRow}>
      <View style={[s.searchBox, { backgroundColor: c.muted }]}>
        <Icon name="search" color={c['muted-foreground']} size={SPACE.lg + SPACE.xs / 2} />
        <TextInput style={[TYPE.body, s.grow, { color: c.foreground, padding: 0 }]} value={value} onChangeText={onChange} autoCapitalize="none" autoCorrect={false}
          returnKeyType="search" maxFontSizeMultiplier={MAX_SCALE} placeholder={placeholder} placeholderTextColor={c['subtle-foreground']} accessibilityLabel={placeholder}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} testID={testID} />
        {value.length > 0 ? (
          <Pressable accessibilityRole="button" accessibilityLabel={PHONE_V2.copy.search.cancel} onPress={() => onChange('')} testID={`${testID}-clear`} hitSlop={SPACE.md}
            style={[s.clear, { backgroundColor: c['subtle-foreground'] }]}>
            <Icon name="close" color={c.background} size={SPACE.md} />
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
  const near = percent >= PHONE_USAGE_NEAR;
  return (
    <Pressable accessibilityRole="button" onPress={onPress} testID="usage-glance" style={({ pressed }) => [s.glance, { backgroundColor: c.card }, pressed ? { opacity: 0.8 } : null]}>
      <View style={[s.glanceTrack, { backgroundColor: c.muted }]}>
        <View style={[s.glanceFill, { width: `${Math.min(100, Math.max(0, percent))}%`, backgroundColor: near ? c['attn-needs'] : c.accent }]} />
      </View>
      <T style={[TYPE.subhead, s.shrink, s.grow, { color: c.foreground }]} numberOfLines={1}>{text}</T>
      <Chevron color={c['subtle-foreground']} dir="right" size={SPACE.md} />
    </Pressable>
  );
}
/** A meter at or past this share draws amber (the Usage screen's own "near" rule decides the words). */
const PHONE_USAGE_NEAR = 80;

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

/** A clock time for "last seen" and "lists from" lines. */
export const clock = (ms: number): string => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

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
    <View style={[s.conn, { backgroundColor: bad ? c['error-surface'] : c.muted }]} testID={`conn-${conn}`} accessibilityRole="alert">
      {conn === 'connecting' ? <ActivityIndicator size="small" color={c['muted-foreground']} /> : <View style={[s.dot, { backgroundColor: bad ? c.error : c['subtle-foreground'] }]} />}
      <T style={[TYPE.footnote, s.shrink, { color: bad ? c['error-foreground'] : c.foreground }]}>{text}</T>
    </View>
  );
}

/**
 * The Mac card at the top of the Inbox: which Mac, whether it answers, and how old the lists below are. Offline it never pretends:
 * it says when the Mac was last seen and when the lists were made. Unpaired it offers Pair again.
 */
export function MacCard({ onRetry, onPairAgain, onOpen }: { onRetry: () => void; onPairAgain: () => void; onOpen: () => void }) {
  const { c } = useTheme();
  const conn = useApp((x) => x.conn);
  const since = useApp((x) => x.offlineSince);
  const host = useApp((x) => x.hosts?.[0] ?? null);
  const homeAt = useApp((x) => x.homeAt);
  const name = host?.label ? host.label.replace(/:\d+$/, '') : M.fallbackName;
  const online = conn === 'online';
  const removed = conn === 'unpaired';
  const dot = online ? c.success : removed ? c.error : conn === 'connecting' ? c['attn-running'] : c['subtle-foreground'];
  const state = online ? M.connected : removed ? M.removed : conn === 'connecting' ? M.connecting : since ? `${M.offline} · ${M.lastSeen(clock(since))}` : M.offline;
  const lists = online ? null : homeAt ? M.listsFrom(clock(homeAt)) : removed ? null : M.noLists;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={[name, state, lists].filter(Boolean).join(', ')} accessibilityHint={M.openSettings} onPress={onOpen} testID={`mac-card-${conn}`}
      style={({ pressed }) => [s.mac, { backgroundColor: removed ? c['error-surface'] : c.card, borderColor: removed ? c.error : c.separator }, pressed ? { opacity: 0.85 } : null]}>
      <View style={s.macTop}>
        {conn === 'connecting' ? <ActivityIndicator size="small" color={c['muted-foreground']} /> : <View style={[s.macDot, { backgroundColor: dot }]} />}
        <View style={s.grow}>
          <T style={[TYPE.subhead, SEMIBOLD, { color: c['foreground-strong'] }]} numberOfLines={1}>{name}</T>
          <T style={[TYPE.footnote, { color: removed ? c['error-foreground'] : c['muted-foreground'] }]} testID="mac-card-state">{state}</T>
          {lists ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} testID="mac-card-lists">{lists}</T> : null}
        </View>
        {conn === 'offline' && homeAt !== null ? <Btn kind="plain" label={M.retry} onPress={onRetry} testID="mac-card-retry" /> : null}
        {removed ? <Btn kind="primary" label={M.pairAgain} onPress={onPairAgain} testID="pair-again" /> : null}
        {online ? <Chevron color={c['subtle-foreground']} dir="right" size={SPACE.md} /> : null}
      </View>
    </Pressable>
  );
}

export const s = StyleSheet.create({
  fill: { flex: 1 },
  grow: { flex: 1 },
  shrink: { flexShrink: 1 },
  center: { textAlign: 'center' },
  bold: SEMIBOLD,
  pressed: { opacity: 0.6 },
  bar: { flexDirection: 'row', alignItems: 'center', minHeight: HIT + SPACE.xs, paddingHorizontal: SPACE.sm, paddingVertical: SPACE.xs, borderBottomWidth: HAIRLINE, gap: SPACE.xs },
  back: { flexDirection: 'row', alignItems: 'center', flexGrow: 0, flexShrink: 1, maxWidth: '34%', minHeight: HIT, gap: SPACE.xs / 2, paddingRight: SPACE.xs },
  backWord: { flexShrink: 1 },
  barAction: { flexGrow: 0, flexShrink: 0, alignItems: 'flex-end', justifyContent: 'center' },
  barTitle: { flex: 1, alignItems: 'flex-start', justifyContent: 'center', minWidth: 0 },
  largeHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: SPACE.lg, paddingTop: SPACE.sm, paddingBottom: SPACE.xs, gap: SPACE.sm, minHeight: HIT + SPACE.md },
  largeCompact: { minHeight: HIT, paddingTop: 0, borderBottomWidth: HAIRLINE },
  iconBtn: { width: HIT, height: HIT, borderRadius: HIT / 2, alignItems: 'center', justifyContent: 'center' },
  btn: { minHeight: HIT, paddingHorizontal: SPACE.lg, borderRadius: RADIUS.control, flexDirection: 'row', gap: SPACE.sm, alignItems: 'center', justifyContent: 'center' },
  btnBig: { minHeight: BIG, borderRadius: RADIUS.button },
  btnBare: { paddingHorizontal: SPACE.sm },
  chip: { minHeight: HIT, paddingHorizontal: SPACE.lg, borderRadius: RADIUS.pill, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: SPACE.sm },
  segment: { flexDirection: 'row', padding: SPACE.xs / 2, borderRadius: RADIUS.control + SPACE.xs / 2, gap: SPACE.xs / 2 },
  segmentPart: { flex: 1, minHeight: HIT - SPACE.xs, alignItems: 'center', justifyContent: 'center', borderRadius: RADIUS.control, paddingHorizontal: SPACE.sm },
  section: { marginTop: SPACE.xl, marginBottom: SPACE.sm, marginHorizontal: SPACE.lg + SPACE.lg, letterSpacing: 0.4 },
  flush: { marginHorizontal: SPACE.xs, marginTop: SPACE.md, marginBottom: 0 },
  listTop: { paddingTop: SPACE.sm },
  group: { marginHorizontal: SPACE.lg, borderRadius: RADIUS.card, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md, minHeight: HIT, paddingVertical: SPACE.md, paddingLeft: SPACE.lg, paddingRight: SPACE.md },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md, minHeight: HIT, paddingVertical: SPACE.md, paddingHorizontal: SPACE.lg },
  switchTrack: { width: 51, height: 31, borderRadius: 16, padding: 2, justifyContent: 'center' },
  switchThumb: { width: 27, height: 27, borderRadius: 14 },
  rowLine: { position: 'absolute', top: 0, left: SPACE.lg, right: 0, height: HAIRLINE },
  rowMain: { flex: 1, gap: SPACE.xs },
  rowTitle: { flexDirection: 'row', alignItems: 'flex-start', gap: SPACE.sm },
  rowMeta: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  lead: { width: SPACE.lg, alignItems: 'center', justifyContent: 'center' },
  /** Puts the status dot on the first line of subhead text. */
  leadTop: { alignSelf: 'flex-start', height: TYPE.subhead.lineHeight },
  age: { marginTop: (TYPE.body.lineHeight! - TYPE.footnote.lineHeight!) / 2 },
  tag: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: SPACE.xs, borderRadius: RADIUS.pill, paddingHorizontal: SPACE.sm, paddingVertical: SPACE.xs / 2 },
  dot: { width: SPACE.sm, height: SPACE.sm, borderRadius: SPACE.xs },
  conn: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, alignSelf: 'center', marginTop: SPACE.sm, marginHorizontal: SPACE.lg, paddingVertical: SPACE.xs + SPACE.xs / 2, paddingHorizontal: SPACE.md, borderRadius: RADIUS.pill },
  empty: { marginHorizontal: SPACE.lg, marginVertical: SPACE.sm },
  emptyState: { alignItems: 'center', justifyContent: 'center', gap: SPACE.sm, paddingHorizontal: SPACE.xl, paddingVertical: SPACE.xxl },
  emptyIcon: { width: HIT + SPACE.lg, height: HIT + SPACE.lg, borderRadius: (HIT + SPACE.lg) / 2, alignItems: 'center', justifyContent: 'center', marginBottom: SPACE.xs },
  emptyAction: { marginTop: SPACE.sm, minWidth: HIT * 3 },
  bone: { height: SPACE.md, borderRadius: RADIUS.control },
  boneShort: { width: '40%', height: SPACE.sm + SPACE.xs / 2 },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  searchBox: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: HIT, borderRadius: RADIUS.control + SPACE.xs / 2, paddingHorizontal: SPACE.md },
  clear: { width: SPACE.lg + SPACE.xs, height: SPACE.lg + SPACE.xs, borderRadius: SPACE.md, alignItems: 'center', justifyContent: 'center' },
  glance: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md, minHeight: HIT, marginHorizontal: SPACE.lg, marginTop: SPACE.sm, paddingHorizontal: SPACE.lg, paddingVertical: SPACE.sm, borderRadius: RADIUS.card },
  glanceTrack: { width: SPACE.xxl, height: SPACE.sm - SPACE.xs / 2, borderRadius: RADIUS.pill, overflow: 'hidden' },
  glanceFill: { height: SPACE.sm },
  pad: { padding: SPACE.lg, gap: SPACE.md },
  mac: { marginHorizontal: SPACE.lg, marginTop: SPACE.sm, paddingHorizontal: SPACE.lg, paddingVertical: SPACE.md, borderRadius: RADIUS.card, borderWidth: HAIRLINE },
  macTop: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md },
  macDot: { width: SPACE.md, height: SPACE.md, borderRadius: SPACE.md, alignSelf: 'flex-start', marginTop: (TYPE.subhead.lineHeight! - SPACE.md) / 2 },
});
