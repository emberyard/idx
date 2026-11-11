import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, useWindowDimensions, KeyboardAvoidingView, Platform, Pressable, ScrollView, Share, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { commentRef, isReachabilityError, repairReplays, modelLabel, queueSend, sticksToEnd, threadItems, toolCardsOf, pxFromEnd, type Connection, type ThreadItem, type ToolCardData } from '@idx/phone-core';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { GLOSSARY, PHONE_CHAT_V2, PHONE_REMOTE, PERMISSION_MODES, UNITS, type PermissionModeId } from '@idx/protocol/config';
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
import { Chevron, Icon, T } from '../kit';
import { Prose, copyText } from './ChatParts';
import { ModeBars, modeInk } from '../ModeMark';

const A = PHONE_REMOTE.app;
const C = PHONE_CHAT_V2.copy;
const CN = PHONE_NATIVE.chat;
/** The pinned request may take up to this share of the screen, so a serious one shows its reason, command and answer without a scroll (the old cap while typing). */
const PINNED_SHARE = 0.42;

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
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [settings, setSettings] = useState(false);
  const [queued, setQueued] = useState<readonly string[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [showJump, setShowJump] = useState(false);
  const stick = useRef(true);
  const flushing = useRef(false);
  const list = useRef<FlatList<ThreadItem>>(null);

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

  const followIfStuck = useCallback(() => {
    if (stick.current) list.current?.scrollToEnd({ animated: false });
    else setShowJump(true);
  }, []);

  const submit = async (t: string) => {
    setSending(true);
    setError(null);
    try {
      await conn.call('session.send', { id, input: { text: t } });
      return true;
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      if (isReachabilityError(raw)) setQueued((q) => queueSend(q, t));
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
      setQueued((q) => queueSend(q, t));
      setText('');
      return;
    }
    if (await submit(t)) setText('');
  };
  useEffect(() => {
    if (!online || queued.length === 0 || flushing.current) return;
    const next = queued[0]!;
    flushing.current = true;
    setQueued((q) => q.slice(1));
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
    } catch {
      setSheetError(C.settingsFailed);
    }
  };

  const mode = PERMISSION_MODES.find((m) => m.id === (session?.permissionMode ?? PHONE_REMOTE.defaultMode)) ?? PERMISSION_MODES.find((m) => m.id === PHONE_REMOTE.defaultMode);
  // A mode this app does not know (a newer Mac) still gets a word on the chip, never an empty capsule.
  const modeLabel = mode?.label ?? CN.modeFallback;
  const sendEnabled = !!text.trim() && !sending;

  return (
    <Screen testID="screen-chat" edges={['top', 'left', 'right']}>
      <Bar title={session?.title || GLOSSARY.newChat} subtitle={[project?.name, session ? statusWord(session.status) : null].filter(Boolean).join(' · ')}
        onBack={back} action={<BarPrChip id={id} />} />
      <KeyboardAvoidingView style={s.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={s.fill}>
        <View style={[s.fill, { overflow: 'hidden' }]}>
          <FlatList ref={list} style={s.fill} data={items} keyExtractor={(item) => item.key} renderItem={({ item }) => <ThreadRow item={item} />}
            ListFooterComponent={<ShipCard id={id} conn={conn} working={!!working} />}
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
            <Pressable accessibilityRole="button" accessibilityLabel={C.jumpLatest} onPress={() => { stick.current = true; setShowJump(false); list.current?.scrollToEnd({ animated: true }); }}
              testID="jump-latest" style={[st.jump, { backgroundColor: c.card, borderColor: c.separator }]}>
              <Chevron color={c.foreground} dir="down" size={SPACE.md} />
              <T style={[TYPE.footnote, { color: c.foreground }]}>{C.jumpLatest}</T>
            </Pressable>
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
          {offline ? <T style={[TYPE.footnote, st.status, { color: c['muted-foreground'] }]} testID="offline-reason">{queued.length > 0 ? CN.queued(queued.length) : CN.offline}</T> : null}
          {error ? <View style={st.status}><RpcNote raw={error} /></View> : null}
          <View style={[st.box, { backgroundColor: c.card, borderColor: c.separator }]}>
            <TextInput style={[st.input, TYPE.body, { color: c.foreground }]} multiline value={text} onChangeText={setText}
              maxFontSizeMultiplier={MAX_SCALE} placeholder={A.messagePlaceholder} placeholderTextColor={c['subtle-foreground']} accessibilityLabel={A.messagePlaceholder} testID="composer" />
            <View style={st.meta}>
              <Pressable accessibilityRole="button" accessibilityLabel={`${C.model}: ${label.full}`} accessibilityHint={label.full} onPress={() => setSettings(true)} testID="chip-model" hitSlop={SPACE.xs}
                style={({ pressed }) => [st.chip, { backgroundColor: c.muted }, pressed ? s.pressed : null]}>
                <T style={[TYPE.footnote, MEDIUM, s.shrink, { color: c.foreground }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE}>{label.chip}</T>
                <Chevron color={c['muted-foreground']} dir="down" size={SPACE.sm + SPACE.xs} />
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={`${C.modeHeading}: ${modeLabel}`} onPress={() => setSettings(true)} testID="chip-mode" hitSlop={SPACE.xs}
                style={({ pressed }) => [st.chip, { backgroundColor: modeInk(c, mode?.id).bg ?? c.muted }, pressed ? s.pressed : null]}>
                <T style={[TYPE.footnote, MEDIUM, s.shrink, { color: modeInk(c, mode?.id).fg }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE}>{modeLabel}</T>
                {mode ? <ModeBars mode={mode.id} color={modeInk(c, mode.id).fg} /> : null}
                <Chevron color={c['muted-foreground']} dir="down" size={SPACE.sm + SPACE.xs} />
              </Pressable>
              <View style={s.grow} />
              {working ? (
                <Pressable accessibilityRole="button" accessibilityLabel={A.stop} onPress={stop} testID="stop" hitSlop={SPACE.xs}
                  style={({ pressed }) => [st.round, { backgroundColor: c['danger-surface'] }, pressed ? s.pressed : null]}>
                  <Icon name="stop" color={c['danger-text']} size={SPACE.xl} />
                </Pressable>
              ) : null}
              {!working || text.trim() !== '' ? (
                <Pressable accessibilityRole="button" accessibilityLabel={offline ? CN.offline : A.send} accessibilityState={{ disabled: !sendEnabled }} disabled={!sendEnabled}
                  onPress={() => void send()} testID="send" hitSlop={SPACE.xs}
                  style={({ pressed }) => [st.round, { backgroundColor: sendEnabled ? c.accent : c.muted }, pressed ? s.pressed : null]}>
                  <Icon name="arrow-up" color={sendEnabled ? c['on-accent'] : c['subtle-foreground']} size={SPACE.xl} />
                </Pressable>
              ) : null}
            </View>
          </View>
        </View>
        </View>
      </KeyboardAvoidingView>
      <SettingsSheet visible={settings} onClose={() => { setSettings(false); setSheetError(null); }} session={session} safety={safety} working={!!working}
        modelName={label.full}
        onMode={(m, ok) => void setMode(m, ok)} onStop={() => { stop(); setSettings(false); }} onContinue={() => { setSettings(false); void submit(C.continueText); }} error={sheetError} />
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
  if (item.kind === 'working') {
    return (
      <View style={st.working} testID="chat-working">
        <ActivityIndicator size="small" color={c['muted-foreground']} />
        <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{A.working}</T>
      </View>
    );
  }
  const answer = item.pieces.flatMap((p) => (p.kind === 'prose' ? [p.text] : [])).join('\n').trim();
  return (
    <Pressable style={st.agent} testID="msg-agent" delayLongPress={400} onLongPress={answer ? () => {
      Alert.alert(C.answerMenu, undefined, [
        { text: C.copyAnswer, onPress: () => void copyText(answer) },
        { text: C.share, onPress: () => void Share.share({ message: answer }) },
        { text: C.close, style: 'cancel' },
      ]);
    } : undefined}>
      {item.pieces.map((p) => {
        if (p.kind === 'prose') return <Prose key={p.key} text={p.text} />;
        if (p.kind === 'card') return <ToolCard key={p.key} card={p.card} />;
        if (p.kind === 'fold') return <FoldLine key={p.key} cards={p.cards} label={p.label} />;
        return <T key={p.key} style={[TYPE.footnote, { color: p.tone === 'error' ? c['danger-text'] : c['muted-foreground'] }]}>{p.text}</T>;
      })}
    </Pressable>
  );
}

function AgentNote({ label, note }: { label: string; note: string }) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <View style={st.noteWrap} testID="agent-note">
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen((o) => !o)} style={st.noteTap} testID="agent-note-toggle">
        <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{label}</T>
      </Pressable>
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
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: full }} onPress={() => setFull((f) => !f)} style={st.noteTap} testID="review-full-toggle">
        <T style={[TYPE.footnote, { color: c.link }]}>{PHONE_WEB.copy.changes.showFullMessage}</T>
      </Pressable>
      {full ? <Prose text={text} color={c['foreground-strong']} /> : null}
    </View>
  );
}

function FoldLine({ cards, label }: { cards: readonly ToolCardData[]; label: string }) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <View testID="tool-fold">
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={label} onPress={() => setOpen((o) => !o)} testID="tool-fold-toggle"
        style={({ pressed }) => [st.fold, { backgroundColor: c.card, borderColor: c.separator }, pressed ? s.pressed : null]}>
        <T style={[TYPE.footnote, s.shrink, { color: c['muted-foreground'] }]}>{label}</T>
        <Chevron color={c['muted-foreground']} dir={open ? 'up' : 'down'} size={SPACE.md} />
      </Pressable>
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
  working: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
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
