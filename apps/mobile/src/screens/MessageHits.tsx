import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { Connection } from '@idx/phone-core';
import { GLOSSARY, SEARCH } from '@idx/protocol/config';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import type { Session, SessionSearchHit } from '@idx/protocol/schemas';
import { searchMessages, type MessageSearch } from '../net';
import { go, useApp } from '../store';
import { SPACE, TYPE, useTheme } from '../theme';
import { ago } from '../ui';
import { Row, T } from '../kit';
import { useMarks } from './chatMarks';

const W = PHONE_V2.copy.search;
/** Fewest typed letters before the Mac is asked (the same line the hint says). */
const MIN_CHARS = 2;
/** Lines of the text that matched. */
const SNIPPET_LINES = 3;

/** Hits worth a row: one per chat, newest first as the Mac sent them (a line he can open wins over one from an older conversation). Chats started outside IDX are not listed here. */
export function chatHits(hits: readonly SessionSearchHit[]): SessionSearchHit[] {
  const seen = new Map<string, SessionSearchHit>();
  for (const h of hits) {
    const had = seen.get(h.sessionId);
    if (!h.outside && (!had || (had.past && !h.past))) seen.set(h.sessionId, h);
  }
  return [...seen.values()];
}

/** IDX-1817 N11: message-text search on Chats, asked of the Mac (`session.search`) after a short pause. Titles still match on the phone; a chat listed by name (`named`) still gets its hit, which opens at that message. */
export function MessageHits({ conn, query, named = false }: { conn?: Connection | undefined; query: string; named?: boolean }) {
  const { c } = useTheme();
  const online = useApp((x) => x.conn === 'online');
  const sessions = useApp((x) => x.sessions);
  const q = query.trim();
  const mark = useMarks();
  const [res, setRes] = useState<{ q: string; r: MessageSearch } | null>(null);
  useEffect(() => {
    if (!conn || !online || q.length < MIN_CHARS) { setRes(null); return; }
    let live = true;
    const t = setTimeout(() => { void searchMessages(conn, q).then((r) => { if (live) setRes({ q, r }); }); }, PHONE_V2.search.debounceMs);
    return () => { live = false; clearTimeout(t); };
  }, [conn, online, q]);
  const done = res && res.q === q ? res.r : null;
  const rows = done?.ok ? chatHits(done.hits) : [];
  // Ticket 1920: a hit in a chat the list does not hold is in an archived one: the Mac is asked for those once.
  const [others, setOthers] = useState<Readonly<Record<string, Session>>>({});
  const missing = rows.some((h) => !h.past && !sessions[h.sessionId] && !others[h.sessionId]);
  useEffect(() => {
    if (!conn || !missing) return undefined;
    let live = true;
    void conn.call('session.list', { includeArchived: true }).then((all) => { if (live) setOthers(Object.fromEntries(all.map((x) => [x.id, x]))); }, () => undefined);
    return () => { live = false; };
  }, [conn, missing]);
  if (q.length < MIN_CHARS) return null;
  const shownRows = rows.filter((h) => h.past || sessions[h.sessionId] || others[h.sessionId]);
  const note = !online ? W.failed : !done ? W.searching : !done.ok ? W.failed : done.index === 'off' ? W.indexOff : done.index === 'building' ? W.indexBuilding : null;
  return (
    <View style={st.wrap} testID="message-hits">
      {shownRows.length > 0 ? <T style={[TYPE.section, st.head, { color: c['ink-2'] }]} accessibilityRole="header">{W.messagesCount(shownRows.length)}</T> : null}
      {shownRows.map((h) => {
        const chat = sessions[h.sessionId] ?? others[h.sessionId];
        const label = h.past ? W.hitKind.past : h.source === 'memory' ? W.hitKind.memory : h.source === 'output' ? W.hitKind.output : chat?.archived ? W.hitKind.archived : null;
        const prefix = [h.close ? SEARCH.copy.closeMatch : null, label].filter(Boolean).map((w) => `${w} \u00b7 `).join('');
        // Only a line of a chat has a place to open at.
        // A hit on the chat's summary row is no message, so it has no place either.
        const at = (h.source && h.source !== 'chat') || h.messageId.startsWith('smart:') ? {} : { at: { id: h.messageId, ts: h.ts } };
        return <Row key={`${h.sessionId}:${h.messageId}`} {...(h.past ? {} : { onPress: () => go({ name: 'chat', id: h.sessionId, ...at }) })} testID={`hit-${h.sessionId}`} {...(chat ? { kind: chat.kind, detailTone: mark(chat).detailTone } : {})} title={chat?.title || h.title || GLOSSARY.newChat} age={ago(h.ts)} detail={`${prefix}${h.snippet}`} detailMark={q} detailLines={SNIPPET_LINES} />;
      })}
      {note ? <T style={[TYPE.meta, st.note, { color: c['ink-3'] }]} testID="message-hits-note">{note}</T> : null}
      {done?.ok && shownRows.length === 0 && !named && !note ? <T style={[TYPE.meta, st.note, { color: c['ink-3'] }]} testID="message-hits-none">{W.none}</T> : null}
    </View>
  );
}

const st = StyleSheet.create({
  wrap: { paddingTop: SPACE.md },
  head: { paddingHorizontal: SPACE.lg, paddingVertical: SPACE.md },
  note: { paddingHorizontal: SPACE.lg, paddingVertical: SPACE.md },
});
