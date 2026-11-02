import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, KeyboardAvoidingView, Platform, Pressable, ScrollView, Share, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { isReachabilityError, modelLabel, queueSend, sticksToEnd, threadItems, toolCardsOf, pxFromEnd, type Connection, type ThreadItem, type ToolCardData } from '@idx/phone-core';
import { GLOSSARY, PHONE_CHAT_V2, PHONE_REMOTE, PERMISSION_MODES, UNITS, type PermissionModeId } from '@idx/protocol/config';
import { Approval } from '../chat/Approval';
import { RpcNote } from '../chat/RpcNote';
import { SettingsSheet } from '../chat/SettingsSheet';
import { ToolCard } from '../chat/ToolCard';
import { loadChat, loadSafety } from '../net';
import { go, upsertSession, useApp } from '../store';
import { HAIRLINE, HIT, MAX_SCALE, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { Bar, Chevron, Screen, T, s, statusWord, useKeyboardUp } from '../ui';
import { Prose, copyText } from './ChatParts';

const A = PHONE_REMOTE.app;
const N = PHONE_REMOTE.native.copy;
const C = PHONE_CHAT_V2.copy;

/**
 * IDX-746 P6, IDX-807: tool cards, a pinned approval (capped, scrolls inside, stays above the keyboard), model and mode chips,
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

  const messages = chat?.messages ?? [];
  const cards = useMemo(() => toolCardsOf(messages), [messages]);
  const streaming = Object.values(chat?.streaming ?? {}).filter((t) => t.trim());
  const working = session?.status === 'working';
  const items = useMemo(() => threadItems(messages, cards, streaming, !!working), [messages, cards, streaming, working]);
  const pending = chat?.pending ?? [];
  const first = pending[0];
  const offline = !online;
  const label = modelLabel(session?.model, names, C.modelUnknown);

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

  const mode = PERMISSION_MODES.find((m) => m.id === (session?.permissionMode ?? PHONE_REMOTE.defaultMode));
  const sendEnabled = !!text.trim() && !sending;

  return (
    <Screen testID="screen-chat" edges={['top', 'left', 'right']}>
      <Bar title={session?.title || GLOSSARY.newChat} subtitle={[project?.name, session ? statusWord(session.status) : null].filter(Boolean).join(' · ')}
        onBack={() => go({ name: 'inbox' })} backLabel={N.backToInbox} />
      <KeyboardAvoidingView style={s.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={s.fill}>
          <FlatList ref={list} style={s.fill} data={items} keyExtractor={(item) => item.key} renderItem={({ item }) => <ThreadRow item={item} />}
            contentContainerStyle={st.thread} keyboardDismissMode="interactive" testID="chat-thread"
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
          <ScrollView style={[st.pinned, { maxHeight: PHONE_CHAT_V2.pinnedMaxPt }]} contentContainerStyle={st.pinnedInner} testID="pinned-approval" bounces={false} nestedScrollEnabled>
            <Approval p={first} sessionId={id} conn={conn} more={pending.length - 1} />
          </ScrollView>
        ) : null}
        <View style={[st.composer, { borderTopColor: c.separator, backgroundColor: c.background, paddingBottom: keyboardUp ? SPACE.sm : Math.max(insets.bottom, SPACE.sm) }]}>
          {offline ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} testID="offline-reason">{queued.length > 0 ? C.queuedSend : C.macUnreachable}</T> : null}
          {error ? <RpcNote raw={error} /> : null}
          <View style={st.meta}>
            <Pressable accessibilityRole="button" accessibilityLabel={`${C.model}: ${label.full}`} accessibilityHint={label.full} onPress={() => setSettings(true)} testID="chip-model" hitSlop={SPACE.xs}
              style={[st.chip, { backgroundColor: c.card, borderColor: c.separator }]}>
              <T style={[TYPE.footnote, s.shrink, { color: c.foreground }]} numberOfLines={1}>{label.chip}</T>
              <Chevron color={c['muted-foreground']} dir="down" size={SPACE.sm + SPACE.xs} />
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={`${C.modeHeading}: ${mode?.label ?? ''}`} onPress={() => setSettings(true)} testID="chip-mode" hitSlop={SPACE.xs}
              style={[st.chip, { backgroundColor: c.card, borderColor: c.separator }]}>
              <T style={[TYPE.footnote, s.shrink, { color: c.foreground }]} numberOfLines={1}>{mode?.label ?? ''}</T>
              <Chevron color={c['muted-foreground']} dir="down" size={SPACE.sm + SPACE.xs} />
            </Pressable>
          </View>
          <View style={st.composerRow}>
            <TextInput style={[st.input, TYPE.body, { color: c.foreground, backgroundColor: c.card, borderColor: c.separator }]} multiline value={text} onChangeText={setText}
              maxFontSizeMultiplier={MAX_SCALE} placeholder={A.messagePlaceholder} placeholderTextColor={c['subtle-foreground']} accessibilityLabel={A.messagePlaceholder} testID="composer" />
            {working ? (
              <Pressable accessibilityRole="button" accessibilityLabel={A.stop} onPress={stop} testID="stop" hitSlop={SPACE.xs}
                style={({ pressed }) => [st.round, { backgroundColor: c['error-surface'] }, pressed ? s.pressed : null]}>
                <View style={[st.stopSquare, { backgroundColor: c['error-foreground'] }]} />
              </Pressable>
            ) : null}
            {!working || text.trim() !== '' ? (
              <Pressable accessibilityRole="button" accessibilityLabel={offline ? C.macUnreachable : A.send} accessibilityState={{ disabled: !sendEnabled }} disabled={!sendEnabled}
                onPress={() => void send()} testID="send" hitSlop={SPACE.xs}
                style={({ pressed }) => [offline ? st.reason : st.round, { backgroundColor: sendEnabled ? c.accent : c.muted }, pressed ? s.pressed : null]}>
                {offline
                  ? <T style={[TYPE.caption, { color: sendEnabled ? c['on-accent'] : c['subtle-foreground'], textAlign: 'center' }]} maxFontSizeMultiplier={1}>{C.macUnreachable}</T>
                  : <Chevron color={sendEnabled ? c['on-accent'] : c['subtle-foreground']} dir="up" size={SPACE.lg} />}
              </Pressable>
            ) : null}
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
  if (item.kind === 'user') return <View style={[st.user, { backgroundColor: c.message }]} testID="msg-user"><Prose text={item.text} color={c['foreground-strong']} /></View>;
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
        return <T key={p.key} style={[TYPE.footnote, { color: p.tone === 'error' ? c['error-foreground'] : c['muted-foreground'] }]}>{p.text}</T>;
      })}
    </Pressable>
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
  working: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  pinned: { flexGrow: 0 },
  pinnedInner: { paddingHorizontal: SPACE.md, paddingBottom: SPACE.sm },
  composer: { paddingHorizontal: SPACE.md, paddingTop: SPACE.sm, gap: SPACE.xs, borderTopWidth: HAIRLINE },
  meta: { flexDirection: 'row', gap: SPACE.sm, paddingHorizontal: SPACE.xs },
  chip: { minHeight: HIT - SPACE.sm, maxWidth: '58%', flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, paddingHorizontal: SPACE.md, borderRadius: RADIUS.pill, borderWidth: HAIRLINE, flexShrink: 1 },
  composerRow: { flexDirection: 'row', alignItems: 'flex-end', gap: SPACE.sm },
  input: { flex: 1, minHeight: ROUND, maxHeight: TYPE.body.lineHeight! * 6, borderWidth: HAIRLINE, borderRadius: ROUND / 2, paddingHorizontal: SPACE.lg, paddingTop: SPACE.sm, paddingBottom: SPACE.sm },
  round: { width: ROUND, height: ROUND, borderRadius: ROUND / 2, alignItems: 'center', justifyContent: 'center' },
  reason: { minHeight: ROUND, maxWidth: 120, borderRadius: ROUND / 2, alignItems: 'center', justifyContent: 'center', paddingHorizontal: SPACE.sm },
  stopSquare: { width: SPACE.md, height: SPACE.md, borderRadius: SPACE.xs / 2 },
  jump: { position: 'absolute', alignSelf: 'center', bottom: SPACE.md, flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, minHeight: HIT - SPACE.sm, paddingHorizontal: SPACE.md, borderRadius: RADIUS.pill, borderWidth: HAIRLINE },
  fold: { minHeight: HIT - SPACE.sm, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, paddingHorizontal: SPACE.md, borderRadius: RADIUS.control, borderWidth: HAIRLINE },
  foldBody: { gap: SPACE.sm, marginTop: SPACE.sm },
});
