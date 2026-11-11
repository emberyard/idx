import type { ComponentProps } from 'react';
import { StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native';
import { CODE_SCALE, HAIRLINE, MAX_SCALE, SPACE, TYPE } from '../theme';

/**
 * IDX-1164 (wave 3, lane K5): the native kit's smallest parts, moved out of `ui.tsx` unchanged: the text component, the chevron and the drawn icons.
 * `ui.tsx` re-exports them for one release.
 */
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
