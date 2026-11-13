import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, useWindowDimensions, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, Share, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { File, Paths } from 'expo-file-system';
import { commentRef, createOutbox, isReachabilityError, repairReplays, modelLabel, retryDelay, stepTitle, sticksToEnd, threadItems, toolCardsOf, pxFromEnd, type Connection, type OutboxStorage, type ThreadItem, type ToolCardData } from '@idx/phone-core';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { AGENT_CHOICE_LABEL, GLOSSARY, PHONE_CHAT_V2, PHONE_REMOTE, PERMISSION_MODES, UNITS, type PermissionModeId } from '@idx/protocol/config';
import { Approval } from '../chat/Approval';
import { NextWaiting } from '../chat/NextWaiting';
import { RpcNote } from '../chat/RpcNote';
import { BarPrChip, ShipCard, useChatPr } from '../chat/ShipCard';
import { SettingsSheet } from '../chat/SettingsSheet';
import { ToolCard } from '../chat/ToolCard';
import { loadChat, loadSafety } from '../net';
import { back, go, upsertSession, useApp } from '../store';
import { CHROME_SCALE, HAIRLINE, HIT, MAX_SCALE, MEDIUM, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { Bar, Screen, s, statusWord, useKeyboardUp } from '../ui';
import { Chevron, ContextMenu, Icon, Press, T, Textarea, TextButton } from '../kit';
import { Prose, copyText } from './ChatParts';
import { ModeBars, modeInk } from '../ModeMark';

const A = PHONE_REMOTE.app;
const C = PHONE_CHAT_V2.copy;
const CN = PHONE_NATIVE.chat;
/** The pinned request may take up to this share of the screen, so a serious one shows its reason, command and answer without a scroll (the old cap while typing). */
const PINNED_SHARE = 0.42;

const OUTBOX_KEY = 'idx-phone-outbox';
const OUTBOX_FILE = 'idx-outbox.json';
let outboxRaw = '';
let diskValue: string | null = null;
let diskGen = 0;
let diskPumping = false;
let diskExitGen = 0;
let diskTail: Promise<void> = Promise.resolve();

function outboxFile(): File {
  return new File(Paths.cache, OUTBOX_FILE);
}

function readOutboxDisk(): string {
  try {
    const f = outboxFile();
    if (!f.exists) return '';
    const sync = (f as File & { textSync?: () => string }).textSync;
    if (typeof sync !== 'function') return '';
    const text = sync.call(f);
    return typeof text === 'string' ? text : '';
  } catch {
    return '';
  }
}

function startDiskPump(): void {
  if (diskPumping) return;
  diskPumping = true;
  const run = async (): Promise<void> => {
    try {
      for (;;) {
        const gen = diskGen;
        const value = diskValue;
        try {
          const f = outboxFile();
          if (value === null) { if (f.exists) f.delete(); }
          else await f.write(value);
        } catch { /* no disk in tests */ }
        if (gen === diskGen) { diskExitGen = gen; return; }
      }
    } finally {
      diskPumping = false;
      if (diskGen !== diskExitGen) startDiskPump();
    }
  };
  diskTail = diskTail.then(run, run);
}

function persistDisk(value: string | null): void {
  diskValue = value;
  diskGen += 1;
  startDiskPump();
}

try { outboxRaw = readOutboxDisk(); } catch { outboxRaw = ''; }

const outboxStorage: OutboxStorage = {
  getItem: () => (outboxRaw ? outboxRaw : null),
  setItem: (_key, value) => {
    outboxRaw = value;
    persistDisk(value);
  },
  removeItem: () => {
    outboxRaw = '';
    persistDisk(null);
  },
};
/** IDX-1185 PH-59: queued sends survive leaving the chat. The file is read at launch and writes cannot finish out of order. */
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

/**
 * IDX-746 P6, IDX-807: tool cards, a pinned approval (capped, scrolls inside, stays above the keyboard), model and mode chips,
 * Stop in place of Send while it works. The thread stays where the reader is, folds finished tool steps, and virtualises long chats.
 */
export function ChatV2({ id, conn }: { id: string; conn: Connection }) {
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
  const [boundId, setBoundId] = useState(id);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [settings, setSettings] = useState(false);
  const [queued, setQueued] = useState<readonly string[]>(() => phoneOutbox.replay(id));
  const [refreshing, setRefreshing] = useState(false);
  const [kick, setKick] = useState(0);
  const [names, setNames] = useState<Record<string, string>>({});
  const [showJump, setShowJump] = useState(false);
  const stick = useRef(true);
  const list = useRef<FlatList<ThreadItem>>(null);
  const answeredHere = useRef(false);
  const idRef = useRef(id);
  const inflight = useRef<string | null>(null);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  idRef.current = id;
  // The open chat changed. State from the previous chat is cleared for the next render, and this render
  // already shows the new chat: a queued line or a draft must not stay on screen for one paint (or longer,
  // if that state update is dropped).
  const switched = boundId !== id;
  if (switched) {
    setBoundId(id);
    setText('');
    setError(null);
    setSheetError(null);
    setSending(false);
    setQueued(phoneOutbox.replay(id));
    answeredHere.current = false;
  }
  const shownText = switched ? '' : text;
  const shownError = switched ? null : error;
  const shownQueued = switched ? phoneOutbox.replay(id) : queued;
  useEffect(() => {
    if (boundId === id) return;
    setBoundId(id);
    setText('');
    setError(null);
    setSheetError(null);
    setSending(false);
    setQueued(phoneOutbox.replay(id));
    answeredHere.current = false;
  }, [boundId, id]);
  const rememberFor = (sessionId: string, t: string) => {
    phoneOutbox.enqueue(sessionId, t);
    if (idRef.current === sessionId) setQueued(phoneOutbox.replay(sessionId));
  };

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
  if (first) answeredHere.current = true;
  useChatPr(conn, id, !!working);
  const offline = !online;
  const label = modelLabel(session?.model, names, CN.modelFallback);

  const followIfStuck = useCallback(() => {
    if (stick.current) list.current?.scrollToEnd({ animated: false });
    else setShowJump(true);
  }, []);

  const send = async () => {
    const t = shownText.trim();
    if (!t || sending) return;
    const sessionId = id;
    if (!online) {
      rememberFor(sessionId, t);
      setText('');
      return;
    }
    setSending(true);
    setError(null);
    try {
      await conn.call('session.send', { id: sessionId, input: { text: t } });
      if (idRef.current === sessionId) setText('');
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      if (isReachabilityError(raw)) {
        rememberFor(sessionId, t);
        if (idRef.current === sessionId) setText('');
      } else if (idRef.current === sessionId) setError(raw);
    } finally {
      if (idRef.current === sessionId) setSending(false);
    }
  };
  useEffect(() => {
    const sessionId = id;
    const mine = phoneOutbox.replay(sessionId);
    if (!online || mine.length === 0) return;
    const next = mine[0];
    if (!next) return;
    const token = `${sessionId}\0${next}\0${mine.length}`;
    if (inflight.current === token) return;
    inflight.current = token;
    let live = true;
    setSending(true);
    setError(null);
    void (async () => {
      let outcome: 'ok' | 'reach' | 'fail' = 'fail';
      let message = '';
      try {
        await conn.call('session.send', { id: sessionId, input: { text: next } });
        outcome = 'ok';
      } catch (e) {
        message = e instanceof Error ? e.message : String(e);
        outcome = isReachabilityError(message) ? 'reach' : 'fail';
      }
      if (phoneOutbox.replay(sessionId)[0] !== next) {
        if (inflight.current === token) inflight.current = null;
        if (live && idRef.current === sessionId) setSending(false);
        return;
      }
      if (outcome === 'reach') {
        if (inflight.current === token) inflight.current = null;
        if (!live || idRef.current !== sessionId) return;
        setSending(false);
        retryTimer.current = setTimeout(() => setKick((k) => k + 1), retryDelay(0));
        return;
      }
      phoneOutbox.shift(sessionId);
      if (inflight.current === token) inflight.current = null;
      if (!live || idRef.current !== sessionId) return;
      setQueued(phoneOutbox.replay(sessionId));
      setSending(false);
      if (outcome === 'fail') setError(message);
    })();
    return () => {
      live = false;
      if (retryTimer.current) {
        clearTimeout(retryTimer.current);
        retryTimer.current = null;
      }
    };
  }, [online, queued, id, kick, conn]);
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
  const sendEnabled = !!shownText.trim() && !(switched ? false : sending);

  return (
    <Screen testID="screen-chat" edges={['top', 'left', 'right']}>
      <Bar title={session?.title || GLOSSARY.newChat} subtitle={[project?.name, session?.kind ? (AGENT_CHOICE_LABEL as Partial<Record<string, string>>)[session.kind] : null, session && session.status !== 'working' ? statusWord(session.status) : null].filter(Boolean).join(' · ')}
        onBack={back} action={<BarPrChip id={id} />} />
      <KeyboardAvoidingView style={s.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={s.fill}>
        <View style={[s.fill, { overflow: 'hidden' }]}>
          <FlatList ref={list} style={s.fill} data={items.filter((item) => item.kind !== 'working')} keyExtractor={(item) => item.key} renderItem={({ item }) => <ThreadRow item={item} />}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void loadChat(conn, id).finally(() => setRefreshing(false)); }} tintColor={c['muted-foreground']} />}
            extraData={`${id}\0${shownQueued.join('\n')}\0${shownText}`}
            ListFooterComponent={<>{working ? <LiveLine messages={messages} cards={cardList} /> : null}{shownQueued.map((q, i) => <View key={`${id}:${i}:${q}`} style={st.userWrap} testID="queued-bubble"><T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>Queued</T><View style={[st.user, { backgroundColor: c.message }]}><Prose text={q} color={c['foreground-strong']} /></View></View>)}<ShipCard id={id} conn={conn} working={!!working} /></>}
            contentContainerStyle={[st.thread, { paddingBottom: SPACE.lg }]} keyboardDismissMode="interactive" testID="chat-thread"
            initialNumToRender={PHONE_CHAT_V2.virtualInitial} maxToRenderPerBatch={PHONE_CHAT_V2.virtualInitial} windowSize={5}
            onScroll={(e) => {
              const ne = e.nativeEvent;
              const contentH = ne.contentSize?.height ?? 0;
              const viewH = ne.layoutMeasurement?.height ?? 0;
              const y = ne.contentOffset?.y ?? 0;
              if (contentH <= 0) return;
              const near = sticksToEnd(pxFromEnd(contentH, viewH, y));
              stick.current = near;
              if (near) setShowJump(false);
              else setShowJump(true);
            }}
            scrollEventThrottle={32}
            onContentSizeChange={followIfStuck} />
          {showJump ? (
            <Press label={C.jumpLatest} onPress={() => { stick.current = true; setShowJump(false); list.current?.scrollToEnd({ animated: true }); }}
              testID="jump-latest" hitSlop={0} style={[st.jump, { backgroundColor: c.card, borderColor: c.separator }]}>
              <Chevron color={c.foreground} dir="down" size={SPACE.md} />
              <T style={[TYPE.footnote, { color: c.foreground }]}>{C.jumpLatest}</T>
            </Press>
          ) : null}
        </View>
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
          {offline ? <T style={[TYPE.footnote, st.status, { color: c['muted-foreground'] }]} testID="offline-reason">{shownQueued.length > 0 ? CN.queued(shownQueued.length) : CN.offline}</T> : null}
          {shownError ? <View style={st.status}><RpcNote raw={shownError} /></View> : null}
          <View style={[st.box, { backgroundColor: c.card, borderColor: c.separator }]}>
            <Textarea style={[st.input, { backgroundColor: 'transparent', borderWidth: 0, borderRadius: 0 }]} value={shownText} onChangeText={setText}
              placeholder={A.messagePlaceholder} accessibilityLabel={A.messagePlaceholder} testID="composer" />
            <View style={st.meta}>
              <Press label={`${C.model}: ${label.full}`} hint={label.full} onPress={() => setSettings(true)} testID="chip-model"
                style={[st.chip, { backgroundColor: c.muted }]}>
                <T style={[TYPE.footnote, MEDIUM, s.shrink, { color: c.foreground }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE}>{label.chip}</T>
                <Chevron color={c['muted-foreground']} dir="down" size={SPACE.sm + SPACE.xs} />
              </Press>
              <Press label={`${C.modeHeading}: ${modeLabel}`} onPress={() => setSettings(true)} testID="chip-mode"
                style={[st.chip, { backgroundColor: modeInk(c, mode?.id).bg ?? c.muted }]}>
                <T style={[TYPE.footnote, MEDIUM, s.shrink, { color: modeInk(c, mode?.id).fg }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE}>{modeLabel}</T>
                {mode ? <ModeBars mode={mode.id} color={modeInk(c, mode.id).fg} /> : null}
                <Chevron color={c['muted-foreground']} dir="down" size={SPACE.sm + SPACE.xs} />
              </Press>
              <View style={s.grow} />
              {working ? (
                <Press label={A.stop} onPress={stop} testID="stop" style={[st.round, { backgroundColor: c['danger-surface'] }]}>
                  <Icon name="stop" color={c['danger-text']} size={SPACE.xl} />
                </Press>
              ) : null}
              {!working || shownText.trim() !== '' ? (
                <Press label={offline ? CN.offline : A.send} disabled={!sendEnabled}
                  onPress={() => void send()} testID="send"
                  style={[st.round, { backgroundColor: sendEnabled ? c.accent : c.muted }]}>
                  <Icon name="arrow-up" color={sendEnabled ? c['on-accent'] : c['subtle-foreground']} size={SPACE.xl} />
                </Press>
              ) : null}
            </View>
          </View>
        </View>
        </View>
      </KeyboardAvoidingView>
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
          <View style={[st.user, { backgroundColor: c.message }]} testID="msg-user">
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
        style={[st.fold, { backgroundColor: c.card, borderColor: c.separator }]}>
        <T style={[TYPE.footnote, s.shrink, { color: c['muted-foreground'] }]}>{label}</T>
        <Chevron color={c['muted-foreground']} dir={open ? 'up' : 'down'} size={SPACE.md} />
      </Press>
      {open ? <View style={st.foldBody}>{cards.map((card) => <ToolCard key={card.id} card={card} />)}</View> : null}
    </View>
  );
}

const ROUND = HIT - SPACE.xs * 2;
const st = StyleSheet.create({
  thread: { paddingHorizontal: SPACE.lg, paddingVertical: SPACE.lg, gap: SPACE.lg },
  user: { alignSelf: 'flex-end', maxWidth: '85%', paddingHorizontal: SPACE.md + SPACE.xs, paddingVertical: SPACE.sm + SPACE.xs / 2, borderRadius: RADIUS.bubble, gap: SPACE.sm },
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
  box: { borderWidth: HAIRLINE, borderRadius: RADIUS.bubble, paddingTop: SPACE.xs, paddingBottom: SPACE.sm, paddingHorizontal: SPACE.sm, gap: SPACE.xs },
  meta: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  chip: { minHeight: ROUND - SPACE.xs, maxWidth: '40%', flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, paddingHorizontal: SPACE.md, borderRadius: RADIUS.pill, flexShrink: 1 },
  input: { minHeight: ROUND, maxHeight: TYPE.body.lineHeight! * 6, paddingHorizontal: SPACE.sm, paddingTop: SPACE.sm, paddingBottom: SPACE.xs },
  round: { width: ROUND, height: ROUND, borderRadius: ROUND / 2, alignItems: 'center', justifyContent: 'center' },
  jump: { position: 'absolute', alignSelf: 'center', bottom: SPACE.md, flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, minHeight: HIT - SPACE.sm, paddingHorizontal: SPACE.md, borderRadius: RADIUS.pill, borderWidth: HAIRLINE },
  fold: { minHeight: HIT - SPACE.sm, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, paddingHorizontal: SPACE.md, borderRadius: RADIUS.control, borderWidth: HAIRLINE },
  foldBody: { gap: SPACE.sm, marginTop: SPACE.sm },
});
