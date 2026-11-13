import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { FlatList, useWindowDimensions, Keyboard, Pressable, RefreshControl, ScrollView, Share, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { File, Paths } from 'expo-file-system';
import { commentRef, createOutbox, isReachabilityError, repairReplays, modelLabel, stepTitle, sticksToEnd, threadItems, toolCardsOf, pxFromEnd, type Connection, type OutboxStorage, type ThreadItem, type ToolCardData } from '@idx/phone-core';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { AGENT_CHOICE_LABEL, GLOSSARY, PHONE_CHAT_V2, PHONE_REMOTE, PERMISSION_MODES, UNITS, bypassAsksSentence, type PermissionModeId } from '@idx/protocol/config';
import { Approval } from '../chat/Approval';
import { NextWaiting } from '../chat/NextWaiting';
import { RpcNote } from '../chat/RpcNote';
import { BarPrChip, ShipCard, useChatPr } from '../chat/ShipCard';
import { SettingsSheet } from '../chat/SettingsSheet';
import { ToolCard } from '../chat/ToolCard';
import { loadChat, loadSafety } from '../net';
import { back, go, upsertSession, useApp } from '../store';
import { CHROME_SCALE, HAIRLINE, HIT, MAX_SCALE, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { Bar, Screen, s, statusWord, useKeyboardUp } from '../ui';
import { Chevron, ContextMenu, Icon, Notice, Press, T, Textarea, TextButton } from '../kit';
import { Prose, copyText } from './ChatParts';
import { modeInk } from '../ModeMark';
import { dismissBypassNotice, useBypassNoticeDismissed } from '../bypassNotice';

const A = PHONE_REMOTE.app;
const C = PHONE_CHAT_V2.copy;
const CN = PHONE_NATIVE.chat;
/** The pinned request may take up to this share of the screen, so a serious one shows its reason, command and answer without a scroll (the old cap while typing). */
const PINNED_SHARE = 0.42;

const OUTBOX_KEY = 'idx-phone-outbox';
let outboxRaw = '';
const outboxStorage: OutboxStorage = {
  getItem: () => (outboxRaw ? outboxRaw : null),
  setItem: (_key, value) => {
    outboxRaw = value;
    try { void new File(Paths.cache, 'idx-outbox.json').write(value); } catch { /* no disk in tests */ }
  },
  removeItem: () => {
    outboxRaw = '';
    try { const f = new File(Paths.cache, 'idx-outbox.json'); if (f.exists) f.delete(); } catch { /* already gone */ }
  },
};
/** IDX-1185 PH-59: queued sends survive leaving the chat. The file copy is best-effort; memory is the source the next mount reads. */
export const phoneOutbox = createOutbox(outboxStorage, OUTBOX_KEY);

/** How long a running turn has gone, the same shape as the phone web line: 42s, 4m 07s, 16m, 1h 05m. */
export function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 10) return `${m}m ${String(s % 60).padStart(2, '0')}s`;
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${String(m % 60).padStart(2, '0')}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

/** IDX-1185 PH-40: the live line. The last running step, then how long this turn has run. */
export function workingLine(messages: readonly { role: string; ts: number }[], cards: readonly ToolCardData[], now: number): string {
  const since = [...messages].reverse().find((m) => m.role === 'user')?.ts ?? null;
  const card = [...cards].reverse().find((c) => c.state === 'running') ?? (cards.length > 0 ? cards[cards.length - 1] : undefined);
  const step = card ? stepTitle(card.name, card.input) : null;
  const age = since !== null && now - since >= UNITS.secondMs ? elapsed(now - since) : null;
  return [step ?? PHONE_REMOTE.app.working, age].filter(Boolean).join(' · ');
}

/** Gap between the last thread row and the dock. The dock is a sibling, so this is the whole inset. */
export const DOCK_GAP_PT = 12;

/**
 * The list inset is the fixed gap above the dock. A dock height change (note, keyboard, a taller field)
 * scrolls to the end only while the reader is already there.
 */
export function dockInsetPlan(dockHeight: number, prevDock: number, stuck: boolean): { paddingBottom: number; scrollToEnd: boolean } {
  return { paddingBottom: DOCK_GAP_PT, scrollToEnd: stuck && dockHeight > 0 && dockHeight !== prevDock };
}

/** Offset that puts the end of the thread on the bottom of the list. */
export function endOffset(content: number, layout: number): number {
  return Math.max(0, content - layout);
}

/** True when the list has not reached its end (1 pt of slack for rounding). */
export function shortOfEnd(content: number, layout: number, offset: number): boolean {
  if (content <= 0 || layout <= 0) return false;
  return offset + layout < content - 1;
}

/** Apply a measured dock height. Returns the height to remember. Scrolls when the plan says so. */
export function applyDockChange(
  list: { scrollToEnd: (opts: { animated: boolean }) => void } | null,
  stuck: boolean,
  dockHeight: number,
  prevDock: number,
): number {
  if (dockInsetPlan(dockHeight, prevDock, stuck).scrollToEnd) list?.scrollToEnd({ animated: false });
  return dockHeight;
}

/**
 * IDX-746 P6, IDX-807: tool cards, a pinned approval (capped, scrolls inside, stays above the keyboard), model and mode chips,
 * Stop in place of Send while it works. The thread stays where the reader is, folds finished tool steps, and virtualises long chats.
 */
export function ChatV2({ id, conn, shot }: { id: string; conn: Connection; shot?: { draft?: string; focus?: boolean } }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const keyboardUp = useKeyboardUp();
  const session = useApp((x) => x.sessions[id]);
  const project = useApp((x) => (session ? x.projects.find((p) => p.id === session.projectId) : undefined));
  const chat = useApp((x) => x.chats[id]);
  const safety = useApp((x) => x.safety);
  const online = useApp((x) => x.conn === 'online');
  const unread = useApp((x) => x.attention.some((a) => a.sessionId === id && a.kind === 'done'));
  const [text, setText] = useState(shot?.draft ?? '');
  const [error, setError] = useState<string | null>(null);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [settings, setSettings] = useState(false);
  const [queued, setQueued] = useState<readonly string[]>(() => phoneOutbox.replay(id));
  const [refreshing, setRefreshing] = useState(false);
  const remember = (t: string) => { phoneOutbox.enqueue(id, t); setQueued(phoneOutbox.replay(id)); };
  const [names, setNames] = useState<Record<string, string>>({});
  const [showJump, setShowJump] = useState(false);
  const stick = useRef(true);
  const dragged = useRef(false);
  const [dock, setDock] = useState(0);
  const [kb, setKb] = useState(0);
  const dockRef = useRef(0);
  const flushing = useRef(false);
  const list = useRef<FlatList<ThreadItem>>(null);
  const draft = useRef<ComponentRef<typeof TextInput>>(null);

  useEffect(() => {
    if (!online) return;
    void loadChat(conn, id).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [conn, id, online]);
  useEffect(() => { if (online && unread) void conn.call('attention.dismiss', { sessionId: id }).catch(() => undefined); }, [conn, id, online, unread]);
  useEffect(() => {
    const profileId = session?.profileId;
    if (!online || !profileId) return;
    let live = true;
    void conn.call('account.models', { id: profileId }).then((r) => {
      if (!live) return;
      const next: Record<string, string> = {};
      for (const m of r.models) next[m.value] = m.displayName;
      setNames(next);
    }, () => undefined);
    return () => { live = false; };
  }, [conn, online, session?.profileId]);

  const messages = repairReplays(chat?.messages ?? []).messages; // IDX-953: replayed rows shown once, as in the window
  const cards = useMemo(() => toolCardsOf(messages), [messages]);
  const cardList = useMemo(() => [...cards.values()], [cards]);
  const streaming = Object.values(chat?.streaming ?? {}).filter((t) => t.trim());
  // IDX-942: "Working" (and its spinner and Stop) only while the Mac can say so; offline the last known status is not shown as live.
  const working = online && session?.status === 'working';
  const items = useMemo(() => threadItems(messages, cards, streaming, !!working), [messages, cards, streaming, working]);
  const pending = chat?.pending ?? [];
  const first = pending[0];
  // A request was waiting in this chat while it was open: once it is answered, "next waiting" may show.
  const answeredHere = useRef(false);
  if (first) answeredHere.current = true;
  useChatPr(conn, id, !!working);
  const offline = !online;
  const label = modelLabel(session?.model, names, CN.modelFallback);

  const geom = useRef({ content: 0, layout: 0, offset: 0 });
  const listBox = useRef<ComponentRef<typeof View>>(null);
  const cardBox = useRef<ComponentRef<typeof View>>(null);
  const proofTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pinTries = useRef(0);
  const readerStuck = () => !dragged.current || stick.current;
  /** Scroll from the measured content and viewport, not only when the dock height changes. `scrollToEnd` can stop on a stale footer length. */
  const pinToEnd = useCallback(() => {
    const { content, layout, offset } = geom.current;
    if (!readerStuck() || !shortOfEnd(content, layout, offset)) { pinTries.current = 0; return; }
    if (pinTries.current > 8) return;
    pinTries.current += 1;
    list.current?.scrollToOffset({ offset: endOffset(content, layout), animated: false });
  }, []);
  const logProof = useCallback(() => {
    if (process.env.EXPO_PUBLIC_PHONE_SHOTS !== '1') return;
    const { content, layout, offset } = geom.current;
    const listNode = listBox.current;
    const cardNode = cardBox.current;
    if (!listNode) return;
    listNode.measureInWindow((_x, ly, _w, lh) => {
      const write = (cardBottom: number | null) => {
        const listBottom = ly + lh;
        console.log(`IDX-1193 list content=${content} layout=${layout} offset=${offset} sum=${offset + layout} dock=${dockRef.current} cardBottom=${cardBottom ?? 'none'} listBottom=${listBottom} gap=${cardBottom === null ? 'none' : listBottom - cardBottom}`);
      };
      if (!cardNode) { write(null); return; }
      cardNode.measureInWindow((_cx, cy, _cw, ch) => write(cy + ch));
    });
  }, []);
  const settle = useCallback(() => {
    pinToEnd();
    requestAnimationFrame(() => {
      pinToEnd();
      if (proofTimer.current) clearTimeout(proofTimer.current);
      proofTimer.current = setTimeout(() => { pinToEnd(); logProof(); }, 350);
    });
  }, [logProof, pinToEnd]);
  // The dock is a sibling under the list. Keyboard height is padding on that column, so the dock stays above the keys.
  const insetH = dock + kb;
  useEffect(() => {
    const show = Keyboard.addListener('keyboardWillShow', (e) => setKb(Math.ceil(e.endCoordinates.height)));
    const hide = Keyboard.addListener('keyboardWillHide', () => setKb(0));
    return () => { show.remove(); hide.remove(); };
  }, []);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      dockRef.current = insetH;
      settle();
    });
    return () => cancelAnimationFrame(frame);
  }, [insetH, items.length, settle]);
  useEffect(() => () => { if (proofTimer.current) clearTimeout(proofTimer.current); }, []);
  useEffect(() => {
    if (!shot?.focus) return undefined;
    const frame = requestAnimationFrame(() => draft.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [shot?.focus]);

  const submit = async (t: string) => {
    setSending(true);
    setError(null);
    try {
      await conn.call('session.send', { id, input: { text: t } });
      return true;
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      if (isReachabilityError(raw)) remember(t);
      else setError(raw);
      return false;
    } finally {
      setSending(false);
    }
  };
  const send = async () => {
    const t = text.trim();
    if (!t || sending) return;
    if (!online) {
      remember(t);
      setText('');
      return;
    }
    if (await submit(t)) setText('');
  };
  useEffect(() => {
    if (!online || queued.length === 0 || flushing.current) return;
    const next = phoneOutbox.shift(id);
    setQueued(phoneOutbox.replay(id));
    if (!next) return;
    flushing.current = true;
    void submit(next).finally(() => { flushing.current = false; });
    // submit is recreated each render; the queue length is the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online, queued.length]);
  const stop = () => { void conn.call('session.interrupt', { id }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))); };
  const setMode = async (mode: PermissionModeId, confirmBypass: boolean) => {
    setSheetError(null);
    try {
      upsertSession(await conn.call('session.setMode', { id, mode, ...(confirmBypass ? { confirmBypass: true } : {}) }));
      void loadSafety(conn);
    } catch (e) {
      // IDX-1185: the host's refusal (for example "Change to Bypass on the Mac") is the message. A failure with no words stays generic.
      setSheetError(e instanceof Error && e.message ? e.message : C.settingsFailed);
    }
  };

  const mode = PERMISSION_MODES.find((m) => m.id === (session?.permissionMode ?? PHONE_REMOTE.defaultMode)) ?? PERMISSION_MODES.find((m) => m.id === PHONE_REMOTE.defaultMode);
  // A mode this app does not know (a newer Mac) still gets a word on the chip, never an empty capsule.
  const modeLabel = mode?.label ?? CN.modeFallback;
  const sendEnabled = !!text.trim() && !sending;
  const bypassOff = useBypassNoticeDismissed();
  const ink = modeInk(c, mode?.id);

  return (
    <Screen testID="screen-chat" edges={['top', 'left', 'right']}>
      <Bar title={session?.title || GLOSSARY.newChat} subtitle={[project?.name, session?.kind ? (AGENT_CHOICE_LABEL as Partial<Record<string, string>>)[session.kind] : null, session && session.status !== 'working' ? statusWord(session.status) : null].filter(Boolean).join(' · ')}
        onBack={back} action={<BarPrChip id={id} />} />
      <View style={[s.fill, { paddingBottom: kb }]}>
        <View ref={listBox} style={s.fill} collapsable={false}>
          <FlatList ref={list} style={s.fill} data={items.filter((item) => item.kind !== 'working')} keyExtractor={(item) => item.key} renderItem={({ item }) => <ThreadRow item={item} />}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void loadChat(conn, id).finally(() => setRefreshing(false)); }} tintColor={c['muted-foreground']} />}
            ListFooterComponent={<>{working ? <LiveLine messages={messages} cards={cardList} /> : null}{queued.map((q, i) => <View key={`${i}:${q}`} style={st.userWrap} testID="queued-bubble"><T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>Queued</T><View style={[st.user, hairBubble(c)]}><Prose text={q} color={c['foreground-strong']} /></View></View>)}<View ref={cardBox} collapsable={false} onLayout={settle}><ShipCard id={id} conn={conn} working={!!working} /></View></>}
            contentContainerStyle={[st.thread, { paddingBottom: dockInsetPlan(dock, dock, true).paddingBottom }]}
            scrollIndicatorInsets={{ bottom: DOCK_GAP_PT }}
            keyboardDismissMode="interactive" testID="chat-thread"
            initialNumToRender={PHONE_CHAT_V2.virtualInitial} maxToRenderPerBatch={PHONE_CHAT_V2.virtualInitial} windowSize={5}
            onLayout={(e) => { const h = e.nativeEvent.layout.height; if (h !== geom.current.layout) pinTries.current = 0; geom.current.layout = h; settle(); }}
            onScrollBeginDrag={() => { dragged.current = true; }}
            onScroll={(e) => {
              const ne = e.nativeEvent;
              const contentH = ne.contentSize?.height ?? 0;
              const viewH = ne.layoutMeasurement?.height ?? 0;
              const y = ne.contentOffset?.y ?? 0;
              geom.current = { content: contentH, layout: viewH, offset: y };
              if (contentH <= 0) return;
              const gap = pxFromEnd(contentH, viewH, y);
              // Until the reader drags, a dock or footer resize is not them leaving the end.
              const near = !dragged.current || sticksToEnd(gap) || gap <= DOCK_GAP_PT + SPACE.sm;
              stick.current = near;
              if (near) setShowJump(false);
              else setShowJump(true);
              if (near && shortOfEnd(contentH, viewH, y)) pinToEnd();
            }}
            scrollEventThrottle={32}
            onContentSizeChange={(_w, h) => { if (h !== geom.current.content) pinTries.current = 0; geom.current.content = h; settle(); }} />
          {showJump ? (
            <Press label={C.jumpLatest} onPress={() => { stick.current = true; setShowJump(false); list.current?.scrollToEnd({ animated: true }); }}
              testID="jump-latest" hitSlop={0} style={[st.jump, { bottom: SPACE.md, backgroundColor: c.card, borderColor: c.separator }]}>
              <Chevron color={c.foreground} dir="down" size={SPACE.md} />
              <T style={[TYPE.footnote, { color: c.foreground }]}>{C.jumpLatest}</T>
            </Press>
          ) : null}
        </View>
        <View
          testID="chat-dock"
          onLayout={(e) => {
            const h = Math.ceil(e.nativeEvent.layout.height);
            if (h === dock) return;
            setDock(h);
          }}
          style={{ backgroundColor: c.background }}
        >
        {first ? (
          <View style={st.pinnedInner} testID="pinned-approval">
            <Approval key={first.id} p={first} sessionId={id} conn={conn} more={pending.length - 1} cap={keyboardUp ? PHONE_CHAT_V2.pinnedMaxPt / 2 : Math.max(PHONE_CHAT_V2.pinnedMaxPt, Math.round(height * PINNED_SHARE))} />
          </View>
        ) : (
          // IDX-916: the last request here was answered and another chat waits: offer it, never open it.
          answeredHere.current ? <NextWaiting sessionId={id} /> : null
        )}
        <View style={[st.composer, { backgroundColor: c.background, paddingBottom: keyboardUp ? SPACE.sm : Math.max(insets.bottom, SPACE.sm) }]}>
          {/* The bar's line already says the Mac is not reachable; here only what that means for the message box. */}
          {offline ? <T style={[TYPE.footnote, st.status, { color: c['muted-foreground'] }]} testID="offline-reason">{queued.length > 0 ? CN.queued(queued.length) : CN.offline}</T> : null}
          {error ? <View style={st.status}><RpcNote raw={error} /></View> : null}
          {mode?.id === 'bypass' && !bypassOff ? (
            <Notice variant="info" testID="bypass-notice" text={bypassAsksSentence(safety.bypassHeld ?? [])}
              action={{ label: "Don't show again", onPress: dismissBypassNotice, testID: 'bypass-notice-off' }}
              onDismiss={dismissBypassNotice} dismissLabel="Close" />
          ) : null}
          <View style={[st.box, { backgroundColor: c.message, borderColor: c.separator }]}>
            <Textarea ref={draft} style={[st.input, { backgroundColor: 'transparent', borderWidth: 0, borderRadius: 0 }]} value={text} onChangeText={setText}
              placeholder={A.messagePlaceholder} accessibilityLabel={A.messagePlaceholder} testID="composer" />
            <View style={st.meta}>
              <Press label={`${C.model}: ${label.full}`} onPress={() => setSettings(true)} testID="chip-model"
                style={st.chip}>
                <T style={[TYPE.footnote, s.shrink, { color: c.foreground }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE}>{label.chip}</T>
                <Chevron color={c['muted-foreground']} dir="down" size={SPACE.sm + SPACE.xs} />
              </Press>
              <Press label={`${C.modeHeading}: ${modeLabel}`} onPress={() => setSettings(true)} testID="chip-mode"
                style={[st.chip, ink.danger ? { backgroundColor: ink.bg } : null]}>
                <T style={[TYPE.footnote, s.shrink, { color: ink.fg }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE}>{modeLabel}</T>
                <Chevron color={ink.danger ? ink.fg : c['muted-foreground']} dir="down" size={SPACE.sm + SPACE.xs} />
              </Press>
              <View style={s.grow} />
              {working ? (
                <Press label={A.stop} onPress={stop} testID="stop" style={st.round}>
                  <Icon name="stop" color={c.foreground} size={SPACE.lg} />
                </Press>
              ) : null}
              {!working || text.trim() !== '' ? (
                <Press label={offline ? CN.offline : A.send} disabled={!sendEnabled}
                  onPress={() => void send()} testID="send"
                  style={[st.round, { opacity: sendEnabled ? 1 : 0.35 }]}>
                  <Icon name="arrow-up" color={c.foreground} size={SPACE.lg} />
                </Press>
              ) : null}
            </View>
          </View>
        </View>
        </View>
      </View>
      <SettingsSheet visible={settings} onClose={() => { setSettings(false); setSheetError(null); }} session={session} safety={safety}
        modelName={label.full} models={Object.entries(names).map(([modelId, modelLabelText]) => ({ id: modelId, label: modelLabelText }))}
        onModel={(model) => { void conn.call('session.setModel', { id, model }).then((next) => upsertSession(next)).catch(() => setSheetError(C.settingsFailed)); }}
        onMode={(m, ok) => void setMode(m, ok)} error={sheetError} />
    </Screen>
  );
}

function ThreadRow({ item }: { item: ThreadItem }) {
  const { c } = useTheme();
  if (item.kind === 'user') {
    // IDX-1166: line comments sent from the Mac are one "Review comments (n)" bubble; the note put in front of a message after a revert is a muted line.
    return (
      <View style={st.userWrap}>
        {item.agentNote ? <AgentNote label={item.agentNote.label} note={item.agentNote.note} /> : null}
        {item.text ? (
          <View style={[st.user, hairBubble(c)]} testID="msg-user">
            {item.comments ? <ReviewBubble comments={item.comments} text={item.text} /> : <Prose text={item.text} color={c['foreground-strong']} />}
          </View>
        ) : null}
      </View>
    );
  }
  if (item.kind === 'stream') return <View style={st.agent}><Prose text={item.text} /></View>;
  if (item.kind === 'working') return null;
  const answer = item.pieces.flatMap((p) => (p.kind === 'prose' ? [p.text] : [])).join('\n').trim();
  return (
    <ContextMenu triggerTestID="msg-agent" style={st.agent} items={answer ? [
      { id: 'copy', title: C.copyAnswer, onPress: () => void copyText(answer) },
      { id: 'share', title: C.share, onPress: () => void Share.share({ message: answer }) },
    ] : []}>
      {item.pieces.map((p) => {
        if (p.kind === 'prose') return <Prose key={p.key} text={p.text} />;
        if (p.kind === 'card') return <ToolCard key={p.key} card={p.card} />;
        if (p.kind === 'fold') return <FoldLine key={p.key} cards={p.cards} label={p.label} />;
        return <T key={p.key} style={[TYPE.footnote, { color: p.tone === 'error' ? c['danger-text'] : c['muted-foreground'] }]}>{p.text}</T>;
      })}
    </ContextMenu>
  );
}

function LiveLine({ messages, cards }: { messages: readonly { role: string; ts: number }[]; cards: readonly ToolCardData[] }) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const line = workingLine(messages, cards, now);
  return (
    <View testID="live-line">
      <Press label={line} onPress={() => setOpen((o) => !o)} testID="live-line-toggle" hitSlop={0} style={st.working}>
        <View accessibilityElementsHidden style={[st.ring, { borderColor: c['muted-foreground'] }]} />
        <T style={[TYPE.footnote, TYPE.num, s.shrink, { color: c['muted-foreground'] }]}>{line}</T>
      </Press>
      {open ? (
        <View testID="live-steps">
          {cards.map((card) => <T key={card.id} style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{stepTitle(card.name, card.input)}</T>)}
        </View>
      ) : null}
    </View>
  );
}

function AgentNote({ label, note }: { label: string; note: string }) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <View style={st.noteWrap} testID="agent-note">
      <Press state={{ expanded: open }} onPress={() => setOpen((o) => !o)} style={st.noteTap} testID="agent-note-toggle" hitSlop={0}>
        <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{label}</T>
      </Press>
      {open ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{note}</T> : null}
    </View>
  );
}

function ReviewBubble({ comments, text }: { comments: { label: string; items: readonly { id: string; path: string; line: number; text: string }[] }; text: string }) {
  const { c } = useTheme();
  const [full, setFull] = useState(false);
  return (
    <View style={{ gap: SPACE.xs }} testID="review-comments-bubble">
      <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{comments.label}</T>
      {comments.items.map((x) => (
        <View key={x.id} style={st.commentRow}>
          <T style={[TYPE.code, { color: c['muted-foreground'] }]}>{commentRef(x)}</T>
          <T style={[TYPE.subhead, s.shrink, { color: c['foreground-strong'] }]} numberOfLines={2}>{x.text}</T>
        </View>
      ))}
      <TextButton inline expanded={full} label={PHONE_WEB.copy.changes.showFullMessage} onPress={() => setFull((f) => !f)} testID="review-full-toggle" />
      {full ? <Prose text={text} color={c['foreground-strong']} /> : null}
    </View>
  );
}

function FoldLine({ cards, label }: { cards: readonly ToolCardData[]; label: string }) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <View testID="tool-fold">
      <Press state={{ expanded: open }} label={label} onPress={() => setOpen((o) => !o)} testID="tool-fold-toggle" hitSlop={0}
        style={st.fold}>
        <T style={[TYPE.footnote, s.shrink, { color: c['muted-foreground'] }]}>{label}</T>
        <Chevron color={c['muted-foreground']} dir={open ? 'up' : 'down'} size={SPACE.md} />
      </Press>
      {open ? <View style={st.foldBody}>{cards.map((card) => <ToolCard key={card.id} card={card} />)}</View> : null}
    </View>
  );
}

const ROUND = HIT - SPACE.xs * 2;
/** The user line is a hairline bubble: the canvas shows through, one border, radius xl. */
function hairBubble(c: { border: string }): { backgroundColor: string; borderColor: string } {
  return { backgroundColor: 'transparent', borderColor: c.border };
}
const st = StyleSheet.create({
  thread: { paddingHorizontal: SPACE.lg, paddingTop: SPACE.lg, gap: SPACE.lg },
  user: { alignSelf: 'flex-end', maxWidth: '85%', paddingHorizontal: SPACE.md, paddingVertical: SPACE.sm, borderRadius: RADIUS.bubble, gap: SPACE.sm, borderWidth: HAIRLINE },
  agent: { gap: SPACE.sm },
  userWrap: { alignItems: 'flex-end', gap: SPACE.xs },
  noteWrap: { maxWidth: '85%', gap: SPACE.xs, alignItems: 'flex-end' },
  noteTap: { minHeight: HIT, justifyContent: 'center' },
  commentRow: { flexDirection: 'row', gap: SPACE.sm, alignItems: 'baseline' },
  working: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: HIT },
  ring: { width: 12, height: 12, borderRadius: 6, borderWidth: HAIRLINE },
  pinned: { flexGrow: 0 },
  pinnedInner: { paddingHorizontal: SPACE.md, paddingBottom: SPACE.sm },
  composer: { paddingHorizontal: SPACE.md, paddingTop: SPACE.xs, gap: SPACE.xs },
  status: { paddingHorizontal: SPACE.sm },
  box: { borderWidth: HAIRLINE, borderRadius: RADIUS.card, paddingTop: SPACE.xs, paddingBottom: SPACE.sm, paddingHorizontal: SPACE.sm, gap: SPACE.xs },
  meta: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md },
  chip: { minHeight: 28, maxWidth: '46%', flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, paddingHorizontal: SPACE.sm, borderRadius: RADIUS.control, flexShrink: 1 },
  input: { minHeight: ROUND, maxHeight: TYPE.body.lineHeight! * 6, paddingHorizontal: SPACE.sm, paddingTop: SPACE.sm, paddingBottom: SPACE.xs },
  round: { width: ROUND, height: ROUND, borderRadius: ROUND / 2, alignItems: 'center', justifyContent: 'center' },
  jump: { position: 'absolute', alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, minHeight: HIT - SPACE.sm, paddingHorizontal: SPACE.md, borderRadius: RADIUS.pill, borderWidth: HAIRLINE },
  fold: { minHeight: 28, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, paddingHorizontal: SPACE.xs },
  foldBody: { gap: SPACE.sm, marginTop: SPACE.sm },
});
