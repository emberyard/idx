import { useState, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import { HAIRLINE, HIT, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { Chevron, Icon, T } from './base';
import { Press } from './Press';
import { Inset, Lift, Loader, Rail, type RailColor } from './Surfaces';
import { PHONE_GRID } from '@idx/tokens';

/**
 * Phone v2 thread parts (spec MOBILE-V2-SPEC 3.2 to 3.4): your message as a bubble, the agent's work as one quiet line that opens, a code well that
 * wraps, and the card a request sits in. Agent prose has no part here: it is plain text on the page.
 */
export function Bubble({ children, testID = 'msg-user' }: { children: ReactNode; testID?: string }) {
  const { c } = useTheme();
  return <View style={[st.bubble, { backgroundColor: c.bubble }]} testID={testID}>{children}</View>;
}

/**
 * Ticket 2028: a piece of the thread that carries the rail (the work line, what was checked, a held message). The thread starts its words at
 * `PHONE_GRID.text`; this stands the rail at `PHONE_GRID.edge` beside them, without moving the words.
 */
export function RailBlock({ children, role, testID, inset = SPACE.xs }: { children: ReactNode; role?: RailColor; testID?: string; /** Room the rail leaves above and below. */ inset?: number }) {
  return (
    <View style={st.railBlock} testID={testID}>
      <Rail {...(role ? { role } : {})} inset={inset} />
      {children}
    </View>
  );
}

/**
 * One quiet line for a piece of work: a lead (spinner while it runs), the words, a chevron. Tapping opens `children` (the steps) under a guide line.
 * `running` makes the words full ink and shows the spinner; otherwise the line is secondary ink.
 */
export function WorkLine({ label, meta, running, children, testID, defaultOpen, onPress }: {
  label: string; meta?: string | null | undefined; running?: boolean; children?: ReactNode; testID: string; defaultOpen?: boolean;
  /** A line that navigates (Edited 2 files ›) instead of opening in place. */ onPress?: () => void;
}) {
  const { c } = useTheme();
  const [open, setOpen] = useState(!!defaultOpen);
  const opens = !onPress && !!children;
  // One line of text; at the large text sizes it wraps instead of losing its middle.
  const lines = useWindowDimensions().fontScale >= PHONE_CHAT.wrapFromScale ? 3 : 1;
  return (
    <View testID={testID}>
      <Press label={meta ? `${label}, ${meta}` : label} state={opens ? { expanded: open } : {}} onPress={onPress ?? (() => setOpen((o) => !o))} testID={`${testID}-toggle`} hitSlop={0}
        disabled={!onPress && !children} style={st.work}>
        {running ? <Loader size="tiny" testID={`${testID}-spinner`} /> : null}
        <T style={[TYPE.secondary, st.shrink, { color: running ? c.foreground : c['ink-3'] }]} numberOfLines={lines} ellipsizeMode={lines === 1 ? 'middle' : 'tail'} cutOk>
          {label}{meta ? <T style={[TYPE.meta, TYPE.num, { color: c['ink-3'] }]}>{`  ${meta}`}</T> : null}
        </T>
        {onPress ? <Chevron color={c['ink-3']} dir="right" size={SPACE.md} /> : opens ? <Chevron color={c['ink-3']} dir={open ? 'down' : 'right'} size={SPACE.md} /> : null}
      </Press>
      {opens && open ? <View style={[st.steps, { borderLeftColor: c.hairline }]} testID={`${testID}-steps`}>{children}</View> : null}
    </View>
  );
}

/** Code or a command: the well surface, monospaced, wrapping; a copy icon in the top-right corner when `onCopy` is given. */
export function CodeWell({ text, spoken, onCopy, copyLabel, lines, testID = 'code-well', footer }: { text: string; /** Set when `text` is only how it is drawn: what is read out, and then the text cannot be selected (Copy gives the real one). */ spoken?: string | undefined; onCopy?: () => void; copyLabel?: string; lines?: number | undefined; testID?: string; footer?: ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={[st.well, { backgroundColor: c.well }]} testID={testID}>
      <T style={[TYPE.code, onCopy ? st.wellText : null, { color: c['well-foreground'] }]} selectable={spoken === undefined} {...(spoken === undefined ? {} : { accessibilityLabel: spoken })} numberOfLines={lines} cutOk={lines !== undefined} testID={`${testID}-text`}>{text}</T>
      {onCopy ? (
        <Press onPress={onCopy} label={copyLabel} testID={`${testID}-copy`} hitSlop={SPACE.xs} style={st.copy}>
          <Icon name="copy" color={c['ink-3']} size={SPACE.lg} />
        </Press>
      ) : null}
      {footer}
    </View>
  );
}

/**
 * The card a request (or a pinned state) sits in. `stripe` is the colour of the rail down its left edge (the risk, or what stopped). `flat` (inside a
 * sheet) is fill-only with no rim or shadow of its own, so a card never sits in a card with a box around it.
 */
export function StripeCard({ stripe, children, testID, flat, style }: { /** The card's own room, where it is not the shared one. */ style?: StyleProp<ViewStyle>; stripe?: string | undefined; children: ReactNode; testID?: string; /** Inside a sheet: no surface of its own. */ flat?: boolean; /** Kept for callers: a list card is the same lifted sheet. */ borderless?: boolean }) {
  if (flat) return <View style={[st.card, st.flat]} testID={testID}>{children}</View>;
  return (
    <Lift testID={testID} radius={RADIUS.groupCard} innerStyle={[st.card, style]}>
      {stripe ? <Rail color={stripe} testID="card-rail" /> : null}
      <Inset.Provider value={PHONE_GRID.edge}>{children}</Inset.Provider>
    </Lift>
  );
}

const st = StyleSheet.create({
  shrink: { flexShrink: 1 },
  bubble: { alignSelf: 'flex-end', maxWidth: '86%', paddingHorizontal: SPACE.md, paddingVertical: SPACE.sm, borderRadius: RADIUS.groupCard, gap: SPACE.sm },
  work: { minHeight: HIT, alignSelf: 'flex-start', maxWidth: '100%', flexDirection: 'row', alignItems: 'center', gap: SPACE.xs },
  steps: { gap: SPACE.md, marginTop: SPACE.xs, marginLeft: SPACE.xs, paddingLeft: SPACE.md, paddingVertical: SPACE.xs, borderLeftWidth: HAIRLINE * 2 },
  well: { borderRadius: RADIUS.well, paddingHorizontal: SPACE.md, paddingVertical: SPACE.md, gap: SPACE.sm },
  wellText: { paddingRight: SPACE.xl },
  copy: { position: 'absolute', top: SPACE.sm, right: SPACE.sm, width: SPACE.xl + SPACE.xs, height: SPACE.xl + SPACE.xs, alignItems: 'center', justifyContent: 'center' },
  railBlock: { marginLeft: PHONE_GRID.edge - PHONE_GRID.text, paddingLeft: PHONE_GRID.text - PHONE_GRID.edge },
  /** The words of a card stand on the text edge: the card at the page edge, this much inside it, the rail in that room. */
  card: { paddingVertical: SPACE.md, paddingHorizontal: PHONE_GRID.text - PHONE_GRID.edge, gap: PHONE_GRID.gap },
  flat: { padding: 0, paddingLeft: 0 },
});
