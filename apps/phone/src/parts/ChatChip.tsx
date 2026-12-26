import { useContext, useEffect, useState } from 'react';
import { everyChatOn } from '@idx/phone-core';
import { GLOSSARY } from '@idx/protocol/config';
import { CHAT_LINK } from '@idx/protocol/config-chat-links';
import type { Session } from '@idx/protocol/schemas';
import { ConnContext, go } from '../app';
import { BareButton } from '../kit';
import { usePhone } from '../store';
import { CliMark } from './ui';

/**
 * IDX-1884: a chat named in a message, as one chip: the agent's mark and the chat's current name. A tap opens it. A chat the Mac does
 * not have shows the link's own name, dimmed; a tap says why. A lone id of no known chat stays as written.
 */
export function ChatChip({ id, label, raw, bare }: { id: string; label: string | null; raw: string; bare: boolean }) {
  const conn = useContext(ConnContext);
  const known = usePhone((s) => s.sessions[id]);
  const [looked, setLooked] = useState<Session | null | undefined>(undefined);
  const [why, setWhy] = useState(false);
  useEffect(() => {
    if (known || !conn) return undefined;
    let live = true;
    void everyChatOn(conn, () => conn.call('session.list', { includeArchived: true })).then((all) => { if (live && all) setLooked(all.find((x) => x.id === id) ?? null); });
    return () => { live = false; };
  }, [conn, id, known]);
  const chat = known ?? looked;
  if (bare && !chat) return <>{raw}</>;
  const missing = chat === null;
  const name = chat ? chat.title || GLOSSARY.newChat : label ?? CHAT_LINK.copy.fallbackText;
  return (
    <>
      <BareButton className={`chat-chip${missing ? ' chat-chip-missing' : ''}`} data-testid="chat-chip" data-chat-link={id} data-chat-missing={missing || undefined}
        title={missing ? CHAT_LINK.copy.missing : name} onClick={(e) => { e.stopPropagation(); if (missing) setWhy((v) => !v); else go({ name: 'chat', id }); }}>
        {chat ? <CliMark session={chat} /> : null}
        <span className="chat-chip-name">{name}</span>
      </BareButton>
      {why ? <span className="msg-meta" role="status"> {CHAT_LINK.copy.missing}</span> : null}
    </>
  );
}
