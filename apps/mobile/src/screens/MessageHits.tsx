import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { Connection } from '@idx/phone-core';
import { GLOSSARY } from '@idx/protocol/config';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import type { SessionSearchHit } from '@idx/protocol/schemas';
import { searchMessages, type MessageSearch } from '../net';
import { go, useApp } from '../store';
import { SPACE, TYPE, useTheme } from '../theme';
import { ago } from '../ui';
import { Row, T } from '../kit';

const W = PHONE_V2.copy.search;
/** Fewest typed letters before the Mac is asked (the same line the hint says). */
const MIN_CHARS = 2;
/** Lines of the text that matched. */
const SNIPPET_LINES = 3;

/** Hits worth a row: a chat message of an IDX chat (not memory, output files, past or outside chats), one per chat, newest first as the Mac sent them. */
export function chatHits(hits: readonly SessionSearchHit[]): SessionSearchHit[] {
  const seen = new Set<string>();
  const out: SessionSearchHit[] = [];
  for (const h of hits) {
    if (h.outside || h.past || (h.source && h.source !== 'chat') || seen.has(h.sessionId)) continue;
    seen.add(h.sessionId);
    out.push(h);
  }
  return out;
}

/** IDX-1817 N11: message-text search on the Inbox, asked of the Mac (`session.search`) after a short pause. Titles still match on the phone. */
export function MessageHits({ conn, query }: { conn?: Connection | undefined; query: string }) {
  const { c } = useTheme();
  const online = useApp((x) => x.conn === 'online');
  const sessions = useApp((x) => x.sessions);
  const q = query.trim();
  const [res, setRes] = useState<{ q: string; r: MessageSearch } | null>(null);
  useEffect(() => {
    if (!conn || !online || q.length < MIN_CHARS) { setRes(null); return; }
    let live = true;
    const t = setTimeout(() => { void searchMessages(conn, q).then((r) => { if (live) setRes({ q, r }); }); }, PHONE_V2.search.debounceMs);
    return () => { live = false; clearTimeout(t); };
  }, [conn, online, q]);
  if (q.length < MIN_CHARS) return null;
  const done = res && res.q === q ? res.r : null;
  const rows = done?.ok ? chatHits(done.hits).filter((h) => sessions[h.sessionId]) : [];
  const note = !done ? W.searching : !done.ok ? W.failed : done.index === 'off' ? W.indexOff : done.index === 'building' ? W.indexBuilding : null;
  return (
    <View style={st.wrap} testID="message-hits">
      {rows.length > 0 ? <T style={[TYPE.section, st.head, { color: c['ink-2'] }]} accessibilityRole="header">{W.messagesCount(rows.length)}</T> : null}
      {rows.map((h) => (
        <Row key={h.sessionId} onPress={() => go({ name: 'chat', id: h.sessionId })} testID={`hit-${h.sessionId}`} kind={sessions[h.sessionId]!.kind} title={sessions[h.sessionId]!.title || h.title || GLOSSARY.newChat} age={ago(h.ts)} detail={h.snippet} detailMark={q} detailLines={SNIPPET_LINES} />
      ))}
      {note ? <T style={[TYPE.meta, st.note, { color: c['ink-3'] }]} testID="message-hits-note">{note}</T> : null}
      {done?.ok && rows.length === 0 && !note ? <T style={[TYPE.meta, st.note, { color: c['ink-3'] }]} testID="message-hits-none">{W.none}</T> : null}
    </View>
  );
}

const st = StyleSheet.create({
  wrap: { paddingTop: SPACE.md },
  head: { paddingHorizontal: SPACE.lg, paddingVertical: SPACE.md },
  note: { paddingHorizontal: SPACE.lg, paddingVertical: SPACE.md },
});
