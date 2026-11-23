import { useRef, type ComponentProps } from 'react';
import { StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native';
import { SymbolView } from 'expo-symbols';
import { CODE_SCALE, MAX_SCALE, SPACE, TYPE } from '../theme';
import { cutText, reportCut, reportsCutText } from '../truncation';
import { pathLike } from '../layoutRules';
import { CHEVRON_SYMBOL, SF_SYMBOL, type IconName } from './symbols';

export type { IconName };

/**
 * IDX-1164 (wave 3, lane K5): the native kit's smallest parts, moved out of `ui.tsx` unchanged: the text component, the chevron and the drawn icons.
 * `ui.tsx` re-exports them for one release.
 */
/** Text with Dynamic Type capped at `MAX_SCALE`; code (the monospaced face) at `CODE_SCALE`. A caller's own cap wins. */
export function T({ style, children, cutOk, ...rest }: ComponentProps<typeof Text> & { style?: StyleProp<TextStyle>; /** A cut that is designed (a list card's command that offers Review, a long title cut in the middle): the picture guard skips it. */ cutOk?: boolean }) {
  const mono = StyleSheet.flatten(style)?.fontFamily === TYPE.code.fontFamily;
  if (reportsCutText() && typeof children === 'string') return <MeasuredText style={style} mono={mono} designed={!!cutOk} {...rest}>{children}</MeasuredText>;
  return <Text maxFontSizeMultiplier={mono ? CODE_SCALE : MAX_SCALE} style={style} {...rest}>{children}</Text>;
}

/**
 * The shots build only: the Text measures its own lines against its box and reports any it cut, so a picture with a cut label fails.
 * IDX-1354: a designed cut (`cutOk`) is still checked for the two cuts no design wants: a path, file or branch cut at its end (it must be cut in the
 * middle) and a label squeezed under 64 pt.
 */
const SQUEEZED_PT = 64;
function MeasuredText({ style, mono, designed, children, onTextLayout, onLayout, ...rest }: ComponentProps<typeof Text> & { children: string; mono: boolean; designed: boolean }) {
  const lines = useRef<{ text: string; height: number }[]>([]);
  const box = useRef<{ h: number; w: number } | undefined>(undefined);
  // The last layout decides: a Text cut on a first pass (before its row knew its width) and whole after it is not a cut.
  const was = useRef(new Set<string>());
  const check = () => {
    const cut = cutText({ source: children, numberOfLines: rest.numberOfLines, lines: lines.current, boxHeight: box.current?.h });
    const now = new Set<string>();
    if (cut && !designed) now.add(children);
    if (cut && pathLike(children) && rest.ellipsizeMode !== 'middle') now.add(`path cut at its end: ${children}`);
    if (cut && box.current && box.current.w < SQUEEZED_PT) now.add(`squeezed to ${Math.round(box.current.w)} pt: ${children}`);
    for (const k of now) if (!was.current.has(k)) reportCut(k, true);
    for (const k of was.current) if (!now.has(k)) reportCut(k, false);
    was.current = now;
  };
  return (
    <Text maxFontSizeMultiplier={mono ? CODE_SCALE : MAX_SCALE} style={style} {...rest}
      onTextLayout={(e) => { lines.current = e.nativeEvent.lines.map((l) => ({ text: l.text, height: l.height })); onTextLayout?.(e); check(); }}
      onLayout={(e) => { box.current = { h: e.nativeEvent.layout.height, w: e.nativeEvent.layout.width }; onLayout?.(e); check(); }}>{children}</Text>
  );
}

/** A system chevron. `up` is the send mark; `down` opens a chip or a folded step. */
export function Chevron({ color, dir = 'left', size = SPACE.md }: { color: string; dir?: 'left' | 'right' | 'up' | 'down'; size?: number }) {
  return (
    <View style={{ width: size, height: size, justifyContent: 'center', alignItems: 'center' }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <SymbolView name={CHEVRON_SYMBOL[dir]} tintColor={color} size={size} weight="regular" style={{ width: size, height: size }} />
    </View>
  );
}

/**
 * SF Symbols (expo-symbols), one name per icon, regular weight, the caller's ink.
 */
export function Icon({ name, color, size = SPACE.xl }: { name: IconName; color: string; size?: number }) {
  return (
    <View style={{ width: size, height: size }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID={`icon-${name}`}>
      <SymbolView name={SF_SYMBOL[name]} tintColor={color} size={size} weight="regular" style={{ width: size, height: size }} />
    </View>
  );
}

/** A settings or menu row's leading mark: the symbol on a small quiet tile (one ink, no rainbow of colours). */
export function IconTile({ name, color, fill }: { name: IconName; color: string; fill: string }) {
  const box = SPACE.xl + SPACE.xs;
  return (
    <View style={{ width: box, height: box, borderRadius: SPACE.sm, backgroundColor: fill, alignItems: 'center', justifyContent: 'center' }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <SymbolView name={SF_SYMBOL[name]} tintColor={color} size={SPACE.lg + SPACE.xs / 2} weight="regular" style={{ width: SPACE.lg + SPACE.xs / 2, height: SPACE.lg + SPACE.xs / 2 }} />
    </View>
  );
}
