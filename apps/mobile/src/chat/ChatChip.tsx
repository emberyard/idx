import { createContext, useContext, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { everyChatOn } from '@idx/phone-core';
import { GLOSSARY } from '@idx/protocol/config';
import { CHAT_LINK } from '@idx/protocol/config-chat-links';
import type { Session } from '@idx/protocol/schemas';
import { CliMark, T } from '../kit';
import { go, useApp } from '../store';
import { RADIUS, SPACE, useTheme } from '../theme';

/** IDX-1884: how a chip looks up a chat the phone's list does not hold (set by the chat screen; absent = it is not looked up). */
export const ChatLookupCtx = createContext<{ key: object; all: () => Promise<Session[]> } | null>(null);

/**
 * IDX-1884: a chat named in a message, as one chip inside the text: the agent's mark and the chat's current name. A press opens it. A chat
 * the Mac does not have shows the link's own name, dimmed; a press says why. A lone id of no known chat stays as written.
 */
export function ChatChip({ id, label, raw, bare }: { id: string; label: string | null; raw: string; bare: boolean }) {
  const { c } = useTheme();
  const lookup = useContext(ChatLookupCtx);
  const known = useApp((x) => x.sessions[id]);
  const [looked, setLooked] = useState<Session | null | undefined>(undefined);
  const [why, setWhy] = useState(false);
  useEffect(() => {
    if (known || !lookup) return undefined;
    let live = true;
    void everyChatOn(lookup.key, lookup.all).then((all) => { if (live && all) setLooked(all.find((x) => x.id === id) ?? null); });
    return () => { live = false; };
  }, [lookup, id, known]);
  const chat = known ?? looked;
  if (bare && !chat) return <T>{raw}</T>;
  const missing = chat === null;
  const name = chat ? chat.title || GLOSSARY.newChat : label ?? CHAT_LINK.copy.fallbackText;
  return (
    <T testID="chat-chip" accessibilityRole="link" accessibilityLabel={name} {...(missing ? { accessibilityHint: CHAT_LINK.copy.missing } : {})}
      style={[st.chip, { backgroundColor: c.well, color: missing ? c['muted-foreground'] : c['foreground-strong'] }]}
      onPress={() => { if (missing) setWhy((v) => !v); else go({ name: 'chat', id }); }}>
      {chat ? <View style={st.mark}><CliMark kind={chat.kind} /></View> : null}
      {` ${name} `}
      {why ? <T style={{ color: c['muted-foreground'] }}>{`${CHAT_LINK.copy.missing} `}</T> : null}
    </T>
  );
}

const st = StyleSheet.create({
  chip: { borderRadius: RADIUS.code },
  mark: { paddingLeft: SPACE.xs },
});
