import { useEffect, useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { lastActive, type Connection } from '@idx/phone-core';
import { CLI_MARK, GLOSSARY, SEARCH } from '@idx/protocol/config';
import { PHONE_INBOX } from '@idx/protocol/config-phone-inbox';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_GRID } from '@idx/tokens';
import type { Session, SessionSearchHit } from '@idx/protocol/schemas';
import { searchMessages, type MessageSearch } from '../net';
import { go, useApp } from '../store';
import { SPACE, TYPE, useTheme } from '../theme';
import { Row, T, cliName, hitText, type MenuItem } from '../kit';
import { ListHead } from '../RootHead';
import { rowAge } from '../workList';
import { warmChat } from '../chatLoad';
import { Swipe } from '../Swipe';
import { useMarks, type Mark } from './chatMarks';

const W = PHONE_V2.copy.search;
/** Fewest typed letters before the Mac is asked (the same line the hint says). */
const MIN_CHARS = 2;
/** Letters kept before the match when the start of a line is cut: few enough that a large-text line still reaches it. */
const LEAD_CHARS = 16;
/** A letter's usual width as a share of the text size, taken wide so a match is never pushed off the line. */
const LETTER_EM = 0.55;
/** A snippet as one run of words (a line break would end a one-line row before the match), cut at its start only when the match would not fit in `room` letters. */
const around = (text: string, q: string, room: number): string => {
  const flat = text.replace(/\s+/g, ' ');
  const at = flat.toLowerCase().indexOf(q.toLowerCase());
  return at > LEAD_CHARS && at + q.length > room ? `\u2026${flat.slice(at - LEAD_CHARS)}` : flat;
};

/** Hits worth a row: one per chat, newest first as the Mac sent them (a line he can open wins over one from an older conversation). Chats started outside IDX are not listed here. */
export function chatHits(hits: readonly SessionSearchHit[]): SessionSearchHit[] {
  const seen = new Map<string, SessionSearchHit>();
  for (const h of hits) {
    const had = seen.get(h.sessionId);
    if (!h.outside && (!had || (had.past && !h.past))) seen.set(h.sessionId, h);
  }
  return [...seen.values()];
}

/**
 * IDX-1817 N11, ticket 2037: the chats a search finds, one row each: those whose name matches (`named`) and those whose message text does, asked of the
 * Mac (`session.search`) after a short pause. A row with a message hit shows that line and opens at it; holding it still opens the chat at its end.
 * A chat that can be acted on keeps what its row does on every list (`actions`: swipe, hold menu).
 */
export function MessageHits({ conn, query, named = [], actions, hidden }: {
  conn?: Connection | undefined; query: string; named?: readonly Session[];
  actions?: (x: Session, tone: Mark['detailTone']) => { menu: MenuItem[]; swipe: { word: string; run: () => void } | undefined };
  /** Archived a moment ago, Undo still running. */
  hidden?: (id: string) => boolean;
}) {
  const { c } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const large = fontScale >= PHONE_INBOX.stackScale;
  const fits = Math.floor((width - PHONE_GRID.text - PHONE_GRID.edge) / (TYPE.meta.fontSize! * fontScale * LETTER_EM));
  const online = useApp((x) => x.conn === 'online');
  const sessions = useApp((x) => x.sessions);
  const projects = useApp((x) => x.projects);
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
  const rows = q.length >= MIN_CHARS && done?.ok ? chatHits(done.hits) : [];
  // Ticket 1920: a hit in a chat the list does not hold is in an archived one: the Mac is asked for those once.
  const [others, setOthers] = useState<Readonly<Record<string, Session>>>({});
  const missing = rows.some((h) => !h.past && !sessions[h.sessionId] && !others[h.sessionId]);
  useEffect(() => {
    if (!conn || !missing) return undefined;
    let live = true;
    void conn.call('session.list', { includeArchived: true }).then((all) => { if (live) setOthers(Object.fromEntries(all.map((x) => [x.id, x]))); }, () => undefined);
    return () => { live = false; };
  }, [conn, missing]);
  const hits = rows.filter((h) => h.past || sessions[h.sessionId] || others[h.sessionId]);
  const byChat = new Map(hits.map((h) => [h.sessionId, h]));
  // Names first, in their own order, so nothing already on screen moves when the Mac answers.
  const list: ReadonlyArray<{ id: string; chat: Session | undefined; hit: SessionSearchHit | undefined }> = [
    ...named.map((x) => ({ id: x.id, chat: x, hit: byChat.get(x.id) })),
    ...hits.filter((h) => !named.some((x) => x.id === h.sessionId)).map((h) => ({ id: h.sessionId, chat: sessions[h.sessionId] ?? others[h.sessionId], hit: h })),
  ].filter((r) => !hidden?.(r.id));
  const note = q.length < MIN_CHARS ? null : !online ? W.failed : !done ? W.searching : !done.ok ? W.failed : done.index === 'off' ? W.indexOff : done.index === 'building' ? W.indexBuilding : null;
  if (q.length < MIN_CHARS && named.length === 0) return null;
  return (
    <View testID="message-hits">
      {list.length > 0 ? <ListHead title={W.chatsAndMessages} count={list.length} /> : null}
      {list.map(({ id, chat, hit: h }) => {
        const m = chat ? mark(chat) : {};
        const project = chat ? projects.find((p) => p.id === chat.projectId) : undefined;
        const label = !h ? null : h.past ? W.hitKind.past : h.source === 'memory' ? W.hitKind.memory : h.source === 'output' ? W.hitKind.output : chat?.archived ? W.hitKind.archived : null;
        const prefix = h ? [h.close ? SEARCH.copy.closeMatch : null, label].filter(Boolean).map((w) => `${w} \u00b7 `).join('') : '';
        // Only a line of a chat has a place to open at.
        // A hit on the chat's summary row is no message, so it has no place either.
        const at = !h || (h.source && h.source !== 'chat') || h.messageId.startsWith('smart:') ? {} : { at: { id: h.messageId, ts: h.ts } };
        // Large text or a label before the line takes its room: the short lead there.
        const snippet = h ? around(h.snippet, q, large || prefix ? 0 : fits) : '';
        // What tells the hit is never cut away: more lines where the label or large text takes the first.
        const line = h ? <T style={[TYPE.meta, { color: c['ink-2'] }]} numberOfLines={large ? 3 : prefix ? 2 : 1} cutOk>{prefix}{hitText(snippet, q, c['attn-surface'])}</T> : undefined;
        const title = chat?.title || h?.title || GLOSSARY.newChat;
        // A chat found by its name says when it last did something, as on every list; one found only by a line says when that was said.
        const age = rowAge(chat && (!h || named.some((x) => x.id === id)) ? lastActive(chat) : h!.ts);
        const testID = h ? `hit-${id}` : `chat-${id}`;
        const open = h?.past ? {} : { onPress: () => go({ name: 'chat', id, ...at }), onPressIn: () => warmChat(id) };
        if (!chat) return <Row key={id} {...open} testID={testID} title={title} titleMark={q} age={age} detail={`${prefix}${snippet}`} detailMark={q} detailLines={3} />;
        const place = project && !project.quick ? project.name : GLOSSARY.noProject;
        const agent = chat.kind === CLI_MARK.fallbackDefault ? null : cliName(chat.kind);
        const a = chat.archived || h?.past ? undefined : actions?.(chat, m.detailTone);
        return (
          <Swipe key={id} left={a?.swipe}>
            <Row {...open} testID={testID} kind={chat.kind} title={title} titleMark={q} age={age} detail={m.detail} detailTone={m.detailTone} eyebrow={place} line={line}
              pinned={!m.detail && chat.pinned} {...(a ? { menu: a.menu } : {})} accessibilityLabel={[title, m.detail, h ? `${prefix}${snippet}` : null, place, age, agent].filter(Boolean).join(', ')} />
          </Swipe>
        );
      })}
      {note ? <T style={[TYPE.meta, st.note, { color: c['ink-3'] }]} testID="message-hits-note">{note}</T> : null}
      {done?.ok && list.length === 0 && !note ? <T style={[TYPE.meta, st.note, { color: c['ink-3'] }]} testID="message-hits-none">{W.none}</T> : null}
    </View>
  );
}

const st = StyleSheet.create({
  note: { paddingLeft: PHONE_GRID.text, paddingRight: PHONE_GRID.edge, paddingVertical: SPACE.md },
});
