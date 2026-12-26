import { useEffect } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { chatLimitView, freshReadAccount, has, phoneBar, type Connection } from '@idx/phone-core';
import { PHONE_CHAT_V2 } from '@idx/protocol/config';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import type { Session } from '@idx/protocol/schemas';
import { LimitChip, Sheet } from '../kit';
import { onWake } from '../live';
import { loadUsage } from '../net';
import { LimitSections } from '../screens/Usage';
import { useApp } from '../store';
import { SPACE } from '../theme';
import { useBoxFocus } from './boxFocus';

/**
 * Ticket 2000: this chat's account limit at the right of the header's second line: the window that binds first, in the one limit rule's words and
 * colour. A tap opens the limit bars Settings draws, this account first. Ticket 2050: only a figure is drawn here ("This chat" says when none is
 * reported), and it steps aside while he types, unless the limit is reached.
 */
export function ChatLimit({ conn, online, session, open, onOpen, onClose }: { conn: Connection; online: boolean; session: Session | undefined; /** The limits sheet; the header chip and "This chat" open the same one. */ open: boolean; onOpen: () => void; onClose: () => void }) {
  const accountUsage = useApp((x) => x.accountUsage);
  const account = useApp((x) => x.profiles.find((p) => p.id === session?.profileId));
  // Not memoised: a window past its reset must not keep its old figure.
  const view = chatLimitView(session, accountUsage, Date.now());
  const binding = view?.tightest ?? view?.windows[0];
  const bar = binding ? phoneBar(binding) : undefined;
  const typing = useBoxFocus((x) => x.typing === session?.id);
  const shown = bar && bar.state !== 'unknown' && (!typing || bar.state === 'reached');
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
  return (
    <>
      {shown ? <LimitChip testID="chat-limit" name={binding?.short} bar={bar} age={binding?.age} onPress={onOpen} hint={PHONE_CHAT.copy.limitHint} style={[st.top, reach ? st.reach : null]} /> : null}
      <Sheet visible={open} onClose={onClose} floating detent="medium" title={PHONE_CHAT_V2.copy.limitsRow} testID="limits-sheet">
        <View style={st.bars}>
          <LimitSections heading={false} first={account ? { label: account.label, provider: account.provider } : undefined} />
        </View>
      </Sheet>
    </>
  );
}

const st = StyleSheet.create({
  bars: { marginHorizontal: -SPACE.lg },
  /** Its words at the top of its 44 pt, so the target reaches down, clear of "..." above. */
  top: { justifyContent: 'flex-start' },
  /** The rest of its 44 pt lies over the thread's top. It is the figure's own reach: with no figure nothing is pulled up. */
  reach: { marginBottom: -(SPACE.lg + SPACE.xs / 2) },
});
