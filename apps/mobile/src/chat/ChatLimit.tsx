import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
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

/**
 * Ticket 2000: this chat's account limit at the right of the header's second line: the window that binds first, in the one limit rule's words and
 * colour. A tap opens the limit bars Settings draws, this account first.
 */
export function ChatLimit({ conn, online, session, open, onOpen, onClose }: { conn: Connection; online: boolean; session: Session | undefined; /** The limits sheet; the header chip and "This chat" open the same one. */ open: boolean; onOpen: () => void; onClose: () => void }) {
  const accountUsage = useApp((x) => x.accountUsage);
  const account = useApp((x) => x.profiles.find((p) => p.id === session?.profileId));
  // Not memoised: a window past its reset must not keep its old figure.
  const view = chatLimitView(session, accountUsage, Date.now());
  const binding = view?.tightest ?? view?.windows[0];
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
      {/* ticket 2038: with no figure it says so and draws no bar, once the Mac's figures have been read. */}
      {binding || accountUsage ? <LimitChip testID="chat-limit" name={binding?.short} bar={binding ? phoneBar(binding) : undefined} age={binding?.age} onPress={onOpen} hint={PHONE_CHAT.copy.limitHint} style={st.top} /> : null}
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
});
