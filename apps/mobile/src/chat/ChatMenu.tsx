import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { chatMenuItems, has, lastAnswerText, repairReplays, type Connection } from '@idx/phone-core';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { RpcErrorCode } from '@idx/protocol/rpc';
import type { Message, Session } from '@idx/protocol/schemas';
import { laterFromInbox, wakeFromInbox } from '../net';
import { copyText } from '../screens/ChatParts';
import { upsertSession, useApp } from '../store';
import { HIT, SPACE, useTheme } from '../theme';
import { Button, Icon, Input, PressMenu, Sheet, type IconName, type MenuItem } from '../kit';

const W = PHONE_WEB.copy.chatMenu;
const L = PHONE_WORDS.later;
const ICON: Readonly<Record<string, IconName>> = { pin: 'pin', rename: 'rename', copyAnswer: 'copy', archive: 'archive', stop: 'stop' };

/** The Mac's own sentence when it sent one; the one plain line for an older Mac or anything else. Never a raw code. */
export const menuErrorWords = (e: unknown): string => {
  const code = (e as { code?: number } | null)?.code;
  if (code === PHONE_COMPAT.notSupportedCode || code === RpcErrorCode.MethodNotFound) return W.macOld;
  const m = e instanceof Error ? e.message : '';
  return m && m.length <= 140 ? m : W.failed;
};

const NO_MESSAGES: readonly Message[] = [];
const answerOf = (messages: readonly Message[]): string | null => lastAnswerText(repairReplays([...messages]).messages);

/**
 * The chat's "..." button and its system menu: Pin, Rename, Copy last answer, Later (or Show now), Archive / Restore and, while it works, Stop, with the Mac's own names (`CHAT_ACTIONS`, through phone-core `chatMenuItems`). Every call is one the phone may already make
 * (`PHONE_REMOTE.methods`); an older Mac dims Pin, Rename and Bring back with the reason. Nothing here deletes a chat or touches a file.
 */
export function ChatMenu({ id, conn, online, onNote, onStopError, onFind }: {
  id: string; conn: Connection; online: boolean;
  /** A line over the thread: copied, moved, or why it did not work. */ onNote: (note: { text: string; bad: boolean }) => void; onStopError: (m: string) => void;
  /** Opens Find in chat. */ onFind: () => void;
}) {
  const session = useApp((x) => x.sessions[id]);
  const compat = useApp((x) => x.compat);
  const { c } = useTheme();
  const snoozed = useApp((x) => x.snoozes.some((z) => z.sessionId === id));
  // Only whether there is one: the thread growing does not draw the button again. The words are read when Copy is picked.
  const hasAnswer = useApp((x) => lastAnswerText([...(x.chats[id]?.messages ?? NO_MESSAGES)]) !== null);
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState(false);
  const face = (
    <View testID="chat-menu-open" accessible accessibilityRole="button" accessibilityLabel={W.open} style={[st.more, { backgroundColor: c.fill }]}>
      <Icon name="more" color={c['foreground-strong']} size={SPACE.lg + SPACE.xs} />
    </View>
  );
  if (!session) return face;
  const note = (text: string, bad = false) => onNote({ text, bad });
  const items = chatMenuItems({
    pinned: session.pinned === true, archived: session.archived === true, working: online && session.status === 'working', hasAnswer,
    macSupports: has(compat, 'chat.menu'), macOldReason: W.macOld, noAnswerReason: W.noAnswer,
  });
  const patch = (x: Partial<Session>) => upsertSession({ ...(useApp.getState().sessions[id] ?? session), ...x });
  const run = async (what: () => Promise<void>) => { try { await what(); } catch (e) { note(menuErrorWords(e), true); } };
  const rows: MenuItem[] = [
    { id: 'find', title: PHONE_CHAT.copy.find.title, icon: 'search', onPress: onFind },
    ...items.map((it): MenuItem => ({
      id: it.id, title: it.label, ...(it.disabled !== undefined ? { detail: it.disabled, disabled: true } : {}), ...(it.danger ? { destructive: true } : {}),
      ...(ICON[it.id] ? { icon: ICON[it.id]! } : {}),
      onPress: () => {
        if (it.id === 'rename') { setName(session.title); setRenaming(true); return; }
        if (it.id === 'copyAnswer') {
          const answer = answerOf(useApp.getState().chats[id]?.messages ?? NO_MESSAGES);
          if (answer === null) { note(W.noAnswer, true); return; }
          void copyText(answer).then(() => note(W.copied), () => note(W.failed, true));
          return;
        }
        if (it.id === 'pin') {
          // Pinned in the same frame as the tap; taken back, with the reason, when the Mac says no.
          const pinned = session.pinned !== true;
          patch({ pinned });
          void run(async () => { try { await conn.call('session.setPinned', { id, pinned }); } catch (e) { patch({ pinned: !pinned }); throw e; } });
          return;
        }
        if (it.id === 'archive') {
          if (session.archived === true) void run(async () => { await conn.call('session.unarchive', { id }); patch({ archived: false }); });
          else void run(async () => { await conn.call('session.archive', { id }); patch({ archived: true, status: 'idle' }); note(W.archivedNote); });
          return;
        }
        void conn.call('session.interrupt', { id }).catch((e: unknown) => onStopError(e instanceof Error ? e.message : String(e)));
      },
    })),
  ];
  // Later: hidden until it replies. The same two calls the Inbox makes.
  if (session.archived !== true) {
    const later = (): void => {
      if (snoozed) { void wakeFromInbox(conn, id).then((ok) => { if (!ok) note(W.failed, true); }); return; }
      void run(async () => { await laterFromInbox(conn, id); note(PHONE_NATIVE.chat.movedLater); });
    };
    rows.splice(rows.findIndex((r) => r.id === 'archive'), 0, { id: 'later', title: snoozed ? L.back : L.action, icon: 'later', onPress: later });
  }
  const title = items.find((i) => i.id === 'rename')?.label ?? W.open;
  const save = () => {
    const next = name.trim();
    if (!next || next.length > PHONE_REMOTE.titleMaxChars) return;
    setRenaming(false);
    void run(async () => { await conn.call('session.rename', { id, title: next }); patch({ title: next }); });
  };
  return (
    <>
      <PressMenu items={rows} testID="chat-menu">{face}</PressMenu>
      <Sheet visible={renaming} onClose={() => setRenaming(false)} detent="medium" testID="rename-sheet" title={title}>
        <Input testID="rename-input" accessibilityLabel={W.renameLabel} value={name} maxLength={PHONE_REMOTE.titleMaxChars} autoFocus onChangeText={setName} returnKeyType="done" onSubmitEditing={save} />
        <View style={st.actions}>
          <Button label={W.cancel} onPress={() => setRenaming(false)} testID="rename-cancel" style={st.grow} />
          <Button variant="primary" label={W.renameSave} disabled={name.trim() === ''} onPress={save} testID="rename-save" style={st.grow} />
        </View>
      </Sheet>
    </>
  );
}

const st = StyleSheet.create({
  more: { width: HIT, height: HIT, borderRadius: HIT / 2, alignItems: 'center', justifyContent: 'center' },
  actions: { flexDirection: 'row', gap: SPACE.sm },
  grow: { flex: 1 },
});
