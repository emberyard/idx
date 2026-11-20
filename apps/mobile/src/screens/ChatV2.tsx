import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, Share, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { File, Paths } from 'expo-file-system';
import { commentRef, createOutbox, isReachabilityError, repairReplays, modelLabel, stepTitle, sticksToEnd, stepTitleNow, threadItems, toolCardsOf, pxFromEnd, type Connection, type OutboxStorage, type ThreadItem, type ToolCardData } from '@idx/phone-core';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { AGENT_CHOICE_LABEL, GLOSSARY, PHONE_CHAT_V2, PHONE_REMOTE, PERMISSION_MODES, UNITS, type PermissionModeId } from '@idx/protocol/config';
import { Approval } from '../chat/Approval';
import { decisionScroll } from './decisionScroll';
import { NextWaiting } from '../chat/NextWaiting';
import { RpcNote } from '../chat/RpcNote';
import { BarPrChip, ShipCard, useChatPr } from '../chat/ShipCard';
import { SettingsSheet } from '../chat/SettingsSheet';
import { StopButton } from '../chat/StopButton';
import { ToolCard } from '../chat/ToolCard';
import { VoiceLane, VoiceMic } from '../chat/VoiceNote';
import { loadSpeech, sendStraightAway, useVoiceNote } from '../chat/voice';
import { joinVoiceText } from '@idx/protocol/config-voice';
import { voiceStatusWords } from '@idx/phone-core';
import { loadChat, loadSafety } from '../net';
import { back, go, upsertSession, useApp } from '../store';
import { CHROME_SCALE, HAIRLINE, HIT, MAX_SCALE, MEDIUM, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { Bar, Screen, s, statusWord, useKeyboardUp } from '../ui';
import { Button, Chevron, ContextMenu, Icon, Loader, Press, T, Textarea, TextButton } from '../kit';
import { Prose, copyText } from './ChatParts';
import { phoneOutbox } from '../outbox';
import { ModeBars, modeInk } from '../ModeMark';

const A = PHONE_REMOTE.app;
const C = PHONE_CHAT_V2.copy;
const CN = PHONE_NATIVE.chat;
export { phoneOutbox };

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

/** IDX-1185 PH-40: the live line. The running step in present tense, then how long this turn has run. */
export function workingParts(messages: readonly { role: string; ts: number }[], cards: readonly ToolCardData[], now: number): { step: string; age: string | null } {
  const since = [...messages].reverse().find((m) => m.role === 'user' && !(m as { queued?: boolean }).queued)?.ts ?? null;
  // Present tense, and only a step that really is running: a finished step must not stand in as the live one.
  const running = cards.filter((c) => c.state === 'running');
  const card = running[running.length - 1];
  // Several steps at once (parallel reads) say how many; the list is one tap away.
  const step = running.length > 1 ? C.runningMany(running.length) : card ? stepTitleNow(card.name, card.input) : null;
  const age = since !== null && now - since >= UNITS.secondMs ? elapsed(now - since) : null;
  return { step: step ?? PHONE_REMOTE.app.working, age };
}

export function workingLine(messages: readonly { role: string; ts: number }[], cards: readonly ToolCardData[], now: number): string {
  const { step, age } = workingParts(messages, cards, now);
  return [step, age].filter(Boolean).join(' \u00b7 ');
}

/**
 * Tool cards, a decision in the thread (never over it), model and mode chips,
 * Stop in place of Send while it works. The thread stays where the reader is, folds finished tool steps, and virtualises long chats.
 */
export function ChatV2({ id, conn }: { id: string; conn: Connection }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const keyboardUp = useKeyboardUp();
  const session = useApp((x) => x.sessions[id]);
  const project = useApp((x) => (session ? x.projects.find((p) => p.id === session.projectId) : undefined));
  const chat = useApp((x) => x.chats[id]);
  const safety = useApp((x) => x.safety);
  const online = useApp((x) => x.conn === 'online');
  const unread = useApp((x) => x.attention.some((a) => a.sessionId === id && a.kind === 'done'));
  const [text, setText] = useState('');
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
  // A tall footer (wrapped decisions) grows after the first paint. An onScroll
  // at offset 0 must not unpin before the user has dragged, or scroll-to-end never runs.
  const dragged = useRef(false);
  const flushing = useRef(false);
  const list = useRef<FlatList<ThreadItem>>(null);
  // One pending follow at a time (a frame after the last layout), cleared on the next follow and on unmount.
  const followFrame = useRef<ReturnType<typeof requestAnimationFrame> | null>(null);
  useEffect(() => { dragged.current = false; stick.current = true; }, [id]);
  useEffect(() => () => { if (followFrame.current !== null) cancelAnimationFrame(followFrame.current); }, []);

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
  // The running step is the live line's (present tense, spinner); the thread holds only steps that finished or failed, so no step shows twice.
  const threadCards = useMemo(() => (working ? new Map([...cards].filter(([, card]) => card.state !== 'running')) : cards), [cards, working]);
  const items = useMemo(() => threadItems(messages, threadCards, streaming, !!working), [messages, threadCards, streaming, working]);
  const pending = chat?.pending ?? [];
  const first = pending[0];
  // A request was waiting in this chat while it was open: once it is answered, "next waiting" may show.
  const answeredHere = useRef(false);
  if (first) answeredHere.current = true;
  useChatPr(conn, id, !!working);
  const offline = !online;
  const who = session?.kind ? (AGENT_CHOICE_LABEL as Partial<Record<string, string>>)[session.kind] : undefined;
  const label = modelLabel(session?.model, names, who ? CN.modelDefault(who) : CN.modelFallback);

  // A decision that arrives sits at the end of the thread: bring it into view.
  // The card is the last thing in the thread. When all of it fits, the end shows it; when it does not, its TOP is shown (risk, title, question), never the files card or only its buttons.
  const firstId = first?.id;
  const box = useRef({ contentH: 0, viewH: 0, footerH: 0, cardY: 0, cardH: 0 });
  const shownFor = useRef<string | undefined>(undefined);
  const showDecision = useCallback(() => {
    const b = box.current;
    if (!firstIdRef.current || !b.cardH || !b.viewH) return;
    const to = decisionScroll({ ...b, padBottom: SPACE.lg, margin: SPACE.md });
    stick.current = to.kind === 'end';
    if (to.kind === 'end') list.current?.scrollToEnd({ animated: false });
    else list.current?.scrollToOffset({ offset: to.y, animated: false });
    shownFor.current = firstIdRef.current;
  }, []);
  const firstIdRef = useRef<string | undefined>(firstId);
  firstIdRef.current = firstId;
  useEffect(() => {
    if (!firstId) { shownFor.current = undefined; return undefined; }
    stick.current = true;
    const t = setTimeout(showDecision, 120);
    return () => clearTimeout(t);
  }, [firstId, showDecision]);

  const followIfStuck = useCallback(() => {
    if (firstIdRef.current && shownFor.current !== firstIdRef.current) { showDecision(); return; }
    if (stick.current) {
      list.current?.scrollToEnd({ animated: false });
      // The decision rows measure their width after the first paint and grow the footer. Every growth fires this again;
      // one more scroll a frame after the last layout lands on the true end.
      if (followFrame.current !== null) cancelAnimationFrame(followFrame.current);
      followFrame.current = requestAnimationFrame(() => { followFrame.current = null; if (stick.current) list.current?.scrollToEnd({ animated: false }); });
    } else setShowJump(true);
  }, [showDecision]);

  const submit = async (t: string) => {
    setSending(true);
    setError(null);
    try {
      await conn.call('session.send', { id, input: { text: t } });
      phoneOutbox.clearFailed(id);
      return true;
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      if (isReachabilityError(raw)) remember(t);
      else { setError(raw); phoneOutbox.markFailed(id); }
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
  // A failed run: the plain sentence is on the failed step above; here are the two ways on.
  const failed = session?.status === 'error' && !working;
  const retry = () => {
    const last = [...messages].reverse().find((x) => x.role === 'user');
    const lastText = last?.parts.map((p) => (p.type === 'text' ? p.text : '')).join('\n').trim();
    if (lastText) void submit(lastText);
  };
  const askFix = () => { void submit(C.askFixText); };
  // IDX-1247: voice notes. Apple's speech on this iPhone first; the Mac turns the recording into text when the iPhone could not.
  const speech = useMemo(() => loadSpeech(), []);
  const voice = useVoiceNote({
    speech,
    call: (m, p, opts) => conn.call(m, p, opts),
    macReady: async () => {
      const r = await conn.call('voice.status', {});
      return r.ready ? { ready: true } : { ready: false, message: voiceStatusWords(r.reason) };
    },
    onText: (said) => {
      if (sendStraightAway() && !text.trim() && !offline && !sending) { void submit(said).then((ok) => { if (!ok) setText(said); }); return; }
      setText((cur) => joinVoiceText(cur, said));
    },
  });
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

  return (
    <Screen testID="screen-chat" edges={['top', 'left', 'right']}>
      <Bar title={session?.title || GLOSSARY.newChat} subtitle={[project?.name, session?.kind ? (AGENT_CHOICE_LABEL as Partial<Record<string, string>>)[session.kind] : null, session && session.status !== 'working' ? statusWord(session.status) : null].filter(Boolean).join(' · ')}
        onBack={back} action={<BarPrChip id={id} />} />
      <KeyboardAvoidingView style={s.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={s.fill}>
        <View style={[s.fill, { overflow: 'hidden' }]}>
          <FlatList ref={list} style={s.fill} data={items.filter((item) => item.kind !== 'working' && !(item.kind === 'user' && item.queued))} keyExtractor={(item) => item.key} renderItem={({ item }) => <ThreadRow item={item} />}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void loadChat(conn, id).finally(() => setRefreshing(false)); }} tintColor={c['muted-foreground']} />}
            ListFooterComponent={<View onLayout={(e) => { box.current.footerH = e.nativeEvent.layout.height; }}>{working ? <LiveLine messages={messages} cards={cardList} /> : null}{items.some((item) => item.kind === 'user' && item.queued) || queued.length > 0 ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{PHONE_WEB.copy.willSend}</T> : null}{items.filter((item) => item.kind === 'user' && item.queued).map((item) => <ThreadRow key={item.key} item={item} />)}{queued.map((q, i) => <View key={`${i}:${q}`} style={st.userWrap} testID="queued-bubble"><T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>Queued</T><View style={[st.user, { backgroundColor: c.message }]}><Prose text={q} color={c['foreground-strong']} /></View></View>)}{failed ? <RunFailed onRetry={retry} onAskFix={askFix} /> : null}<ShipCard id={id} conn={conn} working={!!working} />{first ? <View style={st.flowCard} testID="flow-approval" onLayout={(e) => { box.current.cardY = e.nativeEvent.layout.y; box.current.cardH = e.nativeEvent.layout.height; showDecision(); }}><Approval key={first.id} p={first} sessionId={id} conn={conn} more={pending.length - 1} /></View> : answeredHere.current ? <NextWaiting sessionId={id} /> : null}</View>}
            contentContainerStyle={[st.thread, { paddingBottom: SPACE.lg }]} keyboardDismissMode="interactive" testID="chat-thread"
            initialNumToRender={PHONE_CHAT_V2.virtualInitial} maxToRenderPerBatch={PHONE_CHAT_V2.virtualInitial} windowSize={5}
            onScrollBeginDrag={() => { dragged.current = true; }}
            onScroll={(e) => {
              if (!dragged.current) return;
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
            onLayout={(e) => { box.current.viewH = e.nativeEvent.layout.height; }}
            onContentSizeChange={(_w, h) => { box.current.contentH = h; followIfStuck(); }} />
          {showJump ? (
            <Press label={C.jumpLatest} onPress={() => { stick.current = true; setShowJump(false); list.current?.scrollToEnd({ animated: true }); }}
              testID="jump-latest" hitSlop={0} style={[st.jump, { backgroundColor: c.card, borderColor: c.separator }]}>
              <Chevron color={c.foreground} dir="down" size={SPACE.md} />
              <T style={[TYPE.footnote, { color: c.foreground }]}>{C.jumpLatest}</T>
            </Press>
          ) : null}
        </View>
        <View style={[st.composer, { backgroundColor: c.background, paddingBottom: keyboardUp ? SPACE.sm : Math.max(insets.bottom, SPACE.sm) }]}>
          {/* The bar's line already says the Mac is not reachable; here only what that means for the message box. */}
          {offline ? <T style={[TYPE.footnote, st.status, { color: c['muted-foreground'] }]} testID="offline-reason">{queued.length > 0 ? CN.queued(queued.length) : CN.offline}</T> : null}
          {error ? <View style={st.status}><RpcNote raw={error} /></View> : null}
          <VoiceLane v={voice} />
          <View style={[st.box, { backgroundColor: c.card, borderColor: c.separator }]}>
            <Textarea style={[st.input, { backgroundColor: 'transparent', borderWidth: 0, borderRadius: 0 }]} value={text} onChangeText={setText}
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
              {/* IDX-1247: the mic takes the Send button's place while the box is empty (Send has nothing to send then), so the row keeps its room at 375 pt. */}
              {text.trim() === '' || voice.st.phase !== 'idle' ? <VoiceMic v={voice} /> : null}
              {working ? <StopButton onPress={stop} /> : null}
              {text.trim() !== '' ? (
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
  const { step, age } = workingParts(messages, cards, now);
  return (
    <View testID="live-line">
      <Press label={line} state={{ expanded: open }} onPress={() => setOpen((o) => !o)} testID="live-line-toggle" hitSlop={0}
        style={[st.fold, { backgroundColor: c.card, borderColor: c.separator }]}>
        <Loader size="tiny" testID="live-spinner" />
        <T style={[TYPE.subhead, TYPE.num, s.shrink, { color: c.foreground }]} numberOfLines={1}>
          {step}{age ? <T style={[TYPE.footnote, TYPE.num, { color: c['muted-foreground'] }]}>{` \u00b7 ${age}`}</T> : null}
        </T>
        <Chevron color={c['muted-foreground']} dir={open ? 'up' : 'down'} size={SPACE.md} />
      </Press>
      {open ? (
        <View testID="live-steps">
          {cards.map((card, i) => {
            const running = card.state === 'running' || (card.state !== 'done' && card.state !== 'failed' && i === cards.length - 1);
            return <T key={card.id} style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{running ? stepTitleNow(card.name, card.input) : stepTitle(card.name, card.input)}</T>;
          })}
        </View>
      ) : null}
    </View>
  );
}

function RunFailed({ onRetry, onAskFix }: { onRetry: () => void; onAskFix: () => void }) {
  return (
    <View style={st.failActions} testID="run-failed">
      <Button variant="primary" label={C.sendAgain} onPress={onRetry} testID="error-retry" />
      <Button label={C.askFix} onPress={onAskFix} testID="error-ask-fix" />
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
  flowCard: { paddingHorizontal: SPACE.md, paddingBottom: SPACE.sm },
  composer: { paddingHorizontal: SPACE.md, paddingTop: SPACE.xs, gap: SPACE.xs },
  status: { paddingHorizontal: SPACE.sm },
  box: { borderWidth: HAIRLINE, borderRadius: RADIUS.bubble, paddingTop: SPACE.xs, paddingBottom: SPACE.sm, paddingHorizontal: SPACE.sm, gap: SPACE.xs },
  meta: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  chip: { minHeight: ROUND - SPACE.xs, maxWidth: '40%', flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, paddingHorizontal: SPACE.md, borderRadius: RADIUS.pill, flexShrink: 1 },
  input: { minHeight: ROUND, maxHeight: TYPE.body.lineHeight! * 6, paddingHorizontal: SPACE.sm, paddingTop: SPACE.sm, paddingBottom: SPACE.xs },
  round: { width: ROUND, height: ROUND, borderRadius: ROUND / 2, alignItems: 'center', justifyContent: 'center' },
  jump: { position: 'absolute', alignSelf: 'center', bottom: SPACE.md, flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, minHeight: HIT - SPACE.sm, paddingHorizontal: SPACE.md, borderRadius: RADIUS.pill, borderWidth: HAIRLINE },
  fold: { minHeight: HIT - SPACE.sm, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, paddingHorizontal: SPACE.md, borderRadius: RADIUS.control, borderWidth: HAIRLINE },
  failActions: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm, paddingBottom: SPACE.md },
  foldBody: { gap: SPACE.sm, marginTop: SPACE.sm },
});
