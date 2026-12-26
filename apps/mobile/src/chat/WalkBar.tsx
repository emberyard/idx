import { useEffect, useMemo, useState } from 'react';
import { PanResponder, StyleSheet, useWindowDimensions, View } from 'react-native';
import { reviewRows, tasksOf, type Connection, type ToolCardData } from '@idx/phone-core';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import { PHONE_REMOTE, UNITS, WORDS } from '@idx/protocol/config';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import type { Message, Permission } from '@idx/protocol/schemas';
import { Button, Chevron, Loader, Press, Rail, Sheet, T, TextButton } from '../kit';
import { reviewNext, useReview } from '../review';
import { useApp } from '../store';
import { CHROME_SCALE, HIT, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { PHONE_GRID, STATE_MARK } from '@idx/tokens';
import { useDraft } from '../drafts';
import { s } from '../ui';
import { useBoxFocus } from './boxFocus';
import { workingParts } from './ChatRows';
import { ToolCard } from './ToolCard';

const W = PHONE_WORK.copy;
/** A drag this long sideways on the review bar is meant. */
const SWIPE_PT = HIT;

export interface WalkBarProps {
  id: string; conn: Connection;
  /** The request that waits in this chat. */ first: Permission | undefined;
  working: boolean; stopping: boolean; onStop: () => void;
  messages: readonly Message[]; /** This turn's steps since its last text. */ cards: readonly ToolCardData[];
}

/**
 * ticket 1904, 2038: the one line above the message box, also while he types or reads further up: while it works, its step, time and Stop; on a finished
 * result with more to judge, the walk. The last result is marked in the block at the end of the reply. Other chats that wait are never said here.
 */
export function WalkBar(p: WalkBarProps) {
  const held = useReview((x) => x.held?.sessionId === p.id);
  const reviewing = useReviewing(p.id);
  const rest = useReviewRest(p.id);
  if (p.first) return null; // the request itself stands on the message box
  if (p.working) return <Works {...p} held={held} />;
  return reviewing && rest > 0 ? <ReviewActions id={p.id} conn={p.conn} /> : null;
}

/** It keeps its own clock, so nothing else is drawn each second. A tap opens this turn's steps. */
function Works({ id, conn, stopping, onStop, messages, cards, held }: WalkBarProps & { held: boolean }) {
  const { c } = useTheme();
  const [now, setNow] = useState(() => Date.now());
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), UNITS.secondMs);
    return () => clearInterval(t);
  }, []);
  const rest = useReviewRest(id);
  const said = workingParts(messages, cards, now);
  // At large text the step and what stands under it wrap instead of losing their words.
  // While he types there is no room for that: one line each, in the size of the header, so its words and Stop stay in view above the message box.
  const typing = useBoxFocus((x) => x.typing === id);
  const { fontScale } = useWindowDimensions();
  const lines = !typing && fontScale > PHONE_CHAT.wrapFromScale ? 3 : 1;
  const cap = typing ? { maxFontSizeMultiplier: CHROME_SCALE } : null;
  const step = stopping ? PHONE_CHAT.copy.stopping : said.step;
  // Under the step: how long the turn has run, and the helpers still at work.
  const helpers = useMemo(() => tasksOf(messages as Message[]).filter((t) => !t.command && t.status === 'running').length, [messages]);
  const under = stopping ? '' : [said.age, helpers > 0 ? WORDS.work.helpers(helpers, 0) : null].filter(Boolean).join(' \u00b7 ');
  return (
    <View style={st.bar} testID="bar-working">
      <Rail role={STATE_MARK.working.rail} x={PHONE_GRID.edge} inset={SPACE.xs / 2} />
      <Press label={under ? `${step}, ${under}` : step} hint={cards.length > 0 ? W.steps : undefined} disabled={cards.length === 0} onPress={() => setOpen(true)} testID="live-line" hitSlop={0} style={st.step}>
        <Loader size="tiny" color={c['ink-2']} testID="live-line-spinner" />
        <View style={st.words}>
          <T style={[TYPE.secondary, { color: c.foreground }]} {...cap} numberOfLines={lines} ellipsizeMode={lines === 1 ? 'middle' : 'tail'} cutOk testID="live-step">{step}</T>
          {under ? <T style={[TYPE.meta, TYPE.num, { color: c['ink-3'] }]} {...cap} numberOfLines={lines} cutOk testID="live-age">{under}</T> : null}
        </View>
        {cards.length > 0 ? <Chevron color={c['ink-3']} dir="right" size={SPACE.lg} /> : null}
      </Press>
      <View style={stopping ? st.dim : null} pointerEvents={stopping ? 'none' : 'auto'}>
        <Button label={PHONE_REMOTE.app.stop} accessibilityLabel={stopping ? PHONE_CHAT.copy.stopping : PHONE_REMOTE.app.stop} onPress={onStop} testID="stop" labelStyle={TYPE.section}
          icon={<View accessibilityElementsHidden style={[st.square, { backgroundColor: c['foreground-strong'] }]} />} style={st.stop} />
      </View>
      {/* He sent a change from the walk: this one works now, the walk goes on. */}
      {held && rest > 0 ? <Button label={W.bar.next} accessibilityHint={W.bar.nextHelp} onPress={() => reviewNext(conn)} testID="review-next" style={st.keep} /> : null}
      <Sheet visible={open} onClose={() => setOpen(false)} detent="medium" title={W.steps} testID="live-steps">
        {cards.map((card) => <ToolCard key={card.id} card={card} />)}
      </Sheet>
    </View>
  );
}

/** The results left to judge besides this one. */
export function useReviewRest(id: string): number {
  const sessions = useApp((x) => x.sessions);
  const attention = useApp((x) => x.attention);
  const projects = useApp((x) => x.projects);
  const snoozes = useApp((x) => x.snoozes);
  const links = useReview((x) => x.links);
  return useMemo(() => reviewRows({ sessions, attention, projects, snoozes }, null, links).filter((r) => r.session.id !== id).length, [sessions, attention, projects, snoozes, links, id]);
}

/** Whether this chat's finished result is being judged now: the card then carries Skip and Done. */
export function useReviewing(id: string): boolean {
  const held = useReview((x) => x.held?.sessionId === id);
  const rest = useReviewRest(id);
  const unread = useApp((x) => x.attention.some((a) => a.sessionId === id && a.kind === 'done'));
  return held && (unread || rest > 0);
}

/**
 * The foot of the block under a finished result. With more to judge: "2 of 7 to review", Skip, "Reviewed, next" (a drag left passes it as reviewed,
 * right as Skip). The last one is one quiet "Mark reviewed", which steps aside while there is text in the box.
 */
export function ReviewActions({ id, conn }: { id: string; conn: Connection }) {
  const { c } = useTheme();
  const rest = useReviewRest(id);
  const pass = useReview((x) => x.pass);
  const [draft] = useDraft(id);
  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) > SPACE.md && Math.abs(g.dx) > Math.abs(g.dy) * 2,
    onPanResponderRelease: (_e, g) => { if (g.dx < -SWIPE_PT) reviewNext(conn); else if (g.dx > SWIPE_PT) reviewNext(conn, { later: true }); },
  }), [conn]);
  if (rest === 0) {
    if (draft.trim() !== '') return null;
    return <TextButton plain label={WORDS.inbox.markReviewed} accessibilityLabel={`${WORDS.inbox.markReviewed}. ${W.bar.goodLastHelp}`} onPress={() => reviewNext(conn)} testID="review-next" />;
  }
  return (
    <View style={[st.judge, { backgroundColor: c.raised }]} testID="bar-review-walk" accessibilityLabel={W.bar.label} {...pan.panHandlers}>
      <Rail />
      <T style={[TYPE.secondary, TYPE.num, st.at, { color: c['ink-2'] }]} testID="review-at">{WORDS.inbox.walk(pass + 1, pass + 1 + rest)}</T>
      <TextButton plain label={WORDS.inbox.skip} accessibilityLabel={`${WORDS.inbox.skip}. ${W.bar.laterHelp}`} onPress={() => reviewNext(conn, { later: true })} testID="review-later" />
      <Button label={WORDS.inbox.reviewedNext} accessibilityHint={W.bar.goodHelp} onPress={() => reviewNext(conn)} testID="review-next" labelStyle={TYPE.section} style={st.keep} />
    </View>
  );
}

const st = StyleSheet.create({
  /** ticket 2038: the step stands on the text edge. */
  bar: { minHeight: PHONE_GRID.buttonTall, marginTop: PHONE_GRID.gap, flexDirection: 'row', alignItems: 'center', gap: PHONE_GRID.gap, paddingLeft: PHONE_GRID.text, paddingRight: PHONE_GRID.edge },
  step: { flex: 1, minHeight: HIT, flexDirection: 'row', alignItems: 'center', gap: PHONE_GRID.gap },
  words: { flexShrink: 1 },
  stop: { borderRadius: RADIUS.button, paddingHorizontal: PHONE_GRID.edge },
  square: { width: SPACE.md, height: SPACE.md, borderRadius: SPACE.xs / 2 },
  /** A card on the message box; at the largest text the count takes a line of its own above the two buttons. */
  judge: { marginHorizontal: PHONE_GRID.edge, marginTop: SPACE.xs, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: PHONE_GRID.gap, borderRadius: PHONE_GRID.card, overflow: 'hidden', padding: SPACE.sm - SPACE.xs / 2, paddingLeft: PHONE_GRID.text - PHONE_GRID.edge },
  at: { flexGrow: 1 },
  keep: { flexShrink: 0 },
  dim: { opacity: 0.38 },
});
