import { useEffect, useRef, useState, type ReactNode } from 'react';
import { withPlainFailure } from '@idx/protocol/config-plain-failure';
import { WAY_COPY, clockDay, relTime } from '@idx/phone-core';
import { setLimitClock } from '@idx/protocol/limit-view';
import { Animated, Easing, Keyboard, Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';
import { PHONE_REMOTE, STOP_ERROR, WORDS, describeStopError } from '@idx/protocol/config';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { PHONE_INBOX } from '@idx/protocol/config-phone-inbox';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import type { Session } from '@idx/protocol/schemas';
import { CARD_RAIL, PHONE_GRID } from '@idx/tokens';
import { Button, Icon, Loader, Rail, T } from './kit';
import { useApp } from './store';
import { RADIUS, SEMIBOLD, SPACE, TYPE, useTheme } from './theme';

const A = PHONE_REMOTE.app;

/**
 * IDX-743, round 2: what the screens share (the controls are in `./kit`, the headers are the system stack's): the screen's safe area, the keyboard,
 * the connection line and a few words.
 */
export function Screen({ children, testID, edges = ['top', 'left', 'right', 'bottom'] }: { children: ReactNode; testID: string; edges?: Edge[] }) {
  const { c } = useTheme();
  return (
    <SafeAreaView style={[s.fill, { backgroundColor: c.background }]} edges={edges} testID={testID}>
      {children}
    </SafeAreaView>
  );
}

/**
 * Ticket 2015: the keyboard as its own events last said (height 0 while down or going down), heard from the start: a card or a page that arrives with the keyboard already up gets no
 * event of its own. Never `Keyboard.metrics()` or `isVisible()`: they still say "up" while it is closing, and a page opened then stayed raised.
 */
const kb = { up: false, height: 0 };
const SHOW = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
const HIDE = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
Keyboard.addListener(SHOW, (e) => { kb.up = true; kb.height = e?.endCoordinates?.height ?? 0; });
Keyboard.addListener(HIDE, () => { kb.up = false; kb.height = 0; });

/** True while the iOS keyboard is up (the composer then drops the home-indicator padding: the keyboard covers it). */
export function useKeyboardUp(): boolean {
  const [up, setUp] = useState(kb.up);
  useEffect(() => {
    const show = Keyboard.addListener(SHOW, () => setUp(true));
    const hide = Keyboard.addListener(HIDE, () => setUp(false));
    setUp(kb.up); // an event may have passed between the first draw and listening
    return () => { show.remove(); hide.remove(); };
  }, []);
  return up;
}

/** The same, read when needed: it draws nothing again. */
export function useKeyboardRef(): { readonly current: boolean } {
  const up = useRef(kb.up);
  useEffect(() => {
    const show = Keyboard.addListener(SHOW, () => { up.current = true; });
    const hide = Keyboard.addListener(HIDE, () => { up.current = false; });
    up.current = kb.up;
    return () => { show.remove(); hide.remove(); };
  }, []);
  return up;
}

/**
 * Room for the keyboard under a full-height page (Android resizes the window itself); `rest` is what stays under it with no keyboard. Ticket 2015: it moves with the keyboard, with the
 * system's own duration and its curve. The system avoider's layout animation does not run on this renderer: the message box jumped ahead.
 */
export function KeyboardRoom({ rest, children }: { rest: number; children: ReactNode }) {
  // A page opened while the keyboard is already up gets no event: it starts above it.
  const [first] = useState(() => (Platform.OS === 'ios' ? kb.height : 0));
  const room = useRef(new Animated.Value(first || rest)).current;
  const still = useRef(rest);
  still.current = rest;
  const up = useRef(first > 0);
  useEffect(() => { if (!up.current) room.setValue(rest); }, [room, rest]);
  useEffect(() => {
    const move = (to: number, duration: number | undefined, delay = 0) => {
      if (duration) Animated.timing(room, { toValue: to, duration, delay, easing: KEYBOARD_CURVE, useNativeDriver: false }).start();
      else room.setValue(to);
    };
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', (e) => { up.current = true; move(Platform.OS === 'ios' ? e.endCoordinates.height : 0, e.duration, KEYBOARD_LAG_MS); });
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', (e) => { up.current = false; move(still.current, e?.duration); });
    // An event may have passed between the first draw and listening (a chat opened by the tap that closed the keyboard).
    if (up.current !== kb.up) { up.current = kb.up; room.setValue(kb.up ? (Platform.OS === 'ios' ? kb.height : 0) : still.current); }
    return () => { show.remove(); hide.remove(); };
  }, [room]);
  return <Animated.View style={[s.fill, { paddingBottom: room }]}>{children}</Animated.View>;
}
const KEYBOARD_CURVE = Easing.bezier(0.38, 0.7, 0.125, 1);
/** Coming up, the keys start about a frame after the event: without this the box ran 35 to 55 pt ahead of them (filmed, iOS 26.5). Going down they do not wait. */
const KEYBOARD_LAG_MS = 16;

/** The keyboard's height while it is up, else 0. For a sheet, whose foot is the screen's foot (the system avoider mismeasures there). */
export function useKeyboardHeight(): number {
  const [height, setHeight] = useState(kb.height);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', (e) => setHeight(e.endCoordinates.height));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setHeight(0));
    setHeight(kb.height);
    return () => { show.remove(); hide.remove(); };
  }, []);
  return height;
}

/** True once `active` has lasted `ms`: a state that passes quickly is never announced. */
export function useLate(active: boolean, ms: number): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!active) { setLate(false); return undefined; }
    const t = setTimeout(() => setLate(true), ms);
    return () => clearTimeout(t);
  }, [active, ms]);
  return active && late;
}

/** Why a run failed, in the Mac's plain words ("The model service is overloaded."), never the raw error; null when nothing is known. */
export const failReason = (raw: string | null | undefined): string | null => (raw?.trim() ? withPlainFailure(raw, describeStopError(raw), STOP_ERROR.fallback).reason : null);

export function statusWord(st: Session['status']): string | null {
  return st === 'working' ? A.working : st === 'needs_you' ? A.waiting : st === 'error' ? PHONE_WORDS.state.failed : null;
}

export const ago = relTime;
export const clock = clockDay;

/** From this text size up the offline line stacks. */
const STACK_SCALE = 1.3;

/** The iPhone's own clock, for "saved" and for a limit's reset alike. */
const timeOfDay = (at: number): string => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
setLimitClock(timeOfDay);

/** When what is on screen was saved: the time alone today, with its day before that. */
const savedClock = (at: number): string => (new Date(at).toDateString() === new Date().toDateString() ? timeOfDay(at) : clockDay(at));

/** One quiet capsule under a screen's bar while the socket is not up (never a modal; the screen keeps what it showed). */
export function ConnectionLine({ onRetry }: { /** Ticket 2000: in a chat, an unreachable Mac can be tried again on the spot. */ onRetry?: (() => void) | undefined } = {}) {
  const { c } = useTheme();
  const conn = useApp((x) => x.conn);
  const since = useApp((x) => x.offlineSince);
  const paired = useApp((x) => (x.hosts?.length ?? 0) > 0);
  // Nothing to connect to before pairing (the pairing screen says what to do).
  const way = useApp((x) => x.way);
  // Ticket 2041: the line names the Mac and when what is on screen was saved.
  const mac = useApp((x) => x.hosts?.[0]?.label?.replace(/:\d+$/, ''));
  const saved = useApp((x) => x.homeAt);
  // At large text Try again goes under the words: beside them it leaves them a column that breaks inside words.
  const stacked = useWindowDimensions().fontScale > STACK_SCALE;
  const why = useApp((x) => x.connWhy ?? null);
  // Ticket 1899: "Away from home" is said only on the Inbox and Settings; a reconnect speaks only once it has taken a while.
  const route = useApp((x) => x.route.name);
  const slow = useLate(conn === 'connecting', PHONE_INBOX.reconnectingAfterMs);
  // IDX-1113: at home nothing is shown; away from home the line says so, and when the Mac cannot be reached it says that.
  if (!paired || (conn === 'online' && (way === null || way === 'home' || (route !== 'inbox' && route !== 'settings'))) || (conn === 'connecting' && !slow)) return null;
  const text = conn === 'online' ? WAY_COPY.line('online', way) : conn === 'unpaired' ? A.unpaired : conn === 'connecting' ? A.connecting
    : saved || since ? WORDS.phone.away(mac || PHONE_NATIVE.mac.fallbackName, saved ? savedClock(saved) : undefined) : A.offline;
  const bad = conn === 'unpaired';
  return (
    <View style={[s.conn, stacked ? s.connStacked : null, { backgroundColor: c.fill }]} testID={`conn-${conn}`} {...(conn === 'offline' || conn === 'unpaired' ? { accessibilityRole: 'alert' as const } : null)}>
      {/* A wait is ink: nothing here needs the person, unless the pairing is gone. */}
      <Rail role={bad ? CARD_RAIL.failed : CARD_RAIL.waits} testID="conn-rail" />
      <View style={[s.connWords, stacked ? s.stretch : s.grow]}>
        {conn === 'connecting' ? <Loader size="tiny" /> : conn === 'offline' ? <Icon name="offline" color={c['ink-2']} size={SPACE.lg + SPACE.xs / 2} /> : null}
        <View style={s.grow}>
          <T style={[TYPE.meta, { color: conn === 'offline' ? c['foreground-strong'] : c['ink-2'] }]}>{text}</T>
          {why && conn !== 'online' && conn !== 'unpaired' ? <T style={[TYPE.meta, { color: c['ink-3'] }]} testID="conn-why">{why}</T> : null}
        </View>
      </View>
      {onRetry && conn === 'offline' ? <Button label={PHONE_NATIVE.mac.retry} onPress={onRetry} testID="conn-retry" labelStyle={[TYPE.secondary, SEMIBOLD]} style={s.retry} /> : null}
    </View>
  );
}

export const s = StyleSheet.create({
  fill: { flex: 1 },
  grow: { flex: 1 },
  shrink: { flexShrink: 1 },
  retry: { flexShrink: 0, paddingHorizontal: SPACE.lg },
  center: { textAlign: 'center' },
  connStacked: { flexDirection: 'column', flexWrap: 'nowrap', alignItems: 'flex-start' },
  stretch: { alignSelf: 'stretch' },
  connWords: { minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  dot: { width: SPACE.sm, height: SPACE.sm, borderRadius: SPACE.xs },
  /** One quiet strip at the page edge: the rail, the words on the text edge, and Try again. */
  conn: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: SPACE.sm, marginTop: SPACE.xs, marginHorizontal: PHONE_GRID.edge, minHeight: PHONE_GRID.target, paddingVertical: SPACE.xs, paddingLeft: PHONE_GRID.text - PHONE_GRID.edge, paddingRight: SPACE.xs, borderRadius: RADIUS.control, overflow: 'hidden' },
});
