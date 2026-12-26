import { memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, RefreshControl, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { has, lastActive, browseOf, inProject, projectRows, searchLocal, type BrowseLists, type Connection, type ProjectRow } from '@idx/phone-core';
import { CHAT_ACTIONS, CLI_MARK, GLOSSARY, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import type { Project, Session } from '@idx/protocol/schemas';
import { PHONE_INBOX } from '@idx/protocol/config-phone-inbox';
import { PHONE_GRID } from '@idx/tokens';
import { useNeedsFacts } from '../attention';
import { pairAgain } from '../cache';
import { menuErrorWords } from '../chat/ChatMenu';
import { useNoteFades, useTidy } from '../chatTidy';
import { warmChat } from '../chatLoad';
import { Chevron, cliName, EmptyState, GlassButton, Icon, MacCard, Row, RowLine, SearchField, Skeleton, T, Toast, type MenuItem } from '../kit';
import { attentionMark, loadCards, loadHome, pinChat } from '../net';
import { openNewChat } from '../newChatOpen';
import { NewChatDock, useDockRoom, useMacAway } from '../NewChatDock';
import { useProbe } from '../probe';
import { useReview } from '../review';
import { FoldLine, HeadButton, ListHead, RootTitle } from '../RootHead';
import { PendingAllowToast, UndoToast } from '../safeAllow';
import { back as goBack, go, useApp } from '../store';
import { Swipe } from '../Swipe';
import { HIT, SPACE, TYPE, useTheme } from '../theme';
import { Screen, useKeyboardHeight } from '../ui';
import { rowAge, undoHidden, useAside, useHeldSaid, useResultFacts } from '../workList';
import { useMarks, type Mark } from './chatMarks';
import { FirstRun } from './FirstRun';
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
      void pinChat(conn, x.id, pinned).catch((e: unknown) => useApp.setState({ inboxNote: menuErrorWords(e) }));
      onPinned(x.id);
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

interface ChatRowProps { x: Session; detail: Mark['detail']; detailTone: Mark['detailTone']; age: string; away: boolean; ctx: RowCtx }

interface ProjectChatProps extends ChatRowProps { conn: Connection | undefined; /** Since when it waits for him. */ since: number | undefined; /** Another chat on the page has its title. */ twin: boolean }

/**
 * A chat on its project's page: its name, when it last did something, its one mark and the quiet fact beside it: how long it has waited, how many
 * files a new reply changed, or what it last did. Two chats of one title always say what each did (their first words where nothing else is known).
 */
const ProjectChatRow = memo(function ProjectChatRow({ x, detail, detailTone, age, away, ctx, conn, since, twin }: ProjectChatProps) {
  const a = rowActions(x, detailTone === 'needs' || detailTone === 'error', away, ctx);
  const reply = detailTone === 'new';
  const active = lastActive(x);
  // The Mac is asked only for the rows that are drawn and have something to say from it: a new reply, a quiet chat and two chats of one title.
  const facts = useResultFacts(since === undefined && (reply || twin || !detail) ? conn : undefined, x.id, active);
  const held = useHeldSaid(x.id, active);
  const fact = since !== undefined ? PHONE_WORK.copy.waitingFor(rowAge(since))
    : twin ? facts?.said ?? held ?? x.preview
      : reply ? (facts?.files ? PHONE_WORK.copy.files(facts.files) : undefined)
        : detail ? undefined : facts?.said ?? held;
  return (
    <Swipe left={a.swipe}>
      <Row testID={`chat-${x.id}`} kind={x.kind} title={x.title || GLOSSARY.newChat} age={age}
        detail={detail} detailTone={detailTone} eyebrow={fact} pinned={!detail && x.pinned} menu={a.menu} onPress={() => go({ name: 'chat', id: x.id })} onPressIn={() => warmChat(x.id)} />
    </Swipe>
  );
});

/** A chat on Chats: the same row, with the project it belongs to. Under Pinned the group says the pin. */
const ChatLine = memo(function ChatLine({ x, detail, detailTone, age, away, ctx, place, grouped }: ChatRowProps & { place: string; grouped: boolean }) {
  const title = x.title || GLOSSARY.newChat;
  const agent = x.kind === CLI_MARK.fallbackDefault ? null : cliName(x.kind);
  const a = rowActions(x, detailTone === 'needs' || detailTone === 'error', away, ctx);
  return (
    <Swipe left={a.swipe}>
      <Row testID={`chat-${x.id}`} kind={x.kind} title={title} detail={detail} detailTone={detailTone} eyebrow={place} age={age} pinned={!grouped && !detail && x.pinned}
        menu={a.menu} onPress={() => go({ name: 'chat', id: x.id })} onPressIn={() => warmChat(x.id)} accessibilityLabel={[title, detail, place, age, agent].filter(Boolean).join(', ')} />
    </Swipe>
  );
});

/** The rows of a project's page. */
function useChatRow({ ctx, away }: ReturnType<typeof useRowActions>, shown: readonly Session[], conn: Connection | undefined): (x: Session) => React.ReactElement {
  const mark = useMarks();
  const attention = useApp((x) => x.attention);
  return (x) => {
    const m = mark(x);
    const since = m.detailTone === 'needs' ? attention.find((a) => a.sessionId === x.id)?.since : undefined;
    const twin = shown.some((y) => y.id !== x.id && y.title === x.title);
    return <ProjectChatRow key={x.id} x={x} conn={conn} since={since} twin={twin} detail={m.detail} detailTone={m.detailTone} age={rowAge(lastActive(x))} away={away.has(x.id)} ctx={ctx} />;
  };
}

/** Chats on the Chats page. */
function useLineRows({ ctx, away }: ReturnType<typeof useRowActions>): (x: Session, grouped?: boolean) => React.ReactElement {
  const projects = useApp((x) => x.projects);
  const mark = useMarks();
  return (x, grouped = false) => {
    const m = mark(x);
    return <ChatLine key={x.id} x={x} grouped={grouped} detail={m.detail} detailTone={m.detailTone} age={rowAge(lastActive(x))} away={away.has(x.id)} ctx={ctx} place={nameOf(projects.find((p) => p.id === x.projectId)) ?? GLOSSARY.noProject} />;
  };
}

/** A project on Chats: its name and when it was last busy; under it the branch and what waits or runs there. A line under it at large text. */
const ProjectLine = memo(function ProjectLine({ id, name, pinned, path, fact, age, testID }: { id: string; name: string; pinned: boolean; path: string | undefined; fact: string; age: string; testID?: string }) {
  const { c } = useTheme();
  const large = useWindowDimensions().fontScale >= PHONE_INBOX.stackScale;
  return (
    <Row testID={testID ?? `project-${id}`} accessory={null} onPress={() => go({ name: 'project', id })} accessibilityLabel={[name, path, fact, age].filter(Boolean).join(', ')}>
      <View>
        <View style={st.titleRow}>
          <Icon name="folder" color={c['ink-3']} size={SPACE.lg} />
          <T style={[TYPE.rowTitle, st.grow, { color: c['foreground-strong'] }]} numberOfLines={1} cutOk>{name}</T>
          {pinned ? <Icon name="pin" color={c['ink-3']} size={TYPE.footnote.fontSize!} /> : null}
          <T style={[TYPE.meta, TYPE.num, { color: c['ink-3'] }]}>{age}</T>
        </View>
        {path || fact ? (
          <View style={st.titleRow2}>
            {path ? <T style={[TYPE.meta, st.shrink, { color: c['ink-3'] }]} numberOfLines={1} ellipsizeMode="middle" cutOk>{path}</T> : null}
            {fact ? <T style={[TYPE.meta, TYPE.num, { color: c['ink-3'] }]} numberOfLines={1}>{path ? ` \u00b7 ${fact}` : fact}</T> : null}
          </View>
        ) : null}
      </View>
      {large ? <RowLine /> : null}
    </Row>
  );
});

/** What waits and what runs in each project, counted over the chats its page lists (`browseOf`), from the marks those rows draw. */
function useProjectFacts(listed: readonly Session[]): (projectId: string) => string {
  const mark = useMarks();
  return useMemo(() => {
    const needs = new Map<string, number>();
    const running = new Map<string, number>();
    for (const x of listed) {
      const tone = mark(x).detailTone;
      const into = tone === 'needs' || tone === 'error' ? needs : tone === 'running' ? running : null;
      into?.set(x.projectId, (into.get(x.projectId) ?? 0) + 1);
    }
    return (id) => (needs.get(id) ? P.needs(needs.get(id)!) : running.get(id) ? P.running(running.get(id)!) : '');
  }, [listed, mark]);
}

/**
 * Ticket 2037: the app's own search field, in the app's colours and light or dark (the system's read at 1.29 to 1 with a white keyboard). Cancel
 * closes it and clears what was typed.
 */
function SearchRow({ searching }: { searching: boolean }) {
  const { c } = useTheme();
  const query = useApp((x) => x.chatsQuery);
  return (
    <View style={[st.searchRow, searching ? st.searchRowOn : null, { backgroundColor: c.background }]}>
      <SearchField testID="chats-search" value={query} placeholder={PHONE_V2.copy.search.title} label={PHONE_V2.copy.search.placeholder} open={searching}
        onChange={(chatsQuery) => useApp.setState({ chatsQuery })} onOpen={() => useApp.setState({ chatsSearching: true })} onCancel={() => useApp.setState({ chatsQuery: '', chatsSearching: false })} />
    </View>
  );
}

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

/** The name shown beside a chat for its project (none for a chat without one). */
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
  const searching = useApp((x) => x.chatsSearching) || !!query;
  const { height } = useWindowDimensions();
  const [allRecent, setAllRecent] = useState(false);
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
  // The search is gone with the page, so its words are too.
  useEffect(() => () => useApp.setState({ chatsQuery: '', chatsSearching: false }), []);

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
  const chat = lineRows;
  const facts = useProjectFacts(chats);
  const mark = useMarks();
  // The small iPhone keeps Recent short, and never folds a chat that waits for him.
  const small = height <= PHONE_V2.smallHeight;
  const kept = recent.filter((x, i) => i < PHONE_V2.recentSmall || ['needs', 'error'].includes(mark(x).detailTone ?? ''));
  const shownRecent = small && !allRecent ? kept : recent;

  const project = (r: ProjectRow) => (
    <ProjectLine key={r.project.id} id={r.project.id} name={r.project.name} pinned={!!r.project.pinned} path={cards[r.project.id]?.branch ?? undefined} fact={facts(r.project.id)} age={rowAge(r.lastAt)} />
  );

  const firstRun = loaded && online && rows.length === 0 && recent.length === 0 && pinned.length === 0 && later.length === 0 && !loose && !query;
  // Nothing to search yet (as drawn); a search opened from the Inbox still has its field.
  const searchable = !firstRun || searching;
  // The dock is the way to the Inbox, so it stays when the Mac is away. A search has Cancel in its place.
  const showBar = !query;
  const dock = useDockRoom(showBar, inset);
  return (
    <Screen testID="screen-chats" edges={['top', 'left', 'right']}>
      <View style={st.grow}>
        <ScrollView ref={viewport} style={st.grow} testID="chats-list" contentContainerStyle={[st.list, { paddingBottom: dock.listEnd }]} contentInsetAdjustmentBehavior="never"
          // The field stays in view while the list scrolls.
          stickyHeaderIndices={searchable ? [searching ? 0 : 1] : []} automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
          refreshControl={conn ? <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={c['ink-2']} testID="chats-refresh" /> : undefined}>
          {searching ? null : <RootTitle title={GLOSSARY.chats} right={<HeadButton icon="gear" label={PHONE_REMOTE.v2.settings.title} testID="tab-settings" onPress={() => go({ name: 'settings' })} />} />}
          {searchable ? <SearchRow searching={searching} /> : null}
          <MacLine />
          {online || state === 'connecting' ? null : <MacCard onRetry={() => void refresh()} onPairAgain={() => { if (origin) void pairAgain(origin); }} onOpen={() => go({ name: 'settings' })} />}
          {!loaded ? (state === 'offline' || state === 'unpaired' ? null : <Skeleton testID="chats-loading" rows={4} />)
            : query ? (
              <>
                {found.projects.length > 0 ? <View><ListHead title={V.projects} count={found.projects.length} />{found.projects.map(project)}</View> : null}
                <MessageHits conn={conn} query={query} named={results} hidden={hidden}
                  actions={(x, tone) => rowActions(x, tone === 'needs' || tone === 'error', actions.away.has(x.id), actions.ctx)} />
              </>
            ) : firstRun ? <FirstRun testID="chats-welcome" />
              : (
                <>
                  {pinned.length > 0 ? <View><ListHead title={PHONE_WORK.copy.pinned} />{pinned.map((x) => chat(x, true))}</View> : null}
                  {recent.length > 0 ? (
                    <View>
                      <ListHead title={V.recent} />
                      {shownRecent.map((x) => chat(x))}
                      {small && kept.length < recent.length ? <FoldLine label={allRecent ? PHONE_WORK.copy.fewer : V.showMore(recent.length - kept.length)} open={allRecent} onPress={() => setAllRecent((v) => !v)} testID="recent-more" /> : null}
                    </View>
                  ) : null}
                  {rows.length > 0 || loose ? (
                    <View>
                      <ListHead title={V.projects} />
                      {rows.map(project)}
                      {loose ? <ProjectLine testID="quick-chats" id={loose.id} name={GLOSSARY.noProject} pinned={false} path={undefined} fact={P.noProjectSub} age={rowAge(loose.at)} /> : null}
                    </View>
                  ) : <EmptyState icon="folder" variant="compact" title={P.empty} testID="projects-empty" />}
                  <LaterFold items={later.filter((r) => !above.has(r.session.id))} onShow={bringBack} conn={conn} online={online} profiles={profiles} projectName={nameOf} />
                </>
              )}
        </ScrollView>
        <ListToasts bottom={showBar ? dock.height : inset} tidy={tidy} front={front} />
        {showBar ? <NewChatDock other="inbox" onHeight={dock.onHeight} /> : null}
      </View>
    </Screen>
  );
}

/** A project's page: its branch and what is not saved there, its chats (waiting first, then newest), and the field (ticket 1943: no queue here; that is the Inbox). */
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
  const actions = useRowActions(conn, online, tidy, bringBack);
  useEffect(() => { if (conn && online) void loadCards(conn); }, [conn, online]);

  const mark = useMarks();
  // The chats that wait for him come first; inside each part the latest activity leads (`browseOf`).
  const here = useMemo(() => {
    const mine = inProject(projects, projectId);
    const all = chats.filter(mine);
    const waits = new Set(all.filter((x) => ['needs', 'error'].includes(mark(x).detailTone ?? '')));
    return { chats: [...waits, ...all.filter((x) => !waits.has(x))].map((x) => x.id), later: later.filter((r) => mine(r.session)) };
  }, [projects, projectId, chats, later, mark]);
  const off = new Set(here.later.map((r) => r.session.id));
  const shown = useStill(here.chats, `${front}:${homeAt}`, back).flatMap((id) => { const x = sessions[id]; return x && !x.archived && !off.has(id) && !hidden(id) ? [x] : []; });
  const folded = here.later.filter((r) => !shown.some((x) => x.id === r.session.id));
  const chat = useChatRow(actions, shown, conn);
  const project = projects.find((p) => p.id === projectId);
  const unsaved = card && (card.dirty || card.unpushed) ? P.unsaved(card.dirty, card.unpushed) : '';
  const top = (
    <>
      {project ? <RootTitle title={project.quick ? GLOSSARY.noProject : project.name} mark={false} /> : null}
      {card?.branch ? (
        <View style={st.projectLine} testID="project-line">
          <T style={[TYPE.meta, st.shrink, { color: c['ink-2'] }]} numberOfLines={1} ellipsizeMode="middle" cutOk>{card.branch}</T>
          {unsaved ? <T style={[TYPE.meta, TYPE.num, st.shrink, { color: c['ink-2'] }]} numberOfLines={2}>{`\u00b7 ${unsaved}`}</T> : null}
        </View>
      ) : null}
      {online || state === 'connecting' ? null : <MacCard onRetry={() => void refresh()} onPairAgain={() => { if (origin) void pairAgain(origin); }} onOpen={() => go({ name: 'settings' })} />}
      {!loaded ? (state === 'offline' || state === 'unpaired' ? null : <Skeleton testID="project-loading" rows={4} />)
        : !project ? <EmptyState icon="folder" title={P.empty} testID="project-missing" />
          : shown.length === 0 && here.later.length === 0 && online ? <EmptyState icon="folder" variant="compact" title={P.noChats} testID="project-empty" />
            : shown.length > 0 ? <ListHead title={P.chats} /> : null}
    </>
  );
  const showBar = project !== undefined;
  const dock = useDockRoom(showBar, inset);
  return (
    <Screen testID="screen-project" edges={['top', 'left', 'right']}>
      <View style={st.back}>
        <GlassButton label={PHONE_V2.copy.projects.back} onPress={goBack} testID="bar-back">
          <Chevron color={c['foreground-strong']} dir="left" size={PHONE_GRID.icon} />
        </GlassButton>
      </View>
      <View style={st.grow}>
        <FlatList ref={viewport as never} style={st.grow} testID="project-list" data={loaded && project ? shown : []} keyExtractor={(x) => x.id} renderItem={({ item }) => chat(item)}
          contentContainerStyle={[st.list, { paddingBottom: dock.listEnd }]} contentInsetAdjustmentBehavior="never" keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
          ListHeaderComponent={top} ListFooterComponent={loaded && project ? <LaterFold items={folded} onShow={bringBack} conn={conn} online={online} profiles={profiles} projectName={() => undefined} /> : undefined}
          refreshControl={conn ? <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={c['ink-2']} /> : undefined} />
        <ListToasts bottom={showBar ? dock.height : inset} tidy={tidy} front={front} />
        {showBar ? <NewChatDock project={project} onHeight={dock.onHeight} /> : null}
      </View>
    </Screen>
  );
}

const st = StyleSheet.create({
  list: { flexGrow: 1 },
  toasts: { position: 'absolute', left: 0, right: 0 },
  grow: { flex: 1 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm - SPACE.xs / 2 },
  titleRow2: { flexDirection: 'row', alignItems: 'baseline', minWidth: 0 },
  searchRow: { paddingHorizontal: PHONE_GRID.edge, paddingBottom: SPACE.xs },
  searchRowOn: { minHeight: HIT + SPACE.md, justifyContent: 'center', paddingBottom: 0 },
  back: { flexDirection: 'row', minHeight: HIT + SPACE.sm, alignItems: 'center', paddingTop: SPACE.xs, paddingHorizontal: PHONE_GRID.edge },
  shrink: { flexShrink: 1 },
  projectLine: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, paddingLeft: PHONE_GRID.text, paddingRight: PHONE_GRID.edge, paddingBottom: SPACE.xs },
});
