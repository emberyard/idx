import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { chatMenuItems, detailsOf, has, lastAnswerText, type Connection } from '@idx/phone-core';
import { PHONE_CHAT_V2, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { RpcErrorCode } from '@idx/protocol/rpc';
import type { ChatResult, Message, Session } from '@idx/protocol/schemas';
import { copyText } from '../screens/ChatParts';
import { go, upsertSession, useApp } from '../store';
import { SPACE, TYPE, useTheme } from '../theme';
import { Button, Input, MenuSheet, Notice, Segmented, Sheet, T, Toast, type IconName, type MenuItem } from '../kit';

const W = PHONE_WEB.copy.chatMenu;
const D = PHONE_WEB.copy.details;
const ICON: Readonly<Record<string, IconName>> = { pin: 'pin', rename: 'rename', copyAnswer: 'copy', archive: 'archive', stop: 'stop' };

/** The Mac's own sentence when it sent one; the one plain line for an older Mac or anything else. Never a raw code. */
export const menuErrorWords = (e: unknown): string => {
  const code = (e as { code?: number } | null)?.code;
  if (code === PHONE_COMPAT.notSupportedCode || code === RpcErrorCode.MethodNotFound) return W.macOld;
  const m = e instanceof Error ? e.message : '';
  return m && m.length <= 140 ? m : W.failed;
};

export type ChatMenuOpen = 'menu' | 'rename' | 'details' | null;

/**
 * IDX-1592 (as the web phone app's chat menu): Pin, Rename, Copy last answer, Details, This chat, Archive / Bring back and, while it
 * works, Stop, with the Mac's own names (`CHAT_ACTIONS`, through phone-core `chatMenuItems`). Every call is one the phone may already make
 * (`PHONE_REMOTE.methods`); an older Mac dims Pin, Rename and Bring back with the reason. Nothing here deletes a chat or touches a file.
 */
export function ChatMenu({ id, conn, session, messages, online, open, onOpen, onSettings, onStopError }: {
  id: string; conn: Connection; session: Session | undefined; messages: readonly Message[]; online: boolean;
  open: ChatMenuOpen; onOpen: (v: ChatMenuOpen) => void; onSettings: () => void; onStopError: (m: string) => void;
}) {
  const compat = useApp((x) => x.compat);
  const { c } = useTheme();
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
  // Details (read only) and "This chat" (mode, model, limits) sit between the quick actions and Archive / Stop.
  const at = rows.findIndex((r) => r.id === 'archive');
  rows.splice(at < 0 ? rows.length : at, 0,
    { id: 'details', title: D.title, icon: 'info', testID: 'chat-menu-details', onPress: () => onOpen('details') },
    { id: 'settings', title: PHONE_CHAT_V2.copy.chatDetails, icon: 'model', testID: 'chat-menu-settings', onPress: onSettings });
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
      <DetailsSheet id={id} conn={conn} online={online} visible={open === 'details'} onClose={() => onOpen(null)} />
      {note ? <Toast note={note.text} variant={note.error ? 'error' : 'info'} testID="chat-menu-note" /> : null}
    </>
  );
}

type Tab = 'changed' | 'outputs';

/** IDX-1592: read-only. Reads `session.result` (with its detail), which the phone may already call; Open in Changes goes to the existing read-only diff. */
export function DetailsSheet({ id, conn, online, visible, onClose }: { id: string; conn: Connection; online: boolean; visible: boolean; onClose: () => void }) {
  const { c } = useTheme();
  const [tab, setTab] = useState<Tab>('changed');
  const [result, setResult] = useState<ChatResult | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!visible || !online) return undefined;
    let alive = true;
    setFailed(false);
    conn.call('session.result', { id, detail: true }).then((r) => { if (alive) setResult(r ?? null); }, () => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [conn, id, online, visible]);
  const v = detailsOf(result ?? null);
  const outputs = v.pictures.length + v.checks.length;
  return (
    <Sheet visible={visible} onClose={onClose} detent="medium" testID="details-sheet" label={D.title}>
      <View style={st.head}>
        <T style={[TYPE.headline, { color: c['foreground-strong'] }]} accessibilityRole="header">{D.title}</T>
        <T style={[TYPE.meta, { color: c['ink-3'] }]}>{D.readOnly}</T>
      </View>
      <Segmented<Tab> testID="details-tabs" value={tab} onChange={setTab} options={[{ id: 'changed', label: D.changed(v.files.length + v.hiddenFiles) }, { id: 'outputs', label: D.outputs(outputs) }]} />
      <View style={st.body}>
        {!online ? <Notice text={PHONE_WEB.copy.changes.offline} testID="details-offline" />
          : failed ? <Notice text={D.failed} variant="error" testID="details-failed" />
            : result === undefined ? <Notice text={D.loading} testID="details-loading" />
              : tab === 'changed' ? (
                v.files.length === 0 ? <T style={[TYPE.secondary, { color: c['ink-2'] }]} testID="details-empty">{D.noChanges}</T> : (
                  <View testID="details-files">
                    {v.files.map((f) => (
                      <View key={f.path} style={st.file} testID="details-file">
                        <T style={[TYPE.code, st.path, { color: c.foreground }]} numberOfLines={1} ellipsizeMode="head" cutOk>{f.path}</T>
                        <T style={[TYPE.code, { color: c['ink-2'] }]}>{`+${f.add} −${f.del}`}</T>
                      </View>
                    ))}
                    {v.hiddenFiles > 0 ? <T style={[TYPE.meta, { color: c['ink-3'] }]}>{D.moreOnMac(v.hiddenFiles)}</T> : null}
                  </View>
                )
              ) : outputs === 0 ? <T style={[TYPE.secondary, { color: c['ink-2'] }]} testID="details-empty">{D.noOutputs}</T> : (
                <View testID="details-outputs">
                  {v.pictures.length > 0 ? <T style={[TYPE.metaStrong, { color: c['ink-2'] }]}>{D.pictures}</T> : null}
                  {v.pictures.map((p) => <T key={p} style={[TYPE.code, { color: c.foreground }]} numberOfLines={1} ellipsizeMode="head" cutOk>{p}</T>)}
                  {v.checks.length > 0 ? <T style={[TYPE.metaStrong, { color: c['ink-2'] }]}>{D.checks}</T> : null}
                  {v.checks.map((k) => <T key={k.id} style={[TYPE.secondary, { color: k.ok === null ? c['ink-2'] : k.ok ? c.foreground : c['danger-text'] }]}>{`${k.ok === null ? '–' : k.ok ? '✓' : '✕'}  ${k.label}`}</T>)}
                </View>
              )}
      </View>
      {v.canOpenChanges && result ? (
        <Button variant="primary" label={D.openInChanges} onPress={() => { onClose(); go({ name: 'changes', id, summaryId: result.summaryId! }); }} testID="details-open-changes" />
      ) : <Button label={D.close} onPress={onClose} testID="details-close" />}
      <T style={[TYPE.meta, { color: c['ink-3'] }]} testID="details-mac-note">{D.macOnly}</T>
    </Sheet>
  );
}

const st = StyleSheet.create({
  actions: { flexDirection: 'row', gap: SPACE.sm },
  grow: { flex: 1 },
  head: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: SPACE.sm },
  body: { gap: SPACE.sm, minHeight: SPACE.xxl },
  file: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md, paddingVertical: SPACE.xs },
  path: { flex: 1 },
});
