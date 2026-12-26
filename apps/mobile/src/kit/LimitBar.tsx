import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { WORDS } from '@idx/protocol/config';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import { PHONE_GRID } from '@idx/tokens';
import { contextLevel, type LimitBar } from '@idx/protocol/limit-view';
import { CHROME_SCALE, HAIRLINE, HIT, RADIUS, SPACE, TYPE, useTheme, type Theme } from '../theme';
import { useMacAway } from '../store';
import { Press } from './Press';
import { T } from './base';

/**
 * IDX-1534: THE plan-limit bar of the iPhone app, the same rule as the desktop (`limitBar` in @idx/protocol/limit-view, `LIMIT_VIEW.bar`).
 * The fill is what is LEFT and empties as the plan is used; the words say the same share ("80% left"). OK = ink, Low = amber with the one word,
 * Reached = an empty track with a red outline, Not reported = no bar, only the words. The even-pace tick is not
 * drawn on a phone. Every limit bar and limit colour of this app comes from this file; `test/limitSites.test.ts` fails a file that draws its own.
 */
export const LIMIT_BAR_HEIGHT = SPACE.xs + SPACE.xs / 2;

type Colors = Theme['c'];
/**
 * The colour of a limit's figure and state word, and of its fill (the only place a limit picks a colour in this app). `away`: the Mac cannot be reached,
 * so the figure is the last known one and quiet; a reached limit keeps its red, it stands until its reset.
 */
export function limitTone(c: Colors, state: LimitBar['state'], away = false): { text: string; fill: string } {
  if (away && state !== 'reached') return { text: c['ink-3'], fill: c['ink-3'] };
  if (state === 'reached') return { text: c['danger-text'], fill: c.danger };
  if (state === 'near') return { text: c['attn-text'], fill: c.attn };
  return { text: state === 'unknown' ? c['ink-2'] : c['foreground-strong'], fill: c['ink-2'] };
}

/** The words of a bar: its figure, then the one state word when it is low ("9% left · Running low"); a reached row's figure is already the word. */
export function limitWords(bar: LimitBar): string {
  return bar.word ? `${bar.figure} · ${bar.word}` : bar.figure;
}

/** The bar alone. No bar at all when the figure is not reported. */
export function Meter({ bar, width, testID, label, chip }: { bar: LimitBar; width?: number | `${number}%`; testID?: string | undefined; label?: string | undefined; /** The short bar of `LimitChip`. */ chip?: boolean }) {
  const { c } = useTheme();
  const away = useMacAway();
  if (bar.left === undefined || bar.state === 'unknown') return null;
  const tone = limitTone(c, bar.state, away);
  const reached = bar.state === 'reached';
  return (
    <View style={[st.track, chip ? [st.chipTrack, { width: PHONE_GRID.limitChip.width }] : null, { backgroundColor: c.fill }, reached ? { borderColor: c.danger, borderWidth: HAIRLINE } : null, chip ? null : width !== undefined ? { width } : st.grow]} testID={testID}
      accessibilityRole="progressbar" accessibilityLabel={label} accessibilityValue={{ min: 0, max: 100, now: Math.round(bar.left), text: limitWords(bar) }}>
      <View style={[st.fill, chip ? st.chipTrack : null, bar.left > 0 ? st.some : null, { width: `${bar.left}%`, backgroundColor: tone.fill }]} testID={testID ? `${testID}-fill` : undefined} />
    </View>
  );
}

/**
 * Ticket 2028: the limit chip: the window that binds first, what is left of it, and a short bar. Amber only when low, red when reached. With no
 * figure it says "Limit not reported" and draws no bar. A tap opens the bars (`onPress`); the caller words what a tap does (`hint`).
 */
export function LimitChip({ name, bar, age, onPress, hint, testID = 'limit-chip', style }: {
  /** The window's short name ("Week"). */ name?: string | undefined; bar?: LimitBar | undefined; /** Set when the reading is old. */ age?: string | undefined;
  onPress?: (() => void) | undefined; hint?: string | undefined; testID?: string; style?: StyleProp<ViewStyle>;
}) {
  const { c } = useTheme();
  const away = useMacAway();
  const known = bar && bar.state !== 'unknown' && name ? bar : undefined;
  const words = known ? PHONE_CHAT.copy.limitChip(name!, known.figure, known.state === 'reached') : WORDS.limit.notReported;
  const ink = !known || (known.state === 'ok' && !away) ? c['foreground-strong'] : limitTone(c, known.state, away).text;
  // ticket 2038: the window's name stays quiet; what is left is the strong part.
  const figure = known ? words.slice(name!.length).replace(/^:?\s*/, '') : '';
  const body = (
    <>
      <View style={st.chipLine}>
        <T style={[TYPE.meta, TYPE.num, st.shrink, { color: c['ink-2'] }]} maxFontSizeMultiplier={CHROME_SCALE} testID={`${testID}-text`}>
          {known ? words.slice(0, words.length - figure.length) : words}
          {known ? <T style={[TYPE.metaStrong, TYPE.num, { color: ink }]}>{figure}</T> : null}
        </T>
        {known ? <Meter bar={known} label={name} testID={`${testID}-bar`} chip /> : null}
      </View>
      {/* An old reading is never shown as the current one: it says how old it is. */}
      {age ? <T style={[TYPE.meta, st.figure, { color: c['ink-3'] }]} maxFontSizeMultiplier={CHROME_SCALE} testID={`${testID}-age`}>{age}</T> : null}
    </>
  );
  const label = [words, age].filter(Boolean).join(', ');
  if (!onPress) return <View style={[st.chip, style]} testID={testID} accessible accessibilityLabel={label}>{body}</View>;
  return <Press label={label} {...(hint ? { hint } : {})} onPress={onPress} testID={testID} hitSlop={0} style={[st.chip, style]}>{body}</Press>;
}

/** One window, every time the same: name (with an optional mark) and figure, bar, then the one state word and the reset. */
export function LimitRow({ name, bar, reset, leading, testID, accessibilityLabel }: { name: string; bar: LimitBar; reset?: string | undefined; leading?: ReactNode; testID?: string; accessibilityLabel?: string }) {
  const { c } = useTheme();
  const tone = limitTone(c, bar.state, useMacAway());
  const under = [bar.word, reset].filter(Boolean).join(' · ');
  return (
    <View style={st.row} testID={testID} accessible accessibilityLabel={accessibilityLabel ?? [name, limitWords(bar), reset].filter(Boolean).join(', ')}>
      <View style={st.line}>
        {leading}
        <T style={[TYPE.rowTitle, st.grow, { color: c['foreground-strong'] }]} numberOfLines={1}>{name}</T>
        <T style={[TYPE.secondary, TYPE.num, st.figure, { color: tone.text }]} testID={testID ? `${testID}-figure` : undefined}>{bar.figure}</T>
      </View>
      <Meter bar={bar} testID={testID ? `${testID}-bar` : undefined} label={name} />
      {under ? <T style={[TYPE.meta, TYPE.num, st.under, { color: c['ink-3'] }]} testID={testID ? `${testID}-reset` : undefined}>{under}</T> : null}
    </View>
  );
}

/**
 * IDX-2057: how full this chat's context window is, as a small ring that fills with what is USED (the context meter alone fills with use):
 * ink below `CONTEXT_METER.nearPercent`, amber from it, red from full. Two half discs, each clipping half a ring; the app has no SVG library.
 */
export function ContextRing({ percent, testID }: { /** null = not reported: an empty ring. */ percent: number | null; testID?: string }) {
  const { c } = useTheme();
  const away = useMacAway();
  const level = contextLevel(percent).level;
  const color = away ? c['ink-3'] : level === 'full' ? c.danger : level === 'near' ? c.attn : c['ink-2'];
  const angle = percent === null ? 0 : (Math.min(100, Math.max(0, percent)) / 100) * 360;
  const half = (left: boolean, shown: number) => (
    <View style={[st.ringHalf, left ? st.ringLeft : st.ringRight]}>
      <View style={[st.ring, left ? null : st.ringShift, { borderColor: 'transparent', borderTopColor: color, borderRightColor: color, transform: [{ rotate: `${shown - RING_ARC_OFFSET}deg` }] }]} />
    </View>
  );
  return (
    <View style={st.ringBox} testID={testID} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={[st.ring, st.ringTrack, { borderColor: c.border }]} />
      {angle > 0 ? half(false, Math.min(angle, 180)) : null}
      {angle > 180 ? half(true, angle) : null}
    </View>
  );
}

/** IDX-2057: this chat's context as a bar that fills with what is used, with the figure in words. */
export function ContextBar({ percent, words, testID }: { percent: number | null; words: string; testID: string }) {
  const { c } = useTheme();
  const away = useMacAway();
  const step = contextLevel(percent);
  const tone = away ? c['ink-3'] : step.level === 'full' ? c.danger : step.level === 'near' ? c.attn : c['ink-2'];
  return (
    <View style={st.row} testID={testID} accessible accessibilityLabel={[words, step.short].filter(Boolean).join(', ')}>
      <T style={[TYPE.secondary, TYPE.num, { color: c['foreground-strong'] }]} testID={`${testID}-figure`}>{[words, step.short].filter(Boolean).join(' · ')}</T>
      {percent === null ? null : (
        <View style={[st.track, { backgroundColor: c.fill }]}>
          <View style={[st.fill, { width: `${Math.min(100, Math.max(0, percent))}%`, backgroundColor: tone }]} />
        </View>
      )}
    </View>
  );
}

/** The arc a top and a right border draw starts 45 degrees before the top; turned this far it ends where the share does. */
const RING_ARC_OFFSET = 135;
const RING = SPACE.lg + SPACE.xs / 2;
const RING_WIDTH = SPACE.xs / 2 + SPACE.xs / 8;

const st = StyleSheet.create({
  ringBox: { width: RING, height: RING },
  ring: { width: RING, height: RING, borderRadius: RING / 2, borderWidth: RING_WIDTH },
  ringTrack: { position: 'absolute' },
  ringHalf: { position: 'absolute', top: 0, width: RING / 2, height: RING, overflow: 'hidden' },
  ringLeft: { left: 0 },
  ringRight: { left: RING / 2 },
  ringShift: { marginLeft: -RING / 2 },
  track: { height: LIMIT_BAR_HEIGHT, borderRadius: RADIUS.pill, overflow: 'hidden' },
  grow: { flexGrow: 1, flexShrink: 1 },
  fill: { height: LIMIT_BAR_HEIGHT },
  chipTrack: { height: PHONE_GRID.limitChip.height },
  chip: { minHeight: HIT, minWidth: HIT, maxWidth: '100%', flexShrink: 1, justifyContent: 'center', alignItems: 'flex-end' },
  chipLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: SPACE.sm - SPACE.xs / 2, maxWidth: '100%' },
  shrink: { flexShrink: 1 },
  /** One percent left still shows its colour. */
  some: { minWidth: SPACE.xs / 2 },
  row: { gap: SPACE.sm - SPACE.xs / 2 },
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: SPACE.md },
  /** 4 pt under the bar (the row's gap is 6). */
  under: { marginTop: -SPACE.xs / 2, lineHeight: TYPE.rowTitle.lineHeight },
  figure: { flexShrink: 1, textAlign: 'right' },
});
