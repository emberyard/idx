import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { allowPath, chatV2On, repairReplays, isReachabilityError, pxFromEnd, questionsOf, queueSend, requestDetail, stepTitle, sticksToEnd, type Connection } from '@idx/phone-core';
import { ACP_TURN, GLOSSARY, INTERRUPT, PERMISSION_ANSWER, PHONE_CHAT_V2, PHONE_REMOTE, UNITS } from '@idx/protocol/config';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import type { Message, Permission, PermissionDecision } from '@idx/protocol/schemas';
import { Approval } from '../chat/Approval';
import { tapHaptic } from '../haptic';
import { keyboardBehavior } from '../keyboard';
import { loadChat } from '../net';
import { UndoToast, useArmedAction } from '../safeAllow';
import { back, go, useApp } from '../store';
import { HAIRLINE, HIT, MAX_SCALE, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme } from '../theme';
import { RpcNote } from '../chat/RpcNote';
import { Bar, Btn, Chevron, Screen, T, s, statusWord, useKeyboardUp } from '../ui';
import { ChatV2 } from './ChatV2';
import { CodeBlock, Prose, splitFences } from './ChatParts';

export { splitFences };

const A = PHONE_REMOTE.app;

/** One chat: its messages (live), what waits on you (Allow / Deny), Stop while it works, and the message box. */
export function ChatScreen({ id, conn }: { id: string; conn: Connection }) {
  // IDX-746 P6: the new screen behind Settings ▸ Labs ▸ Phone chat v2 on the Mac; Off (or unknown) is the screen below, unchanged.
  const v2 = useApp((x) => chatV2On(x.labs, x.sessions[id]?.projectId));
  return v2 ? <ChatV2 id={id} conn={conn} /> : <ChatV1 id={id} conn={conn} />;
}

function ChatV1({ id, conn }: { id: string; conn: Connection }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const keyboardUp = useKeyboardUp();
  const session = useApp((x) => x.sessions[id]);
  const project = useApp((x) => (session ? x.projects.find((p) => p.id === session.projectId) : undefined));
  const chat = useApp((x) => x.chats[id]);
  const online = useApp((x) => x.conn === 'online');
  const unread = useApp((x) => x.attention.some((a) => a.sessionId === id && a.kind === 'done'));
  const [text, setText] = useState('');
  const [follow, setFollow] = useState(false);
  const [stopping, setStopping] = useState(false);
  const box = useRef<ComponentRef<typeof TextInput>>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const [queued, setQueued] = useState<readonly string[]>([]);
  const [showJump, setShowJump] = useState(false);
  const stick = useRef(true);
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);

  useEffect(() => {
    if (!online) return;
    void loadChat(conn, id).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [conn, id, online]);
  // Reading a finished reply here clears its New reply mark on the Mac too (the same attention item).
  useEffect(() => { if (online && unread) void conn.call('attention.dismiss', { sessionId: id }).catch(() => undefined); }, [conn, id, online, unread]);

  const messages = repairReplays(chat?.messages ?? []).messages; // IDX-953: replayed rows shown once, as in the window
  const failed = useMemo(() => {
    const out = new Set<string>();
    for (const m of messages) for (const p of m.parts) if (p.type === 'tool_result' && p.isError) out.add(p.id);
    return out;
  }, [messages]);
  const streaming = Object.values(chat?.streaming ?? {}).filter((t) => t.trim());
  const working = online && session?.status === 'working'; // IDX-942: not shown as live while the Mac is unreachable
  const sendEnabled = !sending && !!text.trim();
  const openPending = [...(chat?.pending ?? [])].filter((p) => !p.resolvedAs).sort((a, b) => a.ts - b.ts);
  const headPending = openPending[0];
  const pendingId = headPending?.id ?? '';
  useEffect(() => { setFollow(false); }, [pendingId]);
  useEffect(() => { if (follow) box.current?.focus(); }, [follow]);
  const offline = !online;

  const send = async () => {
    const t = text.trim();
    if (!t || sendingRef.current) return;
    if (!online) {
      setQueued((q) => queueSend(q, t));
      setText('');
      return;
    }
    sendingRef.current = true;
    setSending(true);
    setError(null);
    try {
      const hold = working || !!headPending;
      await conn.call('session.send', { id, input: { text: t, ...(hold ? { delivery: 'queue' } : {}) } });
      setText('');
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      if (isReachabilityError(raw)) setQueued((q) => queueSend(q, t));
      else setError(raw);
    }
    sendingRef.current = false;
    setSending(false);
  };
  const sendRaw = async (t: string) => {
    if (sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setError(null);
    try {
      await conn.call('session.send', { id, input: { text: t } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    sendingRef.current = false;
    setSending(false);
  };
  const flushing = useRef(false);
  useEffect(() => {
    if (!online || queued.length === 0 || flushing.current) return;
    const next = queued[0]!;
    flushing.current = true;
    sendingRef.current = true;
    setQueued((q) => q.slice(1));
    setSending(true);
    const hold = working || !!headPending;
    void conn.call('session.send', { id, input: { text: next, ...(hold ? { delivery: 'queue' } : {}) } }).catch((e: unknown) => {
      const raw = e instanceof Error ? e.message : String(e);
      if (isReachabilityError(raw)) setQueued((q) => [next, ...q]);
      else setError(raw);
    }).finally(() => { flushing.current = false; sendingRef.current = false; setSending(false); });
  }, [conn, id, online, queued.length]);
  const stop = () => { void conn.call('session.interrupt', { id }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))); };

  return (
    <Screen testID="screen-chat" edges={['top', 'left', 'right']}>
      <Bar title={session?.title || GLOSSARY.newChat} subtitle={[session ? statusWord(session.status) : null, session?.model, project?.name].filter(Boolean).join(' · ')}
        onBack={back} />
      <KeyboardAvoidingView style={s.fill} behavior={keyboardBehavior()}>
        <ScrollView ref={scroller} style={s.fill} contentContainerStyle={st.thread} keyboardDismissMode="interactive"
          scrollEventThrottle={32}
          onScroll={(e) => {
            const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
            const near = sticksToEnd(pxFromEnd(contentSize.height, layoutMeasurement.height, contentOffset.y));
            stick.current = near;
            if (near) setShowJump(false);
          }}
          onContentSizeChange={() => {
            if (stick.current) scroller.current?.scrollToEnd({ animated: false });
            else setShowJump(true);
          }} testID="chat-thread">
          {messages.map((m, i) => {
            const stopped = m.parts.some((p) => p.type === 'notice' && p.kind === 'stopped');
            const later = messages.slice(i + 1).some((x) => x.parts.some((p) => !((p.type === 'notice' && p.kind === 'stopped') || (INTERRUPT.quietParts as readonly string[]).includes(p.type))));
            const prior = [...messages.slice(0, i)].reverse().find((x) => x.role === 'user' && !x.queued);
            const priorText = prior?.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim() ?? '';
            const followUp = online && !working && stopped && !later ? {
              busy: sending,
              onContinue: () => { void sendRaw(INTERRUPT.continuePrompt); },
              ...(priorText ? { onRetry: () => { void sendRaw(priorText); } } : {}),
            } : undefined;
            return <MessageView key={m.id} m={m} failed={failed} followUp={followUp} />;
          })}
          {Object.entries(chat?.streaming ?? {}).filter(([, t]) => t.trim()).map(([id, t]) => <View key={id} style={st.agent}><Prose text={t} /></View>)}
          {working && streaming.length === 0 ? (
            <View style={st.working} testID="chat-working">
              <View style={[st.mark, { backgroundColor: c['attn-running'] }]} />
              <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{A.working}</T>
            </View>
          ) : null}
          {openPending.slice(1).map((p) => <PermissionCard key={p.id} p={p} sessionId={id} conn={conn} />)}
        </ScrollView>
        {showJump ? (
          <Pressable accessibilityRole="button" accessibilityLabel={PHONE_CHAT_V2.copy.jumpLatest} testID="jump-latest"
            onPress={() => { stick.current = true; setShowJump(false); scroller.current?.scrollToEnd({ animated: true }); }}
            style={[st.jump, { backgroundColor: c.card, borderColor: c.separator }]}>
            <Chevron color={c.foreground} dir="down" size={SPACE.md} />
            <T style={[TYPE.footnote, { color: c.foreground }]}>{PHONE_CHAT_V2.copy.jumpLatest}</T>
          </Pressable>
        ) : null}
        <View style={[st.composer, { borderTopColor: c.separator, backgroundColor: c.background, paddingBottom: keyboardUp ? SPACE.sm : Math.max(insets.bottom, SPACE.sm) }]}>
          {headPending ? <PermissionCard p={headPending} sessionId={id} conn={conn} /> : null}
          {openPending.length > 1 ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} testID="more-below">{PHONE_WEB.copy.composer.moreBelow(openPending.length - 1)}</T> : null}
          {offline ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} testID="offline-reason">{queued.length > 0 ? PHONE_CHAT_V2.copy.queuedSend : PHONE_CHAT_V2.copy.macUnreachable}</T> : null}
          {error ? <RpcNote raw={error} /> : null}
          {headPending && online && !follow && text.length === 0 && !working ? (
            <Pressable accessibilityRole="button" testID="add-follow-up" onPress={() => setFollow(true)} style={({ pressed }) => [{ minHeight: HIT, alignItems: 'center', justifyContent: 'center' }, pressed ? s.pressed : null]}>
              <T style={[TYPE.subhead, { color: c['muted-foreground'] }]}>{PHONE_WEB.copy.composer.followUp}</T>
            </Pressable>
          ) : (
          <View style={st.composerRow}>
            <TextInput style={[st.input, TYPE.body, { color: c.foreground, backgroundColor: c.card, borderColor: c.separator }]} multiline value={text} onChangeText={setText}
              maxFontSizeMultiplier={MAX_SCALE} placeholder={A.messagePlaceholder} placeholderTextColor={c['muted-foreground']} accessibilityLabel={A.messagePlaceholder} testID="composer" />
            {working ? (
              <Pressable accessibilityRole="button" accessibilityLabel={A.stop} onPress={stop} testID="stop" hitSlop={SPACE.xs}
                style={({ pressed }) => [st.round, { backgroundColor: c.muted }, pressed ? s.pressed : null]}>
                <View style={[st.stopSquare, { backgroundColor: c.foreground }]} />
              </Pressable>
            ) : null}
            {!working || text.trim() !== '' ? (
            <Pressable accessibilityRole="button" accessibilityLabel={offline ? PHONE_CHAT_V2.copy.macUnreachable : A.send} accessibilityState={{ disabled: !sendEnabled }} disabled={!sendEnabled} onPress={() => void send()} testID="send" hitSlop={SPACE.xs}
              style={({ pressed }) => [offline ? st.reason : st.round, { backgroundColor: sendEnabled ? c.accent : c.muted }, pressed ? s.pressed : null]}>
              {offline
                ? <T style={[TYPE.caption, { color: sendEnabled ? c['on-accent'] : c['muted-foreground'], textAlign: 'center' }]} maxFontSizeMultiplier={1}>{PHONE_CHAT_V2.copy.macUnreachable}</T>
                : <Chevron color={sendEnabled ? c['on-accent'] : c['muted-foreground']} dir="up" size={SPACE.lg} />}
            </Pressable>
            ) : null}
          </View>
          )}
        </View>
      </KeyboardAvoidingView>
    </Screen>
  );
}

function MessageView({ m, failed, followUp }: { m: Message; failed: ReadonlySet<string>; followUp?: { onContinue: () => void; onRetry?: () => void; busy?: boolean } | undefined }) {
  const { c } = useTheme();
  // Tool results show as a step's "failed"; a system message is the turn summary (worked, files changed), shown like the agent's.
  if (m.role === 'tool') return null;
  if (m.role === 'user') {
    const text = m.parts.map((p) => (p.type === 'text' ? p.text : '')).join('\n').trim();
    const images = m.parts.flatMap((p) => (p.type === 'image' ? [p.path] : []));
    const warning = m.parts.find((p) => p.type === 'notice' && p.kind === 'info' && p.tone === 'warning');
    const note = warning ?? m.parts.find((p) => p.type === 'notice' && p.kind === 'info');
    const held = warning !== undefined && images.length > 0;
    if (!text && note?.type !== 'notice' && images.length === 0) return null;
    return (
      <View style={st.userWrap} testID="msg-user">
        {text || (note?.type === 'notice' && !held) ? (
          <View style={[st.user, { backgroundColor: c.message }]}>
            {text ? <Prose text={text} color={c['foreground-strong']} /> : null}
            {note?.type === 'notice' && !held ? <T style={[TYPE.footnote, { color: note.tone === 'error' ? c['error-foreground'] : note.tone === 'warning' ? c['warning-foreground'] : c['muted-foreground'] }]} testID="prompt-note">{note.title}</T> : null}
          </View>
        ) : null}
        {images.map((path) => {
          const name = path.split(/[/\\]/).pop() || path;
          return held ? (
            <View key={path} style={[st.fileChip, { backgroundColor: c.card, borderColor: c.separator }]}>
              <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{name}</T>
              <T style={[TYPE.footnote, { color: c['subtle-foreground'] }]}>{`· ${ACP_TURN.pictureMark}`}</T>
            </View>
          ) : <T key={path} style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{name}</T>;
        })}
      </View>
    );
  }
  const stopAt = followUp ? m.parts.findLastIndex((p) => p.type === 'notice' && p.kind === 'stopped') : -1;
  const rows = m.parts.flatMap((p, i) => {
    const muted = [TYPE.footnote, { color: c['muted-foreground'] }];
    switch (p.type) {
      case 'text': return p.text.trim() ? [<Prose key={i} text={p.text.trim()} />] : [];
      case 'tool_use': {
        const bad = failed.has(p.id);
        return [(
          <View key={i} style={st.step} testID="step">
            <View style={[st.stepDot, { backgroundColor: bad ? c.error : c['attn-running'] }]} />
            <T style={[TYPE.footnote, s.shrink, { color: bad ? c['error-foreground'] : c['muted-foreground'] }]} numberOfLines={2}>{stepTitle(p.name, p.input)}{bad ? ` · ${A.toolFailed}` : ''}</T>
          </View>
        )];
      }
      case 'files_changed': return [<T key={i} style={muted}>{A.changedFiles(p.files.length)}</T>];
      case 'worked': return [<T key={i} style={muted}>{A.worked(Math.round(p.durationMs / UNITS.secondMs), p.toolCount)}</T>];
      case 'notice':
        if (p.kind === 'stopped') {
          return [(
            <View key={i} style={st.stop} accessibilityLiveRegion={followUp && i === stopAt ? 'polite' : 'none'}>
              <View style={st.follow}>
                <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{p.title}</T>
                {followUp && i === stopAt ? <T style={[TYPE.footnote, { color: c['subtle-foreground'] }]}>{INTERRUPT.copy.stoppedDetail}</T> : null}
                {followUp && i === stopAt ? (
                  <Pressable accessibilityRole="button" accessibilityLabel={INTERRUPT.copy.continue} accessibilityHint={INTERRUPT.copy.continueHint} accessibilityState={{ disabled: !!followUp.busy }} disabled={!!followUp.busy} onPress={() => { tapHaptic(); followUp.onContinue(); }} style={({ pressed }) => [st.followBtn, { backgroundColor: pressed ? c.hover : 'transparent' }, followUp.busy ? { opacity: 0.4 } : null]}><T style={[TYPE.footnote, SEMIBOLD, { color: c.foreground }]}>{INTERRUPT.copy.continue}</T></Pressable>
                ) : null}
                {followUp && i === stopAt && followUp.onRetry ? (
                  <Pressable accessibilityRole="button" accessibilityLabel={INTERRUPT.copy.retry} accessibilityState={{ disabled: !!followUp.busy }} disabled={!!followUp.busy} onPress={() => { tapHaptic(); followUp.onRetry?.(); }} style={({ pressed }) => [{ minHeight: HIT, justifyContent: 'center', opacity: followUp.busy ? 0.4 : pressed ? 0.6 : 1 }]}><T style={[TYPE.footnote, { color: c['subtle-foreground'] }]}>{INTERRUPT.copy.retry}</T></Pressable>
                ) : null}
              </View>
            </View>
          )];
        }
        return [<T key={i} style={[TYPE.footnote, { color: p.tone === 'error' ? c['error-foreground'] : p.tone === 'warning' ? c['warning-foreground'] : c['muted-foreground'] }]}>{p.title}</T>];
      default: return [];
    }
  });
  if (rows.length === 0 && !followUp) return null;
  return (
    <View style={st.agent} testID="msg-agent">
      {rows}
    </View>
  );
}

/** A request waiting on you: the same card as the newer chat screen (one approval design, one set of rules). */
function PermissionCard({ p, sessionId, conn }: { p: Permission; sessionId: string; conn: Connection }) {
  return <Approval p={p} sessionId={sessionId} conn={conn} />;
}

const ROUND = HIT - SPACE.xs * 2;
const st = StyleSheet.create({
  thread: { flexGrow: 1, justifyContent: 'flex-end', paddingHorizontal: SPACE.lg, paddingVertical: SPACE.lg, gap: SPACE.lg },
  userWrap: { alignSelf: 'flex-end', maxWidth: '85%', alignItems: 'flex-end', gap: SPACE.xs },
  fileChip: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, borderWidth: HAIRLINE, borderRadius: RADIUS.control, paddingHorizontal: SPACE.sm, paddingVertical: SPACE.xs / 2 },
  user: { paddingHorizontal: SPACE.md + SPACE.xs, paddingVertical: SPACE.sm + SPACE.xs / 2, borderRadius: RADIUS.bubble, gap: SPACE.sm },
  stop: { alignItems: 'flex-start', gap: SPACE.xs },
  follow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: SPACE.sm },
  followBtn: { minHeight: HIT, justifyContent: 'center', paddingHorizontal: SPACE.md, borderRadius: RADIUS.bubble },
  agent: { gap: SPACE.sm },
  step: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  stepDot: { width: SPACE.xs * 1.5, height: SPACE.xs * 1.5, borderRadius: SPACE.xs },
  working: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  mark: { width: SPACE.sm, height: SPACE.sm, borderRadius: SPACE.xs },
  waiting: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  card: { padding: SPACE.lg, gap: SPACE.md, borderRadius: RADIUS.card, borderWidth: HAIRLINE },
  planWell: { padding: SPACE.md, borderRadius: RADIUS.control },
  actions: { flexDirection: 'row', gap: SPACE.md },
  composer: { paddingHorizontal: SPACE.md, paddingTop: SPACE.sm, gap: SPACE.xs, borderTopWidth: HAIRLINE },
  composerRow: { flexDirection: 'row', alignItems: 'flex-end', gap: SPACE.sm },
  input: { flex: 1, minHeight: ROUND, maxHeight: TYPE.body.lineHeight! * 6, borderWidth: HAIRLINE, borderRadius: RADIUS.control, paddingHorizontal: SPACE.lg, paddingTop: SPACE.sm, paddingBottom: SPACE.sm },
  round: { width: ROUND, height: ROUND, borderRadius: ROUND / 2, alignItems: 'center', justifyContent: 'center' },
  stopSquare: { width: SPACE.md, height: SPACE.md, borderRadius: SPACE.xs / 2 },
  reason: { minHeight: ROUND, maxWidth: 120, borderRadius: ROUND / 2, alignItems: 'center', justifyContent: 'center', paddingHorizontal: SPACE.sm },
  jump: { position: 'absolute', alignSelf: 'center', bottom: 88, flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, minHeight: HIT - SPACE.sm, paddingHorizontal: SPACE.md, borderRadius: RADIUS.pill, borderWidth: HAIRLINE },
});
