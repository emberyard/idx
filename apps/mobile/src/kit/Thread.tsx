import { useState, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import { HAIRLINE, HIT, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { Chevron, Icon, T } from './base';
import { Press } from './Press';
import { Lift, Loader } from './Surfaces';

/**
 * Phone v2 thread parts (spec MOBILE-V2-SPEC 3.2 to 3.4): your message as a bubble, the agent's work as one quiet line that opens, a code well that
 * wraps, and the card a request sits in. Agent prose has no part here: it is plain text on the page.
 */
export function Bubble({ children, testID = 'msg-user' }: { children: ReactNode; testID?: string }) {
  const { c } = useTheme();
  return <View style={[st.bubble, { backgroundColor: c.bubble }]} testID={testID}>{children}</View>;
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
        <T style={[TYPE.secondary, st.shrink, { color: running ? c.foreground : c['ink-2'] }]} numberOfLines={lines} ellipsizeMode={lines === 1 ? 'middle' : 'tail'} cutOk>
          {label}{meta ? <T style={[TYPE.meta, TYPE.num, { color: c['ink-3'] }]}>{`  ${meta}`}</T> : null}
        </T>
        {onPress ? <Chevron color={c['ink-3']} dir="right" size={SPACE.md} /> : opens ? <Chevron color={c['ink-3']} dir={open ? 'up' : 'down'} size={SPACE.md} /> : null}
      </Press>
      {opens && open ? <View style={[st.steps, { borderLeftColor: c.hairline }]} testID={`${testID}-steps`}>{children}</View> : null}
    </View>
  );
}

/** A step row inside an opened WorkLine: plain label and a mono detail that truncates in the middle. */
export function StepRow({ label, detail, failed, testID }: { label: string; detail?: string | undefined; failed?: boolean; testID?: string }) {
  const { c } = useTheme();
  return (
    <View style={st.step} testID={testID}>
      <T style={[TYPE.secondary, { color: failed ? c['danger-text'] : c['ink-2'] }]} numberOfLines={2}>{label}</T>
      {detail ? <T style={[TYPE.code, { color: c['ink-3'] }]} numberOfLines={1} ellipsizeMode="middle" cutOk>{detail}</T> : null}
    </View>
  );
}

/** Code or a command: the well surface, monospaced, wrapping; a copy icon in the top-right corner when `onCopy` is given. */
export function CodeWell({ text, onCopy, copyLabel, lines, testID = 'code-well', footer }: { text: string; onCopy?: () => void; copyLabel?: string; lines?: number | undefined; testID?: string; footer?: ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={[st.well, { backgroundColor: c.well }]} testID={testID}>
      <T style={[TYPE.code, onCopy ? st.wellText : null, { color: c['well-foreground'] }]} selectable numberOfLines={lines} cutOk={lines !== undefined} testID={`${testID}-text`}>{text}</T>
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
 * The card a request (or a pinned state) sits in: a lifted sheet (fill, one rim, top light, soft drop). `stripe` is the 3 pt risk edge on the left.
 * `flat` (inside a sheet) is fill-only with no rim or shadow of its own, so a card never sits in a card with a box around it.
 */
export function StripeCard({ stripe: _stripe, children, testID, flat }: { stripe?: string | undefined; children: ReactNode; testID?: string; /** Inside a sheet: no surface of its own. */ flat?: boolean; /** Kept for callers: a list card is the same lifted sheet. */ borderless?: boolean }) {
  if (flat) return <View style={[st.card, st.flat]} testID={testID}>{children}</View>;
  return (
    // IDX-1113 look pass: the request card is a plain card surface (radius 20) with no side stripe: the risk is the amber or red words on its first line.
    <Lift testID={testID} radius={RADIUS.groupCard} innerStyle={st.card}>
      {children}
    </Lift>
  );
}

/** The first line of a request: the risk in words, in its colour, then quiet facts. */
export function RiskLine({ word, color, facts, testID }: { word: string; color: string; facts?: string | undefined; testID?: string }) {
  const { c } = useTheme();
  return (
    <T style={[TYPE.metaStrong, { color }]} testID={testID} numberOfLines={1}>
      {word}{facts ? <T style={[TYPE.meta, { color: c['ink-3'] }]}>{`  ·  ${facts}`}</T> : null}
    </T>
  );
}

const st = StyleSheet.create({
  shrink: { flexShrink: 1 },
  bubble: { alignSelf: 'flex-end', maxWidth: '82%', paddingHorizontal: SPACE.lg, paddingVertical: SPACE.sm + SPACE.xs / 2, borderRadius: RADIUS.bubble, gap: SPACE.sm },
  work: { minHeight: HIT, alignSelf: 'flex-start', maxWidth: '100%', flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  steps: { gap: SPACE.md, marginTop: SPACE.xs, marginLeft: SPACE.xs, paddingLeft: SPACE.md, paddingVertical: SPACE.xs, borderLeftWidth: HAIRLINE * 2 },
  step: { gap: SPACE.xs / 2 },
  well: { borderRadius: RADIUS.well, paddingHorizontal: SPACE.md, paddingVertical: SPACE.md, gap: SPACE.sm },
  wellText: { paddingRight: SPACE.xl },
  copy: { position: 'absolute', top: SPACE.sm, right: SPACE.sm, width: SPACE.xl + SPACE.xs, height: SPACE.xl + SPACE.xs, alignItems: 'center', justifyContent: 'center' },
  card: { padding: SPACE.lg, paddingLeft: SPACE.lg + SPACE.xs, gap: SPACE.md },
  flat: { padding: 0, paddingLeft: 0 },
  stripe: { position: 'absolute', left: 0, top: 0, bottom: 0, width: HAIRLINE * 3 },
});
