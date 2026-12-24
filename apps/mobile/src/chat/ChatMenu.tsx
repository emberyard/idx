import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { chatMenuItems, has, lastAnswerText, type Connection } from '@idx/phone-core';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { RpcErrorCode } from '@idx/protocol/rpc';
import type { Message, Session } from '@idx/protocol/schemas';
import { laterFromInbox, wakeFromInbox } from '../net';
import { copyText } from '../screens/ChatParts';
import { upsertSession, useApp } from '../store';
import { SPACE, TYPE, useTheme } from '../theme';
import { Button, Input, MenuSheet, Sheet, T, Toast, type IconName, type MenuItem } from '../kit';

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

export type ChatMenuOpen = 'menu' | 'rename' | null;

/**
 * The chat's "..." menu: Pin, Rename, Copy last answer, Later (or Show now), Archive / Bring back and, while it works, Stop, with the Mac's own names (`CHAT_ACTIONS`, through phone-core `chatMenuItems`). Every call is one the phone may already make
 * (`PHONE_REMOTE.methods`); an older Mac dims Pin, Rename and Bring back with the reason. Nothing here deletes a chat or touches a file.
 */
export function ChatMenu({ id, conn, session, messages, online, open, onOpen, onStopError }: {
  id: string; conn: Connection; session: Session | undefined; messages: readonly Message[]; online: boolean;
  open: ChatMenuOpen; onOpen: (v: ChatMenuOpen) => void; onStopError: (m: string) => void;
}) {
  const compat = useApp((x) => x.compat);
  const { c } = useTheme();
  const snoozed = useApp((x) => x.snoozes.some((z) => z.sessionId === id));
  const [name, setName] = useState('');
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  useEffect(() => {
    if (!note || note.error) return undefined;
    const t = setTimeout(() => setNote(null), 2500);
    return () => clearTimeout(t);
  }, [note]);
  useEffect(() => { if (open === 'rename') setName(session?.title ?? ''); }, [open, session?.title]);
  if (!session) return null;
  const answer = lastAnswerText(messages);
  const items = chatMenuItems({
    pinned: session.pinned === true, archived: session.archived === true, working: online && session.status === 'working', hasAnswer: answer !== null,
    macSupports: has(compat, 'chat.menu'), macOldReason: W.macOld, noAnswerReason: W.noAnswer,
  });
  const patch = (x: Partial<Session>) => upsertSession({ ...(useApp.getState().sessions[id] ?? session), ...x });
  const run = async (what: () => Promise<void>) => { try { await what(); } catch (e) { setNote({ text: menuErrorWords(e), error: true }); } };
  const rows: MenuItem[] = [
    ...items.map((it): MenuItem => ({
      id: it.id, title: it.label, ...(it.disabled !== undefined ? { detail: it.disabled, disabled: true } : {}), ...(it.danger ? { destructive: true } : {}), testID: `chat-menu-${it.id}`,
      ...(ICON[it.id] ? { icon: ICON[it.id]! } : {}),
      onPress: () => {
        if (it.id === 'rename') { onOpen('rename'); return; }
        if (it.id === 'copyAnswer') { if (answer === null) { setNote({ text: W.noAnswer, error: true }); return; } void copyText(answer).then(() => setNote({ text: W.copied, error: false }), () => setNote({ text: W.failed, error: true })); return; }
        if (it.id === 'pin') { const pinned = session.pinned !== true; void run(async () => { await conn.call('session.setPinned', { id, pinned }); patch({ pinned }); }); return; }
        if (it.id === 'archive') {
          if (session.archived === true) void run(async () => { await conn.call('session.unarchive', { id }); patch({ archived: false }); });
          else void run(async () => { await conn.call('session.archive', { id }); patch({ archived: true, status: 'idle' }); setNote({ text: W.archivedNote, error: false }); });
          return;
        }
        void conn.call('session.interrupt', { id }).catch((e: unknown) => onStopError(e instanceof Error ? e.message : String(e)));
      },
    })),
  ];
  // Later: hidden until it replies. The same two calls the Inbox makes.
  if (session.archived !== true) {
    const later = (): void => {
      if (snoozed) { void wakeFromInbox(conn, id).then((ok) => { if (!ok) setNote({ text: W.failed, error: true }); }); return; }
      void run(async () => { await laterFromInbox(conn, id); setNote({ text: PHONE_NATIVE.chat.movedLater, error: false }); });
    };
    rows.splice(rows.findIndex((r) => r.id === 'archive'), 0, { id: 'later', title: snoozed ? L.back : L.action, icon: 'later', testID: 'chat-menu-later', onPress: later });
  }
  const title = items.find((i) => i.id === 'rename')?.label ?? W.open;
  const save = () => {
    const next = name.trim();
    if (!next || next.length > PHONE_REMOTE.titleMaxChars) return;
    onOpen(null);
    void run(async () => { await conn.call('session.rename', { id, title: next }); patch({ title: next }); });
  };
  return (
    <>
      <MenuSheet visible={open === 'menu'} onClose={() => onOpen(null)} title={W.open} items={rows} testID="chat-menu" />
      <Sheet visible={open === 'rename'} onClose={() => onOpen(null)} detent="medium" testID="rename-sheet" label={title}>
        <T style={[TYPE.headline, { color: c['foreground-strong'] }]} accessibilityRole="header">{title}</T>
        <Input testID="rename-input" accessibilityLabel={W.renameLabel} value={name} maxLength={PHONE_REMOTE.titleMaxChars} autoFocus onChangeText={setName} returnKeyType="done" onSubmitEditing={save} />
        <View style={st.actions}>
          <Button label={W.cancel} onPress={() => onOpen(null)} testID="rename-cancel" style={st.grow} />
          <Button variant="primary" label={W.renameSave} disabled={name.trim() === ''} onPress={save} testID="rename-save" style={st.grow} />
        </View>
      </Sheet>
      {note ? <Toast note={note.text} variant={note.error ? 'error' : 'info'} testID="chat-menu-note" /> : null}
    </>
  );
}

const st = StyleSheet.create({
  actions: { flexDirection: 'row', gap: SPACE.sm },
  grow: { flex: 1 },
});
