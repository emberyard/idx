import { useEffect, useMemo, useState } from 'react';
import { PanResponder, StyleSheet, View } from 'react-native';
import { nextWaiting, questionsOf, reviewRows, type Connection, type ToolCardData } from '@idx/phone-core';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import { GLOSSARY, PHONE_REMOTE, UNITS } from '@idx/protocol/config';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import type { Message, Permission } from '@idx/protocol/schemas';
import { Button, Loader, Press, Sheet, StopButton, T } from '../kit';
import { reviewNext, useReview } from '../review';
import { swap, useApp } from '../store';
import { HIT, MEDIUM, SPACE, TYPE, useTheme } from '../theme';
import { s } from '../ui';
import { cardTitle } from './Approval';
import { workingParts } from './ChatRows';
import { ToolCard } from './ToolCard';

const W = PHONE_WORK.copy;
/** A drag this long sideways on the review bar is meant. */
const SWIPE_PT = HIT;

export interface WalkBarProps {
  id: string; conn: Connection;
  /** The request that waits in this chat. */ first: Permission | undefined;
  /** It is scrolled out of sight, or the keyboard is up: this line stands for it. */ asking: boolean; onReview: () => void;
  working: boolean; stopping: boolean; onStop: () => void;
  messages: readonly Message[]; /** This turn's steps since its last text. */ cards: readonly ToolCardData[];
}

/**
 * ticket 1904: the one line above the message box. Exactly one of these, first match wins: this chat waits on him; it works (its step, its time and Stop, also
 * while he types or reads further up); a finished result is being judged ("2 of 7 to review", Later, Good, next); another chat waits. Nothing to say, no line.
 */
export function WalkBar(p: WalkBarProps) {
  const held = useReview((x) => x.held?.sessionId === p.id);
  if (p.first) return p.asking ? <Asks p={p.first} onReview={p.onReview} /> : null;
  if (p.working) return <Works {...p} held={held} />;
  return <Quiet id={p.id} conn={p.conn} held={held} />;
}

function Asks({ p, onReview }: { p: Permission; onReview: () => void }) {
  const { c } = useTheme();
  const text = p.isQuestion ? questionsOf(p.input)[0]?.question ?? cardTitle(p) : p.tool === 'ExitPlanMode' ? cardTitle(p) : W.allowAsk(cardTitle(p));
  return (
    <View style={st.bar} testID="bar-asks">
      <T style={[TYPE.secondary, MEDIUM, s.grow, { color: c['attn-text'] }]} numberOfLines={2} cutOk testID="bar-asks-text">{text}</T>
      <Button variant="primary" label={p.isQuestion ? PHONE_WORDS.buttons.answer : PHONE_WORDS.buttons.review} accessibilityHint={text} onPress={onReview} testID="bar-review" style={st.keep} />
    </View>
  );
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
  const step = stopping ? PHONE_CHAT.copy.stopping : said.step;
  const age = stopping ? null : said.age;
  return (
    <View style={st.bar} testID="bar-working">
      <Press label={age ? `${step}, ${age}` : step} hint={cards.length > 0 ? W.steps : undefined} disabled={cards.length === 0} onPress={() => setOpen(true)} testID="live-line" hitSlop={0} style={st.step}>
        <Loader size="tiny" testID="live-line-spinner" />
        <T style={[TYPE.secondary, s.shrink, { color: c.foreground }]} numberOfLines={1} ellipsizeMode="middle" cutOk testID="live-step">{step}</T>
        {age ? <T style={[TYPE.meta, TYPE.num, st.keep, { color: c['ink-3'] }]} testID="live-age">{age}</T> : null}
      </Press>
      <View style={stopping ? st.dim : null} pointerEvents={stopping ? 'none' : 'auto'}><StopButton label={stopping ? PHONE_CHAT.copy.stopping : PHONE_REMOTE.app.stop} onPress={onStop} /></View>
      {/* He sent a change from the walk: this one works now, the walk goes on. */}
      {held && rest > 0 ? <Button label={W.bar.next} accessibilityHint={W.bar.nextHelp} onPress={() => reviewNext(conn)} testID="review-next" style={st.keep} /> : null}
      <Sheet visible={open} onClose={() => setOpen(false)} detent="medium" label={W.steps} testID="live-steps">
        <T style={[TYPE.headline, { color: c['foreground-strong'] }]} accessibilityRole="header">{W.steps}</T>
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

function Quiet({ id, conn, held }: { id: string; conn: Connection; held: boolean }) {
  const { c } = useTheme();
  const rest = useReviewRest(id);
  const pass = useReview((x) => x.pass);
  const unread = useApp((x) => x.attention.some((a) => a.sessionId === id && a.kind === 'done'));
  const sessions = useApp((x) => x.sessions);
  const attention = useApp((x) => x.attention);
  const projects = useApp((x) => x.projects);
  const snoozes = useApp((x) => x.snoozes);
  const other = useMemo(() => nextWaiting({ sessions, attention, projects, snoozes }, id), [sessions, attention, projects, snoozes, id]);
  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) > SPACE.md && Math.abs(g.dx) > Math.abs(g.dy) * 2,
    onPanResponderRelease: (_e, g) => { if (g.dx < -SWIPE_PT) reviewNext(conn); else if (g.dx > SWIPE_PT) reviewNext(conn, { later: true }); },
  }), [conn]);
  if (held && (unread || rest > 0)) {
    const last = rest === 0;
    return (
      <View style={[st.bar, st.wraps]} testID="bar-review-walk" accessibilityLabel={W.bar.label} {...pan.panHandlers}>
        <T style={[TYPE.secondary, TYPE.num, st.at, { color: c['ink-2'] }]} testID="review-at">{last ? W.bar.last : `${W.bar.at(pass + 1, pass + 1 + rest)} ${W.bar.toReview}`}</T>
        {last ? null : <Button variant="quiet" label={W.bar.later} accessibilityHint={W.bar.laterHelp} onPress={() => reviewNext(conn, { later: true })} testID="review-later" style={st.keep} />}
        <Button label={last ? W.bar.goodLast : W.bar.good} accessibilityHint={last ? W.bar.goodLastHelp : W.bar.goodHelp} onPress={() => reviewNext(conn)} testID="review-next" style={st.keep} />
      </View>
    );
  }
  if (!other) return null;
  // It opens the next one only on his tap (ticket 916: an answer in a hurry must not land in another chat), in place of this chat, so Back still returns to the list.
  return (
    <View style={st.bar} testID="bar-others">
      <T style={[TYPE.secondary, MEDIUM, s.grow, { color: c['attn-text'] }]} numberOfLines={2} testID="bar-others-text">{W.moreNeedYou(other.others + 1)}</T>
      <Button label={W.bar.next} accessibilityLabel={`${W.bar.next}: ${other.row.session.title || GLOSSARY.newChat}`} onPress={() => swap({ name: 'chat', id: other.row.session.id })} testID="bar-others-next" style={st.keep} />
    </View>
  );
}

const st = StyleSheet.create({
  bar: { minHeight: PHONE_WORK.barHeight, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, paddingHorizontal: SPACE.lg },
  /** At the largest text the count takes a line of its own above the two buttons. */
  wraps: { flexWrap: 'wrap' },
  at: { flexGrow: 1 },
  step: { flex: 1, minHeight: HIT, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  keep: { flexShrink: 0 },
  dim: { opacity: 0.38 },
});
