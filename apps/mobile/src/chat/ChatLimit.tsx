import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { chatLimitView, freshReadAccount, has, phoneBar, type Connection } from '@idx/phone-core';
import { PHONE_CHAT_V2 } from '@idx/protocol/config';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import type { Session } from '@idx/protocol/schemas';
import { limitTone, limitWords, Meter, Press, Sheet, T } from '../kit';
import { loadUsage } from '../net';
import { LimitSections } from '../screens/Usage';
import { useShotMenu } from '../shotFixture';
import { useApp } from '../store';
import { CHROME_SCALE, HIT, SPACE, TYPE, useTheme } from '../theme';

/**
 * Ticket 2000: this chat's account limit at the top right of the chat: the window that binds first, in the one limit rule's words and colour.
 * Nothing reported = nothing drawn. A tap opens the limit bars Settings draws, this account first.
 */
export function ChatLimit({ conn, online, session }: { conn: Connection; online: boolean; session: Session | undefined }) {
  const { c } = useTheme();
  const accountUsage = useApp((x) => x.accountUsage);
  const account = useApp((x) => x.profiles.find((p) => p.id === session?.profileId));
  // Not memoised: a window past its reset must not keep its old figure.
  const view = chatLimitView(session, accountUsage, Date.now());
  const binding = view?.tightest ?? view?.windows[0];
  const [open, setOpen] = useState(() => useShotMenu.getState().page === 'limits');
  // ticket 1530: opening the limits asks the Mac for ONE fresh read of this chat's Claude account when its figures are old.
  const id = session?.id;
  useEffect(() => {
    if (!open || !online || !id) return;
    void loadUsage(conn);
    const st = useApp.getState();
    const stale = freshReadAccount(st.sessions[id], st.profiles, st.accountUsage, st.compat !== null && has(st.compat, 'usage.fresh'));
    if (stale) void conn.call('usage.recheck', { accountId: stale, reason: 'details' }).then(() => loadUsage(conn)).catch(() => undefined);
  }, [open, online, conn, id]);
  if (!binding) return null;
  const bar = phoneBar(binding);
  // Ink until it is low: the colour is the one limit rule's.
  const ink = bar.state === 'ok' ? c['ink-2'] : limitTone(c, bar.state).text;
  return (
    <>
      <Press label={[binding.name, limitWords(bar), binding.age].filter(Boolean).join(', ')} hint={PHONE_CHAT.copy.limitHint} onPress={() => setOpen(true)} testID="chat-limit" hitSlop={0} style={st.limit}>
        <T style={[TYPE.metaStrong, TYPE.num, { color: ink }]} numberOfLines={2} maxFontSizeMultiplier={CHROME_SCALE} testID="chat-limit-text">{bar.short}</T>
        <View style={st.meter}><Meter bar={bar} label={binding.name} testID="chat-limit-bar" /></View>
      </Press>
      <Sheet visible={open} onClose={() => setOpen(false)} floating detent="medium" title={PHONE_CHAT_V2.copy.limitsRow} testID="limits-sheet">
        <View style={st.bars}>
          <LimitSections heading={false} first={account ? { label: account.label, provider: account.provider } : undefined} />
        </View>
      </Sheet>
    </>
  );
}

const st = StyleSheet.create({
  limit: { minHeight: HIT, minWidth: HIT, maxWidth: HIT * 2 + SPACE.md, alignItems: 'flex-end', justifyContent: 'center', gap: SPACE.xs },
  meter: { flexDirection: 'row', alignSelf: 'stretch' },
  bars: { marginHorizontal: -SPACE.lg },
});
