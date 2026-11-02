import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, Share, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { needsHold, toolCardsOf, type Connection, type ToolCardData } from '@idx/phone-core';
import { GLOSSARY, PHONE_CHAT_V2, PHONE_REMOTE, PERMISSION_MODES, UNITS, type PermissionModeId } from '@idx/protocol/config';
import type { Message } from '@idx/protocol/schemas';
import { Approval, PinnedHigh } from '../chat/Approval';
import { SettingsSheet } from '../chat/SettingsSheet';
import { Sheet } from '../chat/Sheet';
import { ToolCard } from '../chat/ToolCard';
import { loadChat, loadSafety } from '../net';
import { go, upsertSession, useApp } from '../store';
import { HAIRLINE, HIT, MAX_SCALE, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { Bar, Screen, T, s, statusWord, useKeyboardUp } from '../ui';
import { Prose, copyText } from './ChatParts';

const A = PHONE_REMOTE.app;
const N = PHONE_REMOTE.native.copy;
const C = PHONE_CHAT_V2.copy;

/**
 * IDX-746 P6 (Settings ▸ Labs ▸ Phone chat v2): the chat with tool cards and read-only diffs, the approval pinned above the
 * message box (a high-risk one opens a sheet with press-and-hold), model and mode chips that open one sheet, Stop in place of
 * Send while it works, and a voice placeholder. Same calls and test ids as the current screen.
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
  const [review, setReview] = useState<string | null>(null);
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);

  useEffect(() => {
    if (!online) return;
    void loadChat(conn, id).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [conn, id, online]);
  useEffect(() => { if (online && unread) void conn.call('attention.dismiss', { sessionId: id }).catch(() => undefined); }, [conn, id, online, unread]);

  const messages = chat?.messages ?? [];
  const cards = useMemo(() => toolCardsOf(messages), [messages]);
  const streaming = Object.values(chat?.streaming ?? {}).filter((t) => t.trim());
  const working = session?.status === 'working';
  const pending = chat?.pending ?? [];
  // The oldest request waits first; the rest are counted, not stacked.
  const first = pending[0];
  const highNow = first && needsHold(first) ? first : undefined;
  const canSend = online && !sending && !!text.trim();

  const submit = async (t: string) => {
    setSending(true);
    setError(null);
    try {
      await conn.call('session.send', { id, input: { text: t } });
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setSending(false);
    }
  };
  const send = async () => {
    const t = text.trim();
    if (!t) return;
    if (await submit(t)) setText('');
  };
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

  return (
    <Screen testID="screen-chat" edges={['top', 'left', 'right']}>
      <Bar title={session?.title || GLOSSARY.newChat} subtitle={[project?.name, session ? statusWord(session.status) : null].filter(Boolean).join(' · ')}
        onBack={() => go({ name: 'inbox' })} backLabel={N.backToInbox} />
      <KeyboardAvoidingView style={s.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView ref={scroller} style={s.fill} contentContainerStyle={st.thread} keyboardDismissMode="interactive"
          onContentSizeChange={() => scroller.current?.scrollToEnd({ animated: false })} testID="chat-thread">
          {messages.map((m) => <MessageV2 key={m.id} m={m} cards={cards} />)}
          {Object.entries(chat?.streaming ?? {}).filter(([, t]) => t.trim()).map(([id, t]) => <View key={id} style={st.agent}><Prose text={t} /></View>)}
          {working && streaming.length === 0 ? (
            <View style={st.working} testID="chat-working">
              <ActivityIndicator size="small" color={c['muted-foreground']} />
              <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{A.working}</T>
            </View>
          ) : null}
        </ScrollView>
        {first ? (
          <ScrollView style={st.pinned} contentContainerStyle={st.pinnedInner} testID="pinned-approval" bounces={false}>
            {highNow
              ? <PinnedHigh p={highNow} onReview={() => setReview(highNow.id)} more={pending.length - 1} />
              : <Approval p={first} sessionId={id} conn={conn} more={pending.length - 1} />}
          </ScrollView>
        ) : null}
        <View style={[st.composer, { borderTopColor: c.separator, backgroundColor: c.background, paddingBottom: keyboardUp ? SPACE.sm : Math.max(insets.bottom, SPACE.sm) }]}>
          {error ? <T style={[TYPE.footnote, st.composerError, { color: c['error-foreground'] }]} accessibilityRole="alert" testID="chat-error">{error}</T> : null}
          <View style={st.meta}>
            <Pressable accessibilityRole="button" accessibilityLabel={`${C.model}: ${session?.model ?? C.modelUnknown}`} onPress={() => setSettings(true)} testID="chip-model" hitSlop={SPACE.xs}
              style={[st.chip, { backgroundColor: c.card, borderColor: c.separator }]}>
              <T style={[TYPE.footnote, { color: c.foreground }]} numberOfLines={1}>{session?.model ?? C.modelUnknown} ▾</T>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={`${C.modeHeading}: ${mode?.label ?? ''}`} onPress={() => setSettings(true)} testID="chip-mode" hitSlop={SPACE.xs}
              style={[st.chip, { backgroundColor: c.card, borderColor: c.separator }]}>
              <T style={[TYPE.footnote, { color: c.foreground }]} numberOfLines={1}>{mode?.label ?? ''} ▾</T>
            </Pressable>
          </View>
          <View style={st.composerRow}>
            <TextInput style={[st.input, TYPE.body, { color: c.foreground, backgroundColor: c.card, borderColor: c.separator }]} multiline value={text} onChangeText={setText}
              maxFontSizeMultiplier={MAX_SCALE} placeholder={A.messagePlaceholder} placeholderTextColor={c['subtle-foreground']} accessibilityLabel={A.messagePlaceholder} testID="composer" />
            {text.trim() === '' && !working ? (
              <Pressable accessibilityRole="button" accessibilityLabel={`${C.voice}. ${C.voiceSoon}`} accessibilityState={{ disabled: true }} disabled testID="voice" hitSlop={SPACE.xs}
                style={[st.round, { backgroundColor: c.muted, opacity: 0.6 }]}>
                <T style={[TYPE.footnote, { color: c['subtle-foreground'] }]} maxFontSizeMultiplier={1}>{C.voice}</T>
              </Pressable>
            ) : null}
            {working ? (
              <Pressable accessibilityRole="button" accessibilityLabel={A.stop} onPress={stop} testID="stop" hitSlop={SPACE.xs}
                style={({ pressed }) => [st.round, { backgroundColor: c['error-surface'] }, pressed ? s.pressed : null]}>
                <View style={[st.stopSquare, { backgroundColor: c['error-foreground'] }]} />
              </Pressable>
            ) : null}
            {!working || text.trim() !== '' ? (
              <Pressable accessibilityRole="button" accessibilityLabel={A.send} accessibilityState={{ disabled: !canSend }} disabled={!canSend} onPress={() => void send()} testID="send" hitSlop={SPACE.xs}
                style={({ pressed }) => [st.round, { backgroundColor: canSend ? c.accent : c.muted }, pressed ? s.pressed : null]}>
                <T style={[TYPE.headline, { color: canSend ? c['on-accent'] : c['subtle-foreground'] }]} maxFontSizeMultiplier={1}>↑</T>
              </Pressable>
            ) : null}
          </View>
        </View>
      </KeyboardAvoidingView>
      <Sheet visible={!!highNow && review === highNow.id} onClose={() => setReview(null)} testID="approval-sheet">
        {highNow ? <Approval p={highNow} sessionId={id} conn={conn} sheet more={pending.length - 1} /> : null}
      </Sheet>
      <SettingsSheet visible={settings} onClose={() => { setSettings(false); setSheetError(null); }} session={session} safety={safety} working={!!working}
        onMode={(m, ok) => void setMode(m, ok)} onStop={() => { stop(); setSettings(false); }} onContinue={() => { setSettings(false); void submit(C.continueText); }} error={sheetError} />
    </Screen>
  );
}

function MessageV2({ m, cards }: { m: Message; cards: ReadonlyMap<string, ToolCardData> }) {
  const { c } = useTheme();
  if (m.role === 'tool') return null;
  if (m.role === 'user') {
    const text = m.parts.map((p) => (p.type === 'text' ? p.text : '')).join('\n').trim();
    if (!text) return null;
    return <View style={[st.user, { backgroundColor: c.message }]} testID="msg-user"><Prose text={text} color={c['foreground-strong']} /></View>;
  }
  const rows = m.parts.flatMap((p, i) => {
    const muted = [TYPE.footnote, { color: c['muted-foreground'] }];
    switch (p.type) {
      case 'text': return p.text.trim() ? [<Prose key={i} text={p.text.trim()} />] : [];
      case 'tool_use': { const card = cards.get(p.id); return card ? [<ToolCard key={i} card={card} />] : []; }
      case 'files_changed': return [<T key={i} style={muted}>{A.changedFiles(p.files.length)}</T>];
      case 'worked': return [<T key={i} style={muted}>{A.worked(Math.round(p.durationMs / UNITS.secondMs), p.toolCount)}</T>];
      case 'notice': return [<T key={i} style={[TYPE.footnote, { color: p.tone === 'error' ? c['error-foreground'] : c['muted-foreground'] }]}>{p.title}</T>];
      default: return [];
    }
  });
  if (rows.length === 0) return null;
  const answer = m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim();
  return (
    <Pressable style={st.agent} testID="msg-agent" delayLongPress={400} onLongPress={answer ? () => {
      Alert.alert(C.answerMenu, undefined, [
        { text: C.copyAnswer, onPress: () => void copyText(answer) },
        { text: C.share, onPress: () => void Share.share({ message: answer }) },
        { text: C.close, style: 'cancel' },
      ]);
    } : undefined}>
      {rows}
    </Pressable>
  );
}

const ROUND = HIT - SPACE.xs * 2;
const st = StyleSheet.create({
  thread: { paddingHorizontal: SPACE.lg, paddingVertical: SPACE.lg, gap: SPACE.lg },
  user: { alignSelf: 'flex-end', maxWidth: '85%', paddingHorizontal: SPACE.md + SPACE.xs, paddingVertical: SPACE.sm + SPACE.xs / 2, borderRadius: RADIUS.bubble, gap: SPACE.sm },
  agent: { gap: SPACE.sm },
  working: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  pinned: { flexGrow: 0, maxHeight: '55%' },
  pinnedInner: { paddingHorizontal: SPACE.md, paddingBottom: SPACE.sm },
  composer: { paddingHorizontal: SPACE.md, paddingTop: SPACE.sm, gap: SPACE.xs, borderTopWidth: HAIRLINE },
  composerError: { paddingHorizontal: SPACE.xs },
  meta: { flexDirection: 'row', gap: SPACE.sm, paddingHorizontal: SPACE.xs },
  chip: { minHeight: HIT - SPACE.sm, justifyContent: 'center', paddingHorizontal: SPACE.md, borderRadius: RADIUS.pill, borderWidth: HAIRLINE, flexShrink: 1 },
  composerRow: { flexDirection: 'row', alignItems: 'flex-end', gap: SPACE.sm },
  input: { flex: 1, minHeight: ROUND, maxHeight: TYPE.body.lineHeight! * 6, borderWidth: HAIRLINE, borderRadius: ROUND / 2, paddingHorizontal: SPACE.lg, paddingTop: SPACE.sm, paddingBottom: SPACE.sm },
  round: { width: ROUND, height: ROUND, borderRadius: ROUND / 2, alignItems: 'center', justifyContent: 'center' },
  stopSquare: { width: SPACE.md, height: SPACE.md, borderRadius: SPACE.xs / 2 },
});
