import { memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { has, lastActive, browseOf, inProject, needsYou, projectRows, searchLocal, tellApart, unreadIds, workingChats, type BrowseLists, type Connection, type ProjectRow } from '@idx/phone-core';
import { ATTENTION_STATE, CLI_MARK, GLOSSARY, CHAT_ACTIONS } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import type { Project, Session } from '@idx/protocol/schemas';
import { useNeedsFacts } from '../attention';
import { pairAgain } from '../cache';
import { menuErrorWords } from '../chat/ChatMenu';
import { useNoteFades, useTidy } from '../chatTidy';
import { warmChat } from '../chatLoad';
import { cliName, EmptyState, Icon, MacCard, MetaPath, Row, Section, Skeleton, T, Toast, type MenuItem } from '../kit';
import { attentionMark, loadCards, loadHome } from '../net';
import { openNewChat } from '../newChatOpen';
import { NewChatDock, useDockRoom } from '../NewChatDock';
import { useProbe } from '../probe';
import { useReview } from '../review';
import { PendingAllowToast, UndoToast } from '../safeAllow';
import { go, upsertSession, useApp } from '../store';
import { Swipe } from '../Swipe';
import { TabBar } from '../TabBar';
import { SPACE, TYPE, useTheme } from '../theme';
import { Screen, ago, useKeyboardHeight } from '../ui';
import { undoHidden, useAside } from '../workList';
import { MessageHits } from './MessageHits';
import { LaterFold } from './PutAway';
import { MacLine } from './Work';

const P = PHONE_V2.copy.projects;
const V = PHONE_V2.copy.chats;
const I = PHONE_NATIVE.inbox;

/**
 * The order held while he looks: an agent at work never moves a row under him. It is taken again when the page comes to the front and when
 * the lists are read from the Mac. A row that is gone leaves; nothing is added until then, except a chat he brought back himself with
 * Show now (`back`), which goes to its place and moves no other row against another.
 */
function useStill(ids: readonly string[], at: string, back: ReadonlySet<string>): readonly string[] {
  const held = useRef<{ at: string; ids: readonly string[] } | null>(null);
  if (!held.current || held.current.at !== at || held.current.ids.length === 0) held.current = { at, ids };
  else {
    const have = held.current.ids;
    const add = ids.filter((id) => back.has(id) && !have.includes(id));
    if (add.length > 0) {
      const next = [...have];
      for (const id of add) {
        const after = ids.slice(ids.indexOf(id) + 1).find((x) => next.includes(x));
        next.splice(after === undefined ? next.length : next.indexOf(after), 0, id);
      }
      held.current = { at, ids: next };
    }
  }
  return held.current.ids;
}

/** The chats he brought back with Show now while this page stood. */
function useBroughtBack(): [ReadonlySet<string>, (id: string) => void] {
  const [back, setBack] = useState<ReadonlySet<string>>(() => new Set());
  return [back, useCallback((id: string) => setBack((was) => new Set(was).add(id)), [])];
}

/** A chat's one mark: it waits for him, it works, or it answered and he has not looked. */
function useMarks(): (x: Session) => { detail?: string; detailTone?: 'needs' | 'running' | 'new' } {
  const sessions = useApp((x) => x.sessions);
  const attention = useApp((x) => x.attention);
  const projects = useApp((x) => x.projects);
  const snoozes = useApp((x) => x.snoozes);
  const links = useReview((x) => x.links);
  const facts = useNeedsFacts();
  return useMemo(() => {
    const state = { sessions, attention, projects, snoozes };
    const needs = new Set(needsYou(state, facts).map((r) => r.session.id));
    const working = new Set(workingChats(state, links).map((r) => r.session.id));
    const unread = unreadIds(state);
    return (x) => (needs.has(x.id) ? { detail: ATTENTION_STATE.states.needs_you.word, detailTone: 'needs' }
      : working.has(x.id) || x.status === 'working' ? { detail: ATTENTION_STATE.states.running.word, detailTone: 'running' }
        : unread.has(x.id) ? { detail: ATTENTION_STATE.states.new_reply.word, detailTone: 'new' } : {});
  }, [sessions, attention, projects, snoozes, links, facts]);
}

/** The chats to browse and the ones put off for later (`browseOf`). */
function useBrowse(): BrowseLists {
  const sessions = useApp((x) => x.sessions);
  const attention = useApp((x) => x.attention);
  const projects = useApp((x) => x.projects);
  const snoozes = useApp((x) => x.snoozes);
  const links = useReview((x) => x.links);
  const facts = useNeedsFacts();
  return useMemo(() => browseOf({ sessions, attention, projects, snoozes }, links, facts), [sessions, attention, projects, snoozes, links, facts]);
}

/** Out of the lists while its Undo runs and until the Mac has it (as in the Inbox). */
function useHidden(): (id: string) => boolean {
  const gone = useAside((x) => x.gone);
  const attention = useApp((x) => x.attention);
  return (id) => gone[id] !== undefined && gone[id].mark === attentionMark(attention, id);
}

interface RowActions { menu: MenuItem[]; swipe: { word: string; run: () => void } | undefined }
/** What a row asks of the page. One object for the page's life, so a row is drawn again only when its own chat changes. */
interface RowActs { pin: (x: Session, pinned: boolean) => void; later: (id: string) => void; archive: (id: string) => void }
interface RowCtx { acts: RowActs | undefined; online: boolean; /** Why this Mac cannot pin, when it is too old. */ old: string | undefined }

/**
 * Ticket 2010: what a chat in a list can do without opening it: only what its own menu already does (Pin, Later, Archive with Undo).
 * Swipe left is Later, as in the Inbox. A chat that waits for him is never put off: it would not leave the list.
 */
function useRowActions(conn: Connection | undefined, online: boolean, tidy: ReturnType<typeof useTidy>, onPinned: (id: string) => void): { ctx: RowCtx; away: ReadonlySet<string> } {
  const compat = useApp((x) => x.compat);
  const snoozes = useApp((x) => x.snoozes);
  const { later, archive } = tidy;
  const acts = useMemo((): RowActs | undefined => (conn ? {
    later, archive,
    // The row moves in the same frame as the tap; it goes back, with the reason, when the Mac says no.
    pin: (x, pinned) => {
      const set = (v: boolean): void => upsertSession({ ...(useApp.getState().sessions[x.id] ?? x), pinned: v });
      set(pinned);
      onPinned(x.id);
      void conn.call('session.setPinned', { id: x.id, pinned }).catch((e: unknown) => { set(!pinned); useApp.setState({ inboxNote: menuErrorWords(e) }); });
    },
  } : undefined), [conn, later, archive, onPinned]);
  const old = has(compat, 'chat.menu') ? undefined : PHONE_WEB.copy.chatMenu.macOld;
  const away = useMemo(() => new Set(snoozes.map((z) => z.sessionId)), [snoozes]);
  return { ctx: useMemo(() => ({ acts, online, old }), [acts, online, old]), away };
}

function rowActions(x: Session, needs: boolean, away: boolean, { acts, online, old }: RowCtx): RowActions {
  const open: MenuItem = { id: 'open', title: PHONE_V2.copy.openChat, icon: 'open', onPress: () => go({ name: 'chat', id: x.id }) };
  if (!acts) return { menu: [open], swipe: undefined };
  const pinned = x.pinned !== true;
  const later = needs || away ? undefined : { word: PHONE_WORDS.later.action, run: () => acts.later(x.id) };
  return {
    swipe: later,
    menu: [
      open,
      { id: 'pin', title: pinned ? CHAT_ACTIONS.pin.label : CHAT_ACTIONS.unpin.label, icon: 'pin', onPress: () => acts.pin(x, pinned), disabled: old !== undefined || !online, ...(old ? { detail: old } : {}) },
      ...(later ? [{ id: 'later', title: later.word, icon: 'later' as const, onPress: later.run }] : []),
      { id: 'archive', title: CHAT_ACTIONS.archive.label, icon: 'archive', onPress: () => acts.archive(x.id) },
    ],
  };
}

/**
 * The Undo line, what waits for the Mac (with its Undo) and the word about what did not work, over the foot of the list and above the
 * keyboard while it is up.
 */
function ListToasts({ bottom, tidy, front }: { bottom: number; tidy: ReturnType<typeof useTidy>; front: boolean }) {
  const note = useApp((x) => x.inboxNote);
  const keyboard = useKeyboardHeight();
  useNoteFades(front);
  return (
    <View style={[st.toasts, { bottom: Math.max(bottom, keyboard) + SPACE.sm }]} pointerEvents="box-none">
      <PendingAllowToast />
      <Toast variant="error" note={note} testID="list-note" />
      <UndoToast note={tidy.note} onUndo={() => { tidy.cancel(); undoHidden(); }} testID="list-undo" />
    </View>
  );
}

type Mark = ReturnType<ReturnType<typeof useMarks>>;
interface ChatRowProps { x: Session; detail: Mark['detail']; detailTone: Mark['detailTone']; age: string; away: boolean; ctx: RowCtx }

/** A chat on its project's page: its name, when it last did something and its one mark. */
const ProjectChatRow = memo(function ProjectChatRow({ x, detail, detailTone, age, away, ctx, first }: ChatRowProps & { first: boolean }) {
  const a = rowActions(x, detailTone === 'needs', away, ctx);
  return (
    <Swipe left={a.swipe}>
      <Row testID={`chat-${x.id}`} first={first} kind={x.kind} title={x.title || GLOSSARY.newChat} age={age}
        detailFirst detail={detail} detailTone={detailTone} pinned={!detail && x.pinned} menu={a.menu} onPress={() => go({ name: 'chat', id: x.id })} onPressIn={() => warmChat(x.id)} />
    </Swipe>
  );
});

/**
 * Ticket 2001: a chat on the Chats tab, one line: the title and its one mark. The project (and when, and the agent) is in the long-press
 * preview and said by VoiceOver; on the row only when two of the listed chats share a title.
 */
const ChatLine = memo(function ChatLine({ x, detail, detailTone, age, away, ctx, place, apart }: ChatRowProps & { place: string; apart: string | undefined }) {
  const title = x.title || GLOSSARY.newChat;
  const agent = x.kind === CLI_MARK.fallbackDefault ? null : cliName(x.kind);
  const a = rowActions(x, detailTone === 'needs', away, ctx);
  return (
    <Swipe left={a.swipe}>
      <Row oneLine testID={`chat-${x.id}`} kind={x.kind} title={title} detail={detail} detailTone={detailTone} apart={apart} onPress={() => go({ name: 'chat', id: x.id })} onPressIn={() => warmChat(x.id)}
        menu={a.menu} menuTitle={[place, age, agent].filter(Boolean).join(' \u00b7 ')}
        accessibilityLabel={[title, detail, place, age, agent].filter(Boolean).join(', ')} />
    </Swipe>
  );
});

function useChatRow({ ctx, away }: ReturnType<typeof useRowActions>): (x: Session, i: number) => React.ReactElement {
  const mark = useMarks();
  return (x, i) => {
    const m = mark(x);
    return <ProjectChatRow key={x.id} x={x} first={i === 0} detail={m.detail} detailTone={m.detailTone} age={ago(lastActive(x))} away={away.has(x.id)} ctx={ctx} />;
  };
}

/** Chats on the Chats tab. `listed` = the ones on screen, to tell two with one title apart. */
function useLineRows({ ctx, away }: ReturnType<typeof useRowActions>): (listed: readonly Session[]) => (x: Session) => React.ReactElement {
  const projects = useApp((x) => x.projects);
  const mark = useMarks();
  return (listed) => {
    const place = (x: Session) => nameOf(projects.find((p) => p.id === x.projectId)) ?? GLOSSARY.chats;
    const apart = tellApart(listed.map((x) => ({ id: x.id, title: x.title || GLOSSARY.newChat, place: place(x), age: ago(lastActive(x)) })));
    return (x) => {
      const m = mark(x);
      return <ChatLine key={x.id} x={x} detail={m.detail} detailTone={m.detailTone} age={ago(lastActive(x))} away={away.has(x.id)} ctx={ctx} place={place(x)} apart={apart.get(x.id)} />;
    };
  };
}

/** A project on the Chats tab: its name, when it was last busy and its branch. */
const ProjectLine = memo(function ProjectLine({ id, name, pinned, branch, age, first }: { id: string; name: string; pinned: boolean; branch: string | undefined; age: string; first: boolean }) {
  const { c } = useTheme();
  return (
    <Row testID={`project-${id}`} first={first} onPress={() => go({ name: 'project', id })} accessibilityLabel={[name, branch, age].filter(Boolean).join(', ')}>
      <View style={st.titleRow}>
        <T style={[TYPE.rowTitle, st.grow, { color: c['foreground-strong'] }]} numberOfLines={1} cutOk>{name}</T>
        {pinned ? <Icon name="pin" color={c['ink-3']} size={TYPE.footnote.fontSize!} /> : null}
        <T style={[TYPE.meta, TYPE.num, { color: c['ink-3'] }]}>{age}</T>
      </View>
      {branch ? <MetaPath color={c['ink-2']} path={branch} lead={null} /> : null}
    </Row>
  );
});

/** Pull to read the lists again. */
function useRefresh(conn: Connection | undefined): { refreshing: boolean; refresh: () => Promise<void> } {
  const [refreshing, setRefreshing] = useState(false);
  const refresh = useCallback(async () => {
    if (!conn) return;
    setRefreshing(true);
    await conn.resume().catch(() => undefined);
    await Promise.all([loadHome(conn).catch(() => undefined), loadCards(conn)]);
    setRefreshing(false);
  }, [conn]);
  return { refreshing, refresh };
}

/** The place a project's name is shown beside a chat (none for a chat without one). */
const nameOf = (p: Project | undefined): string | undefined => (p && !p.quick ? p.name : undefined);

/**
 * Ticket 1942: the first tab, for browsing only, as the Mac's left side: the chats used last, then the projects. No queue and no counts;
 * search is always in view (the system field in the header) and looks at chat names, project names and message text.
 */
export function ChatsScreen({ conn }: { conn?: Connection | undefined }) {
  const viewport = useProbe('viewport', 'chats-list', 'chats');
  const { c } = useTheme();
  const projects = useApp((x) => x.projects);
  const sessions = useApp((x) => x.sessions);
  const attention = useApp((x) => x.attention);
  const profiles = useApp((x) => x.profiles);
  const cards = useApp((x) => x.cards);
  const loaded = useApp((x) => x.homeLoaded);
  const homeAt = useApp((x) => x.homeAt);
  const state = useApp((x) => x.conn);
  const front = useApp((x) => x.route.name === 'chats');
  const query = useApp((x) => x.chatsQuery).trim();
  const origin = useApp((x) => x.hosts?.[0]?.origin ?? null);
  const online = state === 'online';
  const inset = useContext(SafeAreaInsetsContext)?.bottom ?? 0;
  const { refreshing, refresh } = useRefresh(conn);
  const { chats, later } = useBrowse();
  const tidy = useTidy(conn);
  const hidden = useHidden();
  const [back, bringBack] = useBroughtBack();
  const actions = useRowActions(conn, online, tidy, bringBack);
  const lineRows = useLineRows(actions);
  // The branches: read when the Mac is there, and again each time it comes back.
  useEffect(() => { if (conn && online) void loadCards(conn); }, [conn, online]);
  // The system field is gone with the page, so its words are too.
  useEffect(() => () => useApp.setState({ chatsQuery: '' }), []);

  // The chats used last; the pinned ones stand in their own group and take none of those places.
  const listed = useMemo(() => {
    const off = new Set(projects.filter((p) => p.archived).map((p) => p.id));
    const on = chats.filter((x) => !off.has(x.projectId));
    return { pinned: on.filter((x) => x.pinned).map((x) => x.id), recent: on.filter((x) => !x.pinned).slice(0, PHONE_V2.recentMax).map((x) => x.id) };
  }, [projects, chats]);
  const at = `${front}:${homeAt}`;
  const off = new Set(later.map((r) => r.session.id));
  const held = (ids: readonly string[]): Session[] => ids.flatMap((id) => { const x = sessions[id]; return x && !x.archived && !off.has(id) && !hidden(id) ? [x] : []; });
  // One he unpinned here leaves the pinned group at once.
  const pinned = held(useStill(listed.pinned, at, back)).filter((x) => x.pinned || !back.has(x.id));
  // A chat pinned from the Mac while this page stands can reach the pinned group while it is still held below: it is listed once.
  const recent = held(useStill(listed.recent, at, back)).filter((x) => !pinned.some((p) => p.id === x.id));
  // One row for a chat: one still held above is not also in the fold.
  const above = new Set([...pinned, ...recent].map((x) => x.id));

  // Pinned by the Mac's pin order, then by the time each row shows; held like the chats, so work going on never moves a row under him.
  const all = useMemo(() => {
    const r = projectRows({ projects, sessions, attention });
    return [...r.pinned, ...[...r.rest].sort((a, b) => b.lastAt - a.lastAt || a.project.name.localeCompare(b.project.name))];
  }, [projects, sessions, attention]);
  const order = useStill(all.map((r) => r.project.id), at, back);
  const rows = useMemo(() => order.flatMap((id) => all.find((r) => r.project.id === id) ?? []), [order, all]);
  // Every chat with no project is under one row. Its page is that of any such folder (`inProject`).
  const loose = useMemo(() => {
    const ids = new Set(projects.filter((p) => p.quick && !p.archived).map((p) => p.id));
    const newest = Object.values(sessions).filter((x) => ids.has(x.projectId) && !x.archived && x.kind !== 'shell').sort((a, b) => lastActive(b) - lastActive(a))[0];
    return newest ? { id: newest.projectId, at: lastActive(newest) } : null;
  }, [projects, sessions]);
  const found = useMemo(() => searchLocal(query, { projects, sessions, attention }, {}, Date.now()), [query, projects, sessions, attention]);
  const results = found.chats.filter((x) => !x.archived && !hidden(x.id));
  const chat = lineRows(query ? results : [...pinned, ...recent]);

  const project = (r: ProjectRow, i: number) => (
    <ProjectLine key={r.project.id} id={r.project.id} first={i === 0} name={r.project.name} pinned={!!r.project.pinned} branch={cards[r.project.id]?.branch ?? undefined} age={ago(r.lastAt)} />
  );

  const firstRun = loaded && online && rows.length === 0 && recent.length === 0 && pinned.length === 0 && later.length === 0 && !loose && !query;
  const showBar = !firstRun && state !== 'unpaired' && !query;
  const dock = useDockRoom(showBar, 0);
  return (
    <Screen testID="screen-chats" edges={['left', 'right']}>
      <View style={st.grow}>
        <ScrollView ref={viewport} style={st.grow} testID="chats-list" contentContainerStyle={[st.list, { paddingBottom: query ? SPACE.lg + inset : dock.listEnd }]} contentInsetAdjustmentBehavior="automatic"
          // Ticket 1955: the keyboard inset clamps the offset without counting the header's inset, which put the first results under the search field.
          automaticallyAdjustKeyboardInsets scrollToOverflowEnabled keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
          refreshControl={conn ? <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={c['ink-2']} testID="chats-refresh" /> : undefined}>
          <MacLine />
          {online || state === 'connecting' ? null : <MacCard onRetry={() => void refresh()} onPairAgain={() => { if (origin) void pairAgain(origin); }} onOpen={() => go({ name: 'settings' })} />}
          {!loaded ? (state === 'offline' || state === 'unpaired' ? null : <Skeleton testID="chats-loading" rows={4} />)
            : query ? (
              <>
                {found.projects.length > 0 ? <Section first title={V.projects}>{found.projects.map(project)}</Section> : null}
                {results.length > 0 ? <Section first={found.projects.length === 0} title={GLOSSARY.chats}>{results.map(chat)}</Section> : null}
                <MessageHits conn={conn} query={query} named={found.chats.length > 0} />
              </>
            ) : firstRun ? <EmptyState icon="compose" title={I.welcomeTitle} hint={I.welcomeHint} actionLabel={I.compose} onAction={() => openNewChat()} testID="chats-welcome" />
              : (
                <>
                  {pinned.length > 0 ? <Section first title={PHONE_WORK.copy.pinned}>{pinned.map(chat)}</Section> : null}
                  {recent.length > 0 ? <Section first={pinned.length === 0} title={V.recent}>{recent.map(chat)}</Section> : null}
                  {rows.length > 0 || loose ? (
                    <Section first={recent.length === 0 && pinned.length === 0} title={V.projects}>
                      {loose ? <Row testID="quick-chats" first title={GLOSSARY.chats} age={ago(loose.at)} onPress={() => go({ name: 'project', id: loose.id })} /> : null}
                      {rows.map((r, i) => project(r, loose ? i + 1 : i))}
                    </Section>
                  ) : <EmptyState icon="folder" variant="compact" title={P.empty} testID="projects-empty" />}
                  <LaterFold items={later.filter((r) => !above.has(r.session.id))} onShow={bringBack} conn={conn} online={online} profiles={profiles} projectName={nameOf} />
                </>
              )}
        </ScrollView>
        <ListToasts bottom={showBar ? dock.height : 0} tidy={tidy} front={front} />
        {showBar ? <NewChatDock inset={0} onHeight={dock.onHeight} /> : null}
      </View>
      <TabBar on="chats" />
    </Screen>
  );
}

/** A project's page: its branch and what is not saved there, its chats newest first, and the field (ticket 1943: no queue here; that is the Inbox). */
export function ProjectScreen({ conn, projectId }: { conn?: Connection | undefined; projectId: string }) {
  const viewport = useProbe('viewport', 'project-list', 'project');
  const { c } = useTheme();
  const projects = useApp((x) => x.projects);
  const profiles = useApp((x) => x.profiles);
  const sessions = useApp((x) => x.sessions);
  const card = useApp((x) => x.cards[projectId]);
  const loaded = useApp((x) => x.homeLoaded);
  const homeAt = useApp((x) => x.homeAt);
  const state = useApp((x) => x.conn);
  const front = useApp((x) => x.route.name === 'project');
  const origin = useApp((x) => x.hosts?.[0]?.origin ?? null);
  const online = state === 'online';
  const inset = useContext(SafeAreaInsetsContext)?.bottom ?? 0;
  const { refreshing, refresh } = useRefresh(conn);
  const { chats, later } = useBrowse();
  const tidy = useTidy(conn);
  const hidden = useHidden();
  const [back, bringBack] = useBroughtBack();
  const chat = useChatRow(useRowActions(conn, online, tidy, bringBack));
  useEffect(() => { if (conn && online) void loadCards(conn); }, [conn, online]);

  const here = useMemo(() => { const mine = inProject(projects, projectId); return { chats: chats.filter(mine).map((x) => x.id), later: later.filter((r) => mine(r.session)) }; }, [projects, projectId, chats, later]);
  const off = new Set(here.later.map((r) => r.session.id));
  const shown = useStill(here.chats, `${front}:${homeAt}`, back).flatMap((id) => { const x = sessions[id]; return x && !x.archived && !off.has(id) && !hidden(id) ? [x] : []; });
  const folded = here.later.filter((r) => !shown.some((x) => x.id === r.session.id));
  const project = projects.find((p) => p.id === projectId);
  const unsaved = card ? [card.dirty ? PHONE_WORK.copy.changed(card.dirty) : null, card.unpushed ? PHONE_WORK.copy.notPushed(card.unpushed) : null].filter(Boolean).join(' \u00b7 ') : '';
  const top = (
    <>
      {card?.branch ? (
        <View style={st.projectLine} testID="project-line">
          <T style={[TYPE.secondary, st.shrink, { color: c['ink-2'] }]} numberOfLines={1} ellipsizeMode="middle" cutOk>{card.branch}</T>
          {unsaved ? <T style={[TYPE.secondary, TYPE.num, { color: c['ink-3'] }]} numberOfLines={1}>{`\u00b7 ${unsaved}`}</T> : null}
        </View>
      ) : null}
      {online || state === 'connecting' ? null : <MacCard onRetry={() => void refresh()} onPairAgain={() => { if (origin) void pairAgain(origin); }} onOpen={() => go({ name: 'settings' })} />}
      {!loaded ? (state === 'offline' || state === 'unpaired' ? null : <Skeleton testID="project-loading" rows={4} />)
        : !project ? <EmptyState icon="folder" title={P.empty} testID="project-missing" />
          : shown.length === 0 && here.later.length === 0 && online ? <EmptyState icon="folder" variant="compact" title={P.noChats} testID="project-empty" /> : null}
    </>
  );
  const showBar = project !== undefined && state !== 'unpaired';
  const dock = useDockRoom(showBar, inset);
  return (
    <Screen testID="screen-project" edges={['left', 'right']}>
      <View style={st.grow}>
        <FlatList ref={viewport as never} style={st.grow} testID="project-list" data={loaded && project ? shown : []} keyExtractor={(x) => x.id} renderItem={({ item, index }) => chat(item, index)}
          // The system header insets the list for the home indicator itself.
          contentContainerStyle={[st.list, { paddingBottom: dock.listEnd - inset }]} contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
          ListHeaderComponent={top} ListFooterComponent={loaded && project ? <LaterFold items={folded} onShow={bringBack} conn={conn} online={online} profiles={profiles} projectName={() => undefined} /> : undefined}
          refreshControl={conn ? <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={c['ink-2']} /> : undefined} />
        <ListToasts bottom={showBar ? dock.height : inset} tidy={tidy} front={front} />
        {showBar ? <NewChatDock project={project} inset={inset} onHeight={dock.onHeight} /> : null}
      </View>
    </Screen>
  );
}

const st = StyleSheet.create({
  list: { flexGrow: 1 },
  toasts: { position: 'absolute', left: 0, right: 0 },
  grow: { flex: 1 },
  titleRow: { flexDirection: 'row', alignItems: 'baseline', gap: SPACE.sm },
  shrink: { flexShrink: 1 },
  projectLine: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, paddingHorizontal: SPACE.lg, paddingBottom: SPACE.sm },
});
