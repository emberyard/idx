import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { RpcErrorCode } from '@idx/protocol/rpc';
import type { Message, Session } from '@idx/protocol/schemas';
import { chatMenuItems, lastAnswerText, type ChatMenuId } from '@idx/phone-core';
import { useConn } from '../app';
import { upsertSession, usePhone } from '../store';
import { useV2 } from '../v2';
import { Icon } from './icons';
import { Button, IconButton, Input, RowButton, Sheet, SheetActions, Toast } from '../kit';
import { DetailsSheet } from './DetailsSheet';

const W = PHONE_WEB.copy.chatMenu;

const errorWords = (e: unknown): string => {
  const code = (e as { code?: number } | null)?.code;
  if (code === PHONE_COMPAT.notSupportedCode || code === RpcErrorCode.MethodNotFound) return W.macOld;
  const m = e instanceof Error ? e.message : '';
  return m && m.length <= 140 ? m : W.failed;
};

/**
 * IDX-1592 (phone mock area 3): one ⋯ in the chat header, with the Mac's own chat-action names. Every call is one the Mac's phone gateway allows
 * (`PHONE_REMOTE.methods`); Archive and Bring back are the Mac's own hide and restore, nothing here deletes a chat or touches a file.
 * Also holds the Details button (area 5), so the header takes one `action` node.
 */
export function ChatHeaderActions({ id, session, messages, online }: { id: string; session: Session | undefined; messages: readonly Message[]; online: boolean }) {
  const conn = useConn();
  const menuOk = useV2((v) => v.menu);
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [details, setDetails] = useState(false);
  const [name, setName] = useState('');
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  // Capture harness only: `?open=menu|details` opens a sheet for a picture; a normal visit never reads it.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('open');
    if (q === 'menu') setOpen(true); else if (q === 'details') setDetails(true);
  }, []);
  useEffect(() => {
    if (!note || note.error) return undefined;
    const t = setTimeout(() => setNote(null), 2500);
    return () => clearTimeout(t);
  }, [note]);
  if (!session) return null;
  const answer = lastAnswerText(messages);
  const items = chatMenuItems({
    pinned: session.pinned === true, archived: session.archived === true, working: online && session.status === 'working', hasAnswer: answer !== null,
    macSupports: menuOk !== false, macOldReason: W.macOld, noAnswerReason: W.noAnswer,
  });
  const patch = (x: Partial<Session>) => upsertSession({ ...(usePhone.getState().sessions[id] ?? session), ...x });
  const run = async (what: () => Promise<void>) => {
    setBusy(true);
    try { await what(); } catch (e) { setNote({ text: errorWords(e), error: true }); } finally { setBusy(false); }
  };
  const choose = (item: ChatMenuId) => {
    if (item === 'rename') { setOpen(false); setName(session.title ?? ''); setRenaming(true); return; }
    setOpen(false);
    if (item === 'copyAnswer') {
      if (answer === null || typeof navigator === 'undefined' || !navigator.clipboard) { setNote({ text: W.noAnswer, error: true }); return; }
      void navigator.clipboard.writeText(answer).then(() => setNote({ text: W.copied, error: false }), () => setNote({ text: W.failed, error: true }));
    } else if (item === 'pin') {
      const pinned = session.pinned !== true;
      void run(async () => { await conn.call('session.setPinned', { id, pinned }); patch({ pinned }); });
    } else if (item === 'archive') {
      if (session.archived === true) void run(async () => { await conn.call('session.unarchive', { id }); patch({ archived: false }); });
      else void run(async () => { await conn.call('session.archive', { id }); patch({ archived: true, status: 'idle' }); setNote({ text: W.archivedNote, error: false }); });
    } else if (item === 'stop') {
      void run(async () => { await conn.call('session.interrupt', { id }); });
    }
  };
  const save = () => {
    const title = name.trim();
    if (!title || title.length > PHONE_REMOTE.titleMaxChars) return;
    setRenaming(false);
    void run(async () => { await conn.call('session.rename', { id, title }); patch({ title }); });
  };
  // The sheets leave the header (it is a fixed bar; a fixed sheet inside it would be placed against the bar, not the screen).
  return (
    <>
      <IconButton variant="ghost" aria-label={PHONE_WEB.copy.details.open} data-testid="details-open" onClick={() => setDetails(true)}><Icon name="info" /></IconButton>
      <IconButton variant="ghost" aria-label={W.open} aria-haspopup="menu" data-testid="chat-menu-open" disabled={busy} onClick={() => setOpen(true)}><Icon name="more" /></IconButton>
      {createPortal(<>
      {open ? (
        <Sheet variant="action" group onClose={() => setOpen(false)} aria-labelledby="chat-menu-title" data-testid="chat-menu">
          <span className="pick-label" id="chat-menu-title" data-sheet-title>{W.open}</span>
          {items.map((it) => (
            <RowButton key={it.id} variant="selectable" className="choice-mode" data-testid={`chat-menu-${it.id}`} disabled={it.disabled !== undefined} onClick={() => choose(it.id)}>
              <span className="choice-copy"><span className={it.danger ? 'word-danger' : undefined}>{it.label}</span>{it.disabled ? <small>{it.disabled}</small> : null}</span>
            </RowButton>
          ))}
        </Sheet>
      ) : null}
      {renaming ? (
        <Sheet variant="tall" asks={false} onClose={() => setRenaming(false)} aria-labelledby="rename-title" data-testid="rename-sheet">
          <h2 id="rename-title">{items.find((i) => i.id === 'rename')?.label}</h2>
          <Input aria-label={W.renameLabel} data-testid="rename-input" value={name} maxLength={PHONE_REMOTE.titleMaxChars} autoFocus
            onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') save(); }} />
          <SheetActions>
            <Button onClick={() => setRenaming(false)}>{W.cancel}</Button>
            <Button variant="primary" data-testid="rename-save" disabled={name.trim() === ''} onClick={save}>{W.renameSave}</Button>
          </SheetActions>
        </Sheet>
      ) : null}
      {details ? <DetailsSheet id={id} online={online} onClose={() => setDetails(false)} /> : null}
      {note ? <Toast variant={note.error ? 'error' : 'info'} data-testid="chat-menu-note">{note.text}</Toast> : null}
      </>, document.body)}
    </>
  );
}
