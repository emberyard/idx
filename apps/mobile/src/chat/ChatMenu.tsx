import { useState, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { chatMenuItems, has, lastAnswerText, repairReplays, type Connection } from '@idx/phone-core';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { RpcErrorCode } from '@idx/protocol/rpc';
import type { Message, Session } from '@idx/protocol/schemas';
import { laterFromInbox, pinChat, wakeFromInbox } from '../net';
import { copyText } from '../screens/ChatParts';
import { upsertSession, useApp } from '../store';
import { HIT, SPACE, TYPE, useTheme } from '../theme';
import { Button, Icon, Input, Press, Sheet, T, type IconName } from '../kit';

const W = PHONE_WEB.copy.chatMenu;
const S = PHONE_CHAT.copy.sheet;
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

/** One action of "This chat": its short word, what a screen reader says, and why it cannot be done (a tap then says so). */
export interface ChatAction { id: string; word: string; label: string; icon: IconName; off?: string | undefined; danger?: boolean | undefined; onPress: () => void }

/**
 * ticket 2038: what "This chat" offers on a chat: Find, Pin, Rename, Copy last answer, Later (or Show now), Archive / Restore and, while it works, Stop,
 * with the Mac's own names (`CHAT_ACTIONS`, through phone-core `chatMenuItems`). Every call is one the phone may already make (`PHONE_REMOTE.methods`);
 * an older Mac dims Pin, Rename and Restore with the reason. Nothing here deletes a chat or touches a file. `renameSheet` is drawn by the screen.
 */
export function useChatActions({ id, conn, online, onNote, onStopError, onFind }: {
  id: string; conn: Connection; online: boolean;
  /** A line over the thread: copied, moved, or why it did not work. */ onNote: (note: { text: string; bad: boolean }) => void; onStopError: (m: string) => void;
  /** Opens Find in chat. */ onFind: () => void;
}): { actions: readonly ChatAction[]; renameSheet: ReactNode } {
  const session = useApp((x) => x.sessions[id]);
  const compat = useApp((x) => x.compat);
  const snoozed = useApp((x) => x.snoozes.some((z) => z.sessionId === id));
  // Only whether there is one: the thread growing does not draw the screen again. The words are read when Copy is picked.
  const hasAnswer = useApp((x) => lastAnswerText([...(x.chats[id]?.messages ?? NO_MESSAGES)]) !== null);
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState(false);
  if (!session) return { actions: [], renameSheet: null };
  const note = (text: string, bad = false) => onNote({ text, bad });
  const items = chatMenuItems({
    pinned: session.pinned === true, archived: session.archived === true, working: online && session.status === 'working', hasAnswer,
    macSupports: has(compat, 'chat.menu'), macOldReason: W.macOld, noAnswerReason: W.noAnswer,
  });
  const patch = (x: Partial<Session>) => upsertSession({ ...(useApp.getState().sessions[id] ?? session), ...x });
  const run = async (what: () => Promise<void>) => { try { await what(); } catch (e) { note(menuErrorWords(e), true); } };
  const act = (what: string): void => {
    if (what === 'rename') { setName(session.title); setRenaming(true); return; }
    if (what === 'copyAnswer') {
      const answer = answerOf(useApp.getState().chats[id]?.messages ?? NO_MESSAGES);
      if (answer === null) { note(W.noAnswer, true); return; }
      void copyText(answer).then(() => note(W.copied), () => note(W.failed, true));
      return;
    }
    if (what === 'pin') { void run(() => pinChat(conn, id, session.pinned !== true)); return; }
    if (what === 'archive') {
      // Said at the tap: the Mac's answer takes a moment, and archived is only shown once it is.
      note(session.archived === true ? W.restoring : W.archiving);
      if (session.archived === true) void run(async () => { await conn.call('session.unarchive', { id }); patch({ archived: false }); note(W.restored); });
      else void run(async () => { await conn.call('session.archive', { id }); patch({ archived: true, status: 'idle' }); note(W.archivedNote); });
      return;
    }
    void conn.call('session.interrupt', { id }).catch((e: unknown) => onStopError(e instanceof Error ? e.message : String(e)));
  };
  const word: Readonly<Record<string, string>> = { pin: session.pinned === true ? S.unpin : S.pin, rename: S.rename, copyAnswer: S.copy, archive: session.archived === true ? S.restore : S.archive, stop: S.stop };
  const actions: ChatAction[] = [
    { id: 'find', word: S.find, label: PHONE_CHAT.copy.find.title, icon: 'search', onPress: onFind },
    ...items.map((it): ChatAction => ({
      id: it.id, word: word[it.id] ?? it.label, label: it.label, icon: ICON[it.id] ?? 'info', off: it.disabled, danger: it.danger,
      onPress: () => { if (it.disabled !== undefined) note(it.disabled, true); else act(it.id); },
    })),
  ];
  // Later: hidden until it replies. The same two calls the Inbox makes.
  if (session.archived !== true) {
    const later = (): void => {
      if (snoozed) { void wakeFromInbox(conn, id).then((ok) => { if (!ok) note(W.failed, true); }); return; }
      void run(async () => { await laterFromInbox(conn, id); note(PHONE_NATIVE.chat.movedLater); });
    };
    actions.splice(actions.findIndex((r) => r.id === 'archive'), 0, { id: 'later', word: snoozed ? S.back : S.later, label: snoozed ? S.back : S.later, icon: 'later', onPress: later });
  }
  const title = items.find((i) => i.id === 'rename')?.label ?? S.rename;
  const save = () => {
    const next = name.trim();
    if (!next || next.length > PHONE_REMOTE.titleMaxChars) return;
    setRenaming(false);
    void run(async () => { await conn.call('session.rename', { id, title: next }); patch({ title: next }); });
  };
  const renameSheet = (
    <Sheet visible={renaming} onClose={() => setRenaming(false)} detent="medium" testID="rename-sheet" title={title}>
      <Input testID="rename-input" accessibilityLabel={W.renameLabel} value={name} maxLength={PHONE_REMOTE.titleMaxChars} autoFocus onChangeText={setName} returnKeyType="done" onSubmitEditing={save} />
      <View style={st.actions}>
        <Button label={W.cancel} onPress={() => setRenaming(false)} testID="rename-cancel" style={st.grow} />
        <Button variant="primary" label={W.renameSave} disabled={name.trim() === ''} onPress={save} testID="rename-save" style={st.grow} />
      </View>
    </Sheet>
  );
  return { actions, renameSheet };
}

/** The row of actions at the top of "This chat": a symbol and its word, side by side; at larger text they take more lines. */
export function ChatActionRow({ actions, onPick }: { actions: readonly ChatAction[]; onPick: (run: () => void) => void }) {
  const { c } = useTheme();
  // Above the normal text size a word is wider than an even share: each takes its own width and the row wraps.
  const large = useWindowDimensions().fontScale > 1;
  return (
    <View style={st.acts} testID="chat-menu">
      {actions.map((a) => {
        const ink = a.off !== undefined ? c['ink-3'] : a.danger ? c['danger-text'] : c.foreground;
        return (
          <Press key={a.id} label={a.label} {...(a.off !== undefined ? { hint: a.off } : {})} onPress={() => onPick(a.onPress)} testID={`chat-action-${a.id}`} hitSlop={0} style={[st.act, large && st.actLarge]}>
            <Icon name={a.icon} color={ink} size={SPACE.lg + SPACE.xs} />
            <T style={[TYPE.caption, { color: ink }]} numberOfLines={1}>{a.word}</T>
          </Press>
        );
      })}
    </View>
  );
}

const st = StyleSheet.create({
  actions: { flexDirection: 'row', gap: SPACE.sm },
  grow: { flex: 1 },
  acts: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm },
  act: { flexGrow: 1, flexBasis: 0, minWidth: HIT + SPACE.sm, minHeight: HIT + SPACE.md, alignItems: 'center', justifyContent: 'center', gap: SPACE.xs },
  actLarge: { flexBasis: 'auto' },
});
