import { useEffect, useMemo } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { freshReadAccount, has, planWord, type Connection } from '@idx/phone-core';
import { PHONE_CHAT_V2 } from '@idx/protocol/config';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { readContext } from '@idx/protocol/context-read';
import { placeOf } from '@idx/protocol/model-places';
import type { Message, Session } from '@idx/protocol/schemas';
import { ContextBar, ContextRing, limitTone, Press, Sheet, T } from '../kit';
import { onWake } from '../live';
import { loadUsage } from '../net';
import { LimitSections } from '../screens/Usage';
import { useApp, useMacAway } from '../store';
import { CHROME_SCALE, HIT, SPACE, TYPE, useTheme } from '../theme';
import { useBoxFocus } from './boxFocus';

const P = PHONE_NATIVE.picker;
const NO_MESSAGES: readonly Message[] = [];

/**
 * Ticket 2000, IDX-2057: at the right of the header's second line, this chat's context as a ring and what its account has left, together
 * ("98% left"; the window's name and the context figure are on the sheet and in what is read out). A tap opens one sheet: this chat's
 * context, then the limits, this account first. The context says "used", the plan says "left". Ticket 2050: it steps aside while he types,
 * unless the limit is reached.
 */
export function ChatLimit({ conn, online, session, open, onOpen, onClose }: { conn: Connection; online: boolean; session: Session | undefined; /** The sheet; the header and "This chat" open the same one. */ open: boolean; onOpen: () => void; onClose: () => void }) {
  const { c } = useTheme();
  const away = useMacAway();
  const accountUsage = useApp((x) => x.accountUsage);
  const account = useApp((x) => x.profiles.find((p) => p.id === session?.profileId));
  const messages = useApp((x) => (session ? x.chats[session.id]?.messages ?? NO_MESSAGES : NO_MESSAGES));
  const context = useMemo(() => readContext(messages), [messages]);
  const used = context.ctx && context.ctx.maxTokens > 0 ? Math.round(Math.min(100, Math.max(0, context.ctx.percentage))) : null;
  const contextWords = used !== null ? P.contextUsed(used) : context.updating ? P.contextUpdating : P.contextNotReported;
  const local = account?.config?.endpointMode === 'local' || (session?.kind === 'opencode' && !!session.model && placeOf({ value: session.model, label: session.model }).kind === 'mac');
  // Not memoised: a window past its reset must not keep its old figure.
  const plan = planWord(account ?? (session?.profileId ? { id: session.profileId, metered: false } : null), accountUsage, { model: session?.model, local });
  // Nothing is drawn for a figure nobody reported: "This chat" and the sheet say that.
  const known = !!plan.bar || (!!account && (local || account.metered === true));
  const typing = useBoxFocus((x) => x.typing === session?.id);
  const shown = !!session && (known || used !== null) && (!typing || plan.bar?.state === 'reached');
  // At large text the header's lines have their own height, and offline a line stands under it: nothing reaches over either.
  const { fontScale } = useWindowDimensions();
  const reach = online && fontScale <= PHONE_CHAT.wrapFromScale;
  // A phone is sent no usage event, so this read is how the figure stays the Mac's: on opening the chat, on coming back, when a turn starts
  // or ends, and every `limitReadMs` while it is open (which also lets an old reading show its age). It reads only what the Mac already holds.
  const turn = session?.status;
  const id = session?.id;
  useEffect(() => {
    if (!online || !id) return undefined;
    const read = (): void => { void loadUsage(conn); };
    read();
    const off = onWake(read);
    const timer = setInterval(read, PHONE_CHAT.limitReadMs);
    return () => { off(); clearInterval(timer); };
  }, [conn, online, id, turn]);
  // ticket 1530: opening the limits asks the Mac for ONE fresh read of this chat's Claude account when its figures are old.
  useEffect(() => {
    if (!open || !online || !id) return;
    void loadUsage(conn);
    const st = useApp.getState();
    const stale = freshReadAccount(st.sessions[id], st.profiles, st.accountUsage, st.compat !== null && has(st.compat, 'usage.fresh'));
    if (stale) void conn.call('usage.recheck', { accountId: stale, reason: 'details' }).then(() => loadUsage(conn)).catch(() => undefined);
  }, [open, online, conn, id]);
  const state = plan.bar?.state;
  const ink = !state || (state === 'ok' && !away) ? c['foreground-strong'] : limitTone(c, state, away).text;
  const label = [plan.bar ? PHONE_CHAT.copy.limitChip(plan.short!, plan.bar.figure, state === 'reached') : known ? plan.text : null, plan.age, P.contextSpoken(used ?? 0)].filter((x, i) => x && (i < 2 || used !== null)).join(', ');
  return (
    <>
      {shown ? (
        <Press testID="chat-limit" onPress={onOpen} label={label} hint={P.opens} hitSlop={0} style={[st.top, reach ? st.reach : null]}>
          <View style={st.line}>
            <ContextRing percent={used} testID="chat-context-ring" />
            {known ? <T style={[TYPE.metaStrong, TYPE.num, st.shrink, { color: ink }]} maxFontSizeMultiplier={CHROME_SCALE} testID="chat-limit-text">{plan.text}</T> : null}
          </View>
          {/* An old reading is never shown as the current one: it says how old it is. */}
          {plan.age ? <T style={[TYPE.meta, { color: c['ink-3'] }]} maxFontSizeMultiplier={CHROME_SCALE} testID="chat-limit-age">{plan.age}</T> : null}
        </Press>
      ) : null}
      <Sheet visible={open} onClose={onClose} floating detent="medium" title={PHONE_CHAT_V2.copy.limitsRow} testID="limits-sheet">
        <View style={st.context}>
          <T style={[TYPE.metaStrong, { color: c['ink-2'] }]} accessibilityRole="header">{P.contextHeading}</T>
          <ContextBar percent={used} words={contextWords} testID="chat-context" />
        </View>
        <View style={st.bars}>
          <LimitSections heading={false} first={account ? { label: account.label, provider: account.provider } : undefined} />
        </View>
      </Sheet>
    </>
  );
}

const st = StyleSheet.create({
  context: { gap: SPACE.sm, paddingHorizontal: SPACE.lg - SPACE.xs },
  bars: { marginHorizontal: -SPACE.lg },
  /** Its words at the top of its 44 pt, so the target reaches down, clear of "..." above. */
  top: { minHeight: HIT, minWidth: HIT, maxWidth: '100%', flexShrink: 1, alignItems: 'flex-end', justifyContent: 'flex-start' },
  line: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm - SPACE.xs / 2 },
  shrink: { flexShrink: 1 },
  /** The rest of its 44 pt lies over the thread's top. It is the figure's own reach: with no figure nothing is pulled up. */
  reach: { marginBottom: -(SPACE.lg + SPACE.xs / 2) },
});
