import { useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Animated, Keyboard, LayoutAnimation, Modal, PanResponder, Pressable, ScrollView, StyleSheet, useWindowDimensions, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { PHONE_CHAT_V2 } from '@idx/protocol/config';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { CHROME_SCALE, EASE, HAIRLINE, HIT, MOTION, RADIUS, SPACE, TYPE, reduceMotionNow, shadowFor, useReduceMotion, useTheme } from '../theme';
import { TopLight } from './Surfaces';
import { GlassButton } from './Layout';
import { Chevron, T } from './base';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { ProbeLayer, layerIn, useProbe } from '../probe';
import { PHONE_GRID } from '@idx/tokens';

/**
 * IDX-1164 (wave 3, lane K5): the native Sheet on the shared contract (`KIT.Sheet`).
 * IDX-1185 PH-28: a form sheet that hugs its content (`fitToContents`) so the actions sit at the bottom, above the home indicator.
 * `SHEET_SIZES.max` stays the tall cap as a share of the screen (long content scrolls inside it).
 */
export const SHEET_VARIANTS = ['action', 'confirm', 'review', 'tall'] as const;
export type SheetVariant = (typeof SHEET_VARIANTS)[number];
/**
 * IDX-1828 N1: the height of the on-screen keyboard while it is up (0 when down). The sheet is bottom-aligned, so it lifts by this much and
 * the field and the buttons stay above the keys. One place: every sheet (rename, deny note, Inbox) gets it.
 */
export function useKeyboardHeight(): number {
  const [kb, setKb] = useState(0);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardWillShow', (e) => setKb(e.endCoordinates?.height ?? 0));
    const frame = Keyboard.addListener('keyboardWillChangeFrame', (e) => setKb(e.endCoordinates?.height ?? 0));
    const hide = Keyboard.addListener('keyboardWillHide', () => setKb(0));
    const shown = Keyboard.addListener('keyboardDidShow', (e) => setKb(e.endCoordinates?.height ?? 0));
    const hidden = Keyboard.addListener('keyboardDidHide', () => setKb(0));
    return () => { show.remove(); frame.remove(); hide.remove(); shown.remove(); hidden.remove(); };
  }, []);
  return kb;
}

/**
 * Moved from JS on purpose: a sheet whose field takes the keyboard at once is laid out again in the middle of its entrance, and a native animation then lost its last
 * frame: the sheet stayed below the screen's edge, behind the keyboard (Rename, seen on iOS 26.5).
 */
const DRIVER = false;

/** Pulled down this far past the top of what is on a sheet, it closes on release: a drag anywhere on it works like one on its grabber. */
export const pulledAway = (e: NativeSyntheticEvent<NativeScrollEvent>): boolean => e.nativeEvent.contentOffset.y < -PULL_PT;
const PULL_PT = SPACE.xxl;

/** The room the sheet's top (Back or Close, and the title) takes under the grabber. */
export const SHEET_HEAD_H = HIT + SPACE.sm;

export const SHEET_SIZES = { max: Math.round(PHONE_V2.sheet.tall * 100) } as const;

/** Where a sheet opens: `medium` (about half the screen, a menu or a picker) or `large` (a confirm that must show the whole command). */
export type SheetDetent = 'medium' | 'large';

/**
 * A bottom sheet with two detents, the way iOS sheets work: it hugs short content; content taller than the medium detent opens there and a
 * drag up on the grabber (or a VoiceOver "increment") grows it to large, a drag down shrinks it back, and a drag down from medium closes it.
 * It rises from the bottom (a fade with Reduce Motion on); the scrim fades and stays put. Confirms open at `large` (a serious request needs
 * the room); pickers at `medium`.
 * Every sheet has the same top: the title on the left, at most one action, Close at the right. An inner page has Back at the left and no Close.
 */
export function Sheet({ visible, onClose, children, footer, testID, tall: _tall, hug: _hug, variant: _variant = 'confirm', detent = 'large', title, onBack, action, closeTestID, backTestID, leave, floating, titleInk, header, fill }: { /** Fixed above the scrolling body (a row of filters). */ header?: ReactNode; /** The body takes the whole detent, so a list that narrows while he types does not move the sheet. */ fill?: boolean; visible: boolean; onClose: () => void; children: ReactNode; /** Buttons pinned above the home indicator, outside the scrolling body. */ footer?: ReactNode; testID: string; /** Kept so callers still compile. The sheet hugs its content. */ tall?: boolean; hug?: boolean; variant?: SheetVariant; /** The detent it opens at. */ detent?: SheetDetent; /** Shown at the top, and what VoiceOver calls the sheet. */ title: string; /** An inner page: Back stands where Close was. */ onBack?: (() => void) | undefined; /** One action at the top right (Copy). */ action?: ReactNode; /** Defaults to `${testID}-close` and `${testID}-back`. */ closeTestID?: string; backTestID?: string; /** Closes it the way a drag does (it slides out, then `onClose`), for a button on it. */ leave?: RefObject<(() => void) | null>; /** Ticket 2000: stands clear of the sides and the bottom edge, round on all corners. */ floating?: boolean; /** The title's colour when it names a risk. */ titleInk?: string }) {
  const { c, name } = useTheme();
  const reduce = useReduceMotion();
  // Read without throwing: a sheet opened from a part rendered on its own (a test, a picture) still lays out.
  const insets = useContext(SafeAreaInsetsContext) ?? { top: 0, bottom: 0, left: 0, right: 0 };
  const { height } = useWindowDimensions();
  const [size, setSize] = useState<SheetDetent>(detent);
  useEffect(() => { if (visible) setSize(detent); }, [visible, detent]);
  const large = Math.round(height * PHONE_V2.sheet.tall);
  const medium = Math.round(height * PHONE_V2.sheet.mid);
  const kb = useKeyboardHeight();
  // The keyboard takes room from the sheet's height too, so a tall sheet shrinks (its body scrolls) instead of running off the top.
  const room = Math.max(0, height - kb - insets.top);
  const cap = Math.min(size === 'large' ? large : medium, room);
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const grow = (to: SheetDetent) => {
    if (sizeRef.current === to) return;
    if (!reduceMotionNow()) LayoutAnimation.configureNext(LayoutAnimation.create(MOTION.base, LayoutAnimation.Types.easeOut, LayoutAnimation.Properties.scaleY));
    setSize(to);
  };
  const growRef = useRef(grow);
  growRef.current = grow;
  const drag = useRef(new Animated.Value(0)).current;
  const enter = useRef(new Animated.Value(0)).current;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const detentRef = useRef(detent);
  detentRef.current = detent;
  // It leaves the way it came: down and out, then it is gone. Put away by its owner it goes at once (another sheet may open in the same moment).
  const leaving = useRef(false);
  const out = useRef(() => {
    if (leaving.current) return;
    leaving.current = true;
    Animated.timing(enter, { toValue: 0, duration: MOTION.base, easing: EASE.leave, useNativeDriver: DRIVER }).start(() => closeRef.current());
  }).current;
  useEffect(() => { if (!leave) return undefined; leave.current = out; return () => { leave.current = null; }; }, [leave, out]);

  useEffect(() => {
    if (!visible) return;
    leaving.current = false;
    drag.setValue(0);
    enter.setValue(0);
    // IDX-942: Reduce Motion is read when the sheet opens, not a trigger: its late answer used to restart the sheet's entrance.
    Animated.timing(enter, { toValue: 1, duration: reduceMotionNow() ? MOTION.quick : MOTION.slow, easing: EASE.arrive, useNativeDriver: DRIVER }).start();
  }, [visible, drag, enter]);

  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > SPACE.sm && Math.abs(g.dy) > Math.abs(g.dx),
    onPanResponderMove: (_, g) => { if (g.dy > 0) drag.setValue(g.dy); },
    onPanResponderRelease: (_, g) => {
      // Up past the grab distance: the large detent. Down from large: back to medium. Down from medium (or a sheet that opened large): close.
      if (g.dy < -SPACE.xl) { growRef.current('large'); return; }
      if (g.dy > PHONE_V2.sheet.dismissDy) {
        if (sizeRef.current === 'large' && detentRef.current === 'medium') { drag.setValue(0); growRef.current('medium'); return; }
        out();
        return;
      }
      if (reduceMotionNow()) drag.setValue(0);
      else Animated.spring(drag, { toValue: 0, useNativeDriver: DRIVER, bounciness: 0 }).start();
    },
  })).current;

  // With the keyboard up the home indicator is under it: the keys already cover that edge.
  // A floating sheet already stands `SPACE.sm` off the bottom edge.
  const lift = floating ? SPACE.sm : 0;
  const pad = kb > 0 ? SPACE.lg : Math.max(insets.bottom - lift, floating ? SPACE.md : SPACE.lg);
  const probe = useProbe('chrome', testID, title, { modal: true });
  const layer = layerIn(useContext(ProbeLayer), testID);
  // A filled body is a list: pictures measure a row in it only when the list shows all of it.
  const listId = `${testID}-list`;
  const list = useProbe('viewport', listId, title);
  const [footH, setFootH] = useState(0);
  const [headH, setHeadH] = useState(SHEET_HEAD_H);
  const grab = SPACE.md * 2 + SPACE.xs;
  const [fixedH, setFixedH] = useState(0);
  const above = grab + headH + (header ? fixedH : 0);
  const bodyH = Math.max(0, cap - above - (footer ? footH : 0));
  const translateY = Animated.add(drag, enter.interpolate({ inputRange: [0, 1], outputRange: [reduce ? 0 : cap + lift, 0] }));
  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={out}>
      <View style={[st.fill, { paddingBottom: kb }]} testID={`${testID}-lift`}>
        <Animated.View style={[StyleSheet.absoluteFill, { opacity: enter }]}>
          <Pressable accessibilityRole="button" accessibilityLabel={PHONE_CHAT_V2.copy.close} style={[st.scrim, { backgroundColor: c.scrim }]} onPress={out} testID={`${testID}-scrim`} />
        </Animated.View>
        <Animated.View
          ref={probe}
          style={[st.sheet, floating ? st.floating : null, shadowFor(name, 'lift'), { shadowOffset: { width: 0, height: -SPACE.sm }, backgroundColor: c.lift, borderColor: c.rim, maxHeight: cap, opacity: reduce ? enter : 1, transform: [{ translateY }] }]}
          testID={testID}
          accessibilityViewIsModal
          onAccessibilityEscape={onClose}
          accessibilityLabel={title}
        >
          <TopLight radius={RADIUS.sheet} />
          <View style={st.grabHit} testID={`${testID}-grab`} {...pan.panHandlers}
            accessible accessibilityRole="adjustable" accessibilityLabel={PHONE_CHAT_V2.copy.close}
            accessibilityValue={{ text: size }}
            accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }, { name: 'escape' }]}
            onAccessibilityAction={(e) => {
              const a = e.nativeEvent.actionName;
              if (a === 'increment') grow('large');
              else if (a === 'decrement') { if (size === 'large' && detent === 'medium') grow('medium'); else onClose(); }
              else if (a === 'escape') onClose();
            }}>
            <View style={[st.grab, { backgroundColor: c['subtle-foreground'] }]} />
          </View>
          <View style={st.head} onLayout={(e) => setHeadH(e.nativeEvent.layout.height + SPACE.sm)} testID={`${testID}-head`}>
            {onBack ? (
              <GlassButton label={PHONE_REMOTE.app.back} onPress={onBack} testID={backTestID ?? `${testID}-back`}><Chevron color={c['foreground-strong']} dir="left" size={SPACE.lg + SPACE.xs} /></GlassButton>
            ) : null}
            <T style={[TYPE.title3, st.title, onBack ? null : st.titleEdge, { color: titleInk ?? c['foreground-strong'] }]} accessibilityRole="header" numberOfLines={2} maxFontSizeMultiplier={CHROME_SCALE} testID={`${testID}-title`}>{title}</T>
            {action}
            {onBack ? null : <GlassButton name="close" label={PHONE_CHAT_V2.copy.close} onPress={out} testID={closeTestID ?? `${testID}-close`} />}
          </View>
          {/* As tall as what is on it, laid out and not measured: a height read back from an earlier content left a request's command below the fold (ticket 2051). */}
          {header ? <View onLayout={(e) => setFixedH(e.nativeEvent.layout.height)} style={{ paddingBottom: SPACE.sm }} testID={`${testID}-fixed`}><ProbeLayer.Provider value={layer}>{header}</ProbeLayer.Provider></View> : null}
          <ScrollView ref={fill ? list : undefined} style={{ ...(fill ? { height: bodyH } : { maxHeight: bodyH }), flexGrow: 0 }} contentContainerStyle={{ gap: SPACE.md, paddingBottom: footer ? SPACE.sm : pad }} keyboardShouldPersistTaps="handled" alwaysBounceVertical onScrollEndDrag={(e) => { if (pulledAway(e)) out(); }} testID={`${testID}-scroll`}>
            <View style={{ gap: SPACE.md }}><ProbeLayer.Provider value={fill ? layerIn(layer, listId) : layer}>{children}</ProbeLayer.Provider></View>
          </ScrollView>
          {footer ? <View onLayout={(e) => setFootH(e.nativeEvent.layout.height)} style={{ gap: SPACE.md, paddingTop: SPACE.sm, paddingBottom: pad }} testID={`${testID}-footer`}><ProbeLayer.Provider value={layer}>{footer}</ProbeLayer.Provider></View> : null}
        </Animated.View>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  fill: { flex: 1, justifyContent: 'flex-end' },
  scrim: { ...StyleSheet.absoluteFill },
  sheet: { borderTopLeftRadius: RADIUS.sheet, borderTopRightRadius: RADIUS.sheet, borderWidth: HAIRLINE, paddingHorizontal: PHONE_GRID.edge },
  floating: { marginHorizontal: SPACE.sm, marginBottom: SPACE.sm, borderBottomLeftRadius: RADIUS.sheet, borderBottomRightRadius: RADIUS.sheet },
  grabHit: { alignItems: 'center', paddingVertical: SPACE.md },
  head: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: HIT, marginBottom: SPACE.sm },
  title: { flex: 1 },
  /** The title starts on the screen's text edge, as everything written does. */
  titleEdge: { paddingLeft: PHONE_GRID.text - PHONE_GRID.edge },
  grab: { width: SPACE.xl + SPACE.md, height: SPACE.xs + HAIRLINE, borderRadius: SPACE.xs / 2, opacity: 0.5 },
});
