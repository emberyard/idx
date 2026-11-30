import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import type { LimitBar } from '@idx/protocol/limit-view';
import { HAIRLINE, RADIUS, SPACE, TYPE, useTheme, type Theme } from '../theme';
import { T } from './base';

/**
 * IDX-1534: THE plan-limit bar of the iPhone app, the same rule as the desktop (`limitBar` in @idx/protocol/limit-view, `LIMIT_VIEW.bar`).
 * A fuel gauge: the fill is what is LEFT, so it agrees with "N% left". OK = ink, Low = amber with the one word, Reached = an empty track with a
 * red outline and a red start mark (never an empty bar that reads as "no data"), Not reported = no bar, only the words. The even-pace tick is not
 * drawn on a phone. Every limit bar and limit colour of this app comes from this file; `test/limitSites.test.ts` fails a file that draws its own.
 */
export const LIMIT_BAR_HEIGHT = SPACE.xs + SPACE.xs / 2;

type Colors = Theme['c'];
/** The colour of a limit's figure and state word, and of its fill (the only place a limit picks a colour in this app). */
export function limitTone(c: Colors, state: LimitBar['state']): { text: string; fill: string } {
  if (state === 'reached') return { text: c['danger-text'], fill: c.danger };
  if (state === 'near') return { text: c['attn-text'], fill: c.attn };
  return { text: state === 'unknown' ? c['ink-2'] : c['foreground-strong'], fill: c['ink-2'] };
}

/** The words of a bar: its figure, then the one state word when it is low ("9% left · Running low"); a reached row's figure is already the word. */
export function limitWords(bar: LimitBar): string {
  return bar.word ? `${bar.figure} · ${bar.word}` : bar.figure;
}

/** The bar alone. No bar at all when the figure is not reported. */
export function Meter({ bar, width, testID, label }: { bar: LimitBar; width?: number | `${number}%`; testID?: string | undefined; label?: string | undefined }) {
  const { c } = useTheme();
  if (bar.left === undefined || bar.state === 'unknown') return null;
  const tone = limitTone(c, bar.state);
  const reached = bar.state === 'reached';
  return (
    <View style={[st.track, { backgroundColor: c.fill }, reached ? { borderColor: c.danger, borderWidth: HAIRLINE } : null, width !== undefined ? { width } : st.grow]} testID={testID}
      accessibilityRole="progressbar" accessibilityLabel={label} accessibilityValue={{ min: 0, max: 100, now: Math.round(bar.left), text: limitWords(bar) }}>
      {reached ? <View style={[st.start, { backgroundColor: c.danger }]} testID={testID ? `${testID}-start` : undefined} /> : <View style={[st.fill, { width: `${bar.left}%`, backgroundColor: tone.fill }]} testID={testID ? `${testID}-fill` : undefined} />}
    </View>
  );
}

/** One window, every time the same: name (with an optional mark), figure and word, bar, reset. */
export function LimitRow({ name, bar, reset, leading, testID, accessibilityLabel }: { name: string; bar: LimitBar; reset?: string | undefined; leading?: ReactNode; testID?: string; accessibilityLabel?: string }) {
  const { c } = useTheme();
  const tone = limitTone(c, bar.state);
  return (
    <View style={st.row} testID={testID} accessible accessibilityLabel={accessibilityLabel ?? [name, limitWords(bar), reset].filter(Boolean).join(', ')}>
      <View style={st.line}>
        {leading}
        <T style={[TYPE.rowTitle, st.grow, { color: c['foreground-strong'] }]} numberOfLines={1}>{name}</T>
        <T style={[TYPE.secondary, TYPE.num, st.figure, { color: tone.text }]} testID={testID ? `${testID}-figure` : undefined}>{limitWords(bar)}</T>
      </View>
      <Meter bar={bar} testID={testID ? `${testID}-bar` : undefined} label={name} />
      {reset ? <T style={[TYPE.meta, TYPE.num, { color: c['ink-3'] }]} testID={testID ? `${testID}-reset` : undefined}>{reset}</T> : null}
    </View>
  );
}

const st = StyleSheet.create({
  track: { height: LIMIT_BAR_HEIGHT, borderRadius: RADIUS.pill, overflow: 'hidden' },
  grow: { flexGrow: 1, flexShrink: 1 },
  fill: { height: LIMIT_BAR_HEIGHT },
  start: { width: SPACE.xs, height: '100%' },
  row: { gap: SPACE.xs },
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: SPACE.md },
  figure: { flexShrink: 1, textAlign: 'right' },
});
