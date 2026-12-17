import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { allowStep, questionsOf, requestDetail, type Connection } from '@idx/phone-core';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { Permission } from '@idx/protocol/schemas';
import { denyHaptic } from '../haptic';
import { useApp } from '../store';
import { HAIRLINE, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { Button, T } from '../kit';
import { RiskLabel, cardTitle, commandLines, tierOf, type CardKind } from './Approval';
import { RpcNote } from './RpcNote';

/**
 * IDX-1592 (as the web phone app's ReplyPin): while the keyboard is up and the person types a reply instead of answering, the request they
 * are answering is not lost behind the keys. A question keeps its words; a tool request keeps its risk, one command line, "nothing is
 * allowed yet" and Deny. Allow is one tap only where the full card would also take one tap (medium risk, the whole command shown); for
 * Low (which waits on an Undo line) and High (which needs Review) the button is "Review": it puts the keyboard away so the full card is
 * under the thumb. The pin never widens what the phone may do: it calls the same `session.answerPermission` as the card.
 */
export function ReplyPin({ p, sessionId, conn, onReview }: { p: Permission; sessionId: string; conn: Connection; onReview: () => void }) {
  const { c } = useTheme();
  const online = useApp((x) => x.conn === 'online');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const qs = p.isQuestion ? questionsOf(p.input) : [];
  const isPlan = p.tool === 'ExitPlanMode';
  const asks = p.isQuestion || isPlan || !!p.elicitation;
  const title = cardTitle(p);
  const answer = async (decision: 'allow' | 'deny') => {
    setBusy(true); setError(null);
    try { await conn.call('session.answerPermission', { id: sessionId, permissionId: p.id, decision }); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  const off = busy || !online;
  if (asks) {
    const kind: CardKind = p.isQuestion ? 'question' : 'plan';
    return (
      <View style={[st.pin, { backgroundColor: c.raised, borderColor: c.separator }]} testID="reply-pin" accessibilityLabel={title}>
        <RiskLabel kind={kind} testID="reply-pin-risk" />
        <T style={[TYPE.reading, { color: c.foreground }]} numberOfLines={3} testID="reply-pin-title">{qs[0]?.question ?? title}</T>
      </View>
    );
  }
  const tier = tierOf(p);
  const serious = tier === 'high' || !!p.held;
  const detail = p.description ?? requestDetail(p.input);
  const command = (detail ?? title).split('\n')[0] ?? title;
  // Ticket 1819: the pin shows one line. A command with more lines than that is not allowed from here: the button is Review, and the
  // pin says how many lines it does not show. (It used to offer one-tap Allow for up to COMMAND_FOLD_LINES lines while showing the first.)
  const hiddenLines = detail ? Math.max(0, commandLines(detail) - 1) : 0;
  const whole = hiddenLines === 0;
  const oneTap = allowStep(serious ? 'high' : tier, whole) === 'send';
  return (
    <View style={[st.pin, { backgroundColor: c.raised, borderColor: c.separator }]} testID="reply-pin">
      <RiskLabel kind={serious ? 'high' : tier} testID="reply-pin-risk" />
      <T style={[TYPE.code, { color: c.foreground }]} numberOfLines={1} ellipsizeMode="middle" testID="reply-pin-command">{command}</T>
      {hiddenLines > 0 ? <T style={[TYPE.meta, { color: c['ink-2'] }]} testID="reply-pin-more">{PHONE_WEB.copy.composer.pinMoreLines(hiddenLines)}</T> : null}
      <T style={[TYPE.meta, { color: c['ink-3'] }]}>{PHONE_WEB.copy.composer.replyingInstead}</T>
      {error ? <RpcNote raw={error} testID="reply-pin-error" /> : null}
      <View style={st.row}>
        <Button variant="secondary" label={PHONE_WORDS.buttons.deny} disabled={off} onPress={() => { denyHaptic(); void answer('deny'); }} testID="reply-pin-deny" style={st.btn} />
        {oneTap
          ? <Button variant="primary" label={PHONE_WORDS.buttons.allow} disabled={off} onPress={() => void answer('allow')} testID="reply-pin-allow" style={st.btn} />
          : <Button variant="primary" label={PHONE_WORDS.buttons.review} disabled={off} onPress={onReview} testID="reply-pin-review" style={st.btn} />}
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  pin: { marginHorizontal: SPACE.sm, marginTop: SPACE.sm, padding: SPACE.md, gap: SPACE.sm, borderRadius: RADIUS.card, borderWidth: HAIRLINE },
  row: { flexDirection: 'row', gap: SPACE.sm },
  btn: { flex: 1 },
});
