import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { allowPath, chatV2On, isReachabilityError, pxFromEnd, questionsOf, queueSend, requestDetail, stepTitle, sticksToEnd, type Connection } from '@idx/phone-core';
import { GLOSSARY, PERMISSION_ANSWER, PHONE_CHAT_V2, PHONE_REMOTE, UNITS } from '@idx/protocol/config';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import type { Message, Permission, PermissionDecision } from '@idx/protocol/schemas';
import { Sheet } from '../chat/Sheet';
import { tapHaptic } from '../haptic';
import { loadChat } from '../net';
import { UndoToast, useArmedAction } from '../safeAllow';
import { go, useApp } from '../store';
import { HAIRLINE, HIT, MAX_SCALE, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme } from '../theme';
import { RpcNote } from '../chat/RpcNote';
import { Bar, Btn, Chevron, Screen, T, s, statusWord, useKeyboardUp } from '../ui';
import { ChatV2 } from './ChatV2';
import { CodeBlock, Prose, splitFences } from './ChatParts';

export { splitFences };

const A = PHONE_REMOTE.app;
const N = PHONE_REMOTE.native.copy;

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
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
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

  const messages = chat?.messages ?? [];
  const failed = useMemo(() => {
    const out = new Set<string>();
    for (const m of messages) for (const p of m.parts) if (p.type === 'tool_result' && p.isError) out.add(p.id);
    return out;
  }, [messages]);
  const streaming = Object.values(chat?.streaming ?? {}).filter((t) => t.trim());
  const working = session?.status === 'working';
  const sendEnabled = !sending && !!text.trim();
  const offline = !online;

  const send = async () => {
    const t = text.trim();
    if (!t || sending) return;
    if (!online) {
      setQueued((q) => queueSend(q, t));
      setText('');
      return;
    }
    setSending(true);
    setError(null);
    try {
      await conn.call('session.send', { id, input: { text: t } });
      setText('');
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      if (isReachabilityError(raw)) setQueued((q) => queueSend(q, t));
      else setError(raw);
    }
    setSending(false);
  };
  const flushing = useRef(false);
  useEffect(() => {
    if (!online || queued.length === 0 || flushing.current) return;
    const next = queued[0]!;
    flushing.current = true;
    setQueued((q) => q.slice(1));
    setSending(true);
    void conn.call('session.send', { id, input: { text: next } }).catch((e: unknown) => {
      const raw = e instanceof Error ? e.message : String(e);
      if (isReachabilityError(raw)) setQueued((q) => [next, ...q]);
      else setError(raw);
    }).finally(() => { flushing.current = false; setSending(false); });
  }, [conn, id, online, queued.length]);
  const stop = () => { void conn.call('session.interrupt', { id }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))); };

  return (
    <Screen testID="screen-chat" edges={['top', 'left', 'right']}>
      <Bar title={session?.title || GLOSSARY.newChat} subtitle={[project?.name, session ? statusWord(session.status) : null].filter(Boolean).join(' · ')}
        onBack={() => go({ name: 'inbox' })} backLabel={N.backToInbox} />
      <KeyboardAvoidingView style={s.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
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
          {messages.map((m) => <MessageView key={m.id} m={m} failed={failed} />)}
          {Object.entries(chat?.streaming ?? {}).filter(([, t]) => t.trim()).map(([id, t]) => <View key={id} style={st.agent}><Prose text={t} /></View>)}
          {working && streaming.length === 0 ? (
            <View style={st.working} testID="chat-working">
              <ActivityIndicator size="small" color={c['muted-foreground']} />
              <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{A.working}</T>
            </View>
          ) : null}
          {(chat?.pending ?? []).map((p) => <PermissionCard key={p.id} p={p} sessionId={id} conn={conn} />)}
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
          {offline ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} testID="offline-reason">{queued.length > 0 ? PHONE_CHAT_V2.copy.queuedSend : PHONE_CHAT_V2.copy.macUnreachable}</T> : null}
          {error ? <RpcNote raw={error} /> : null}
          <View style={st.composerRow}>
            <TextInput style={[st.input, TYPE.body, { color: c.foreground, backgroundColor: c.card, borderColor: c.separator }]} multiline value={text} onChangeText={setText}
              maxFontSizeMultiplier={MAX_SCALE} placeholder={A.messagePlaceholder} placeholderTextColor={c['subtle-foreground']} accessibilityLabel={A.messagePlaceholder} testID="composer" />
            {working ? (
              <Pressable accessibilityRole="button" accessibilityLabel={A.stop} onPress={stop} testID="stop" hitSlop={SPACE.xs}
                style={({ pressed }) => [st.round, { backgroundColor: c['error-surface'] }, pressed ? s.pressed : null]}>
                <View style={[st.stopSquare, { backgroundColor: c['error-foreground'] }]} />
              </Pressable>
            ) : null}
            <Pressable accessibilityRole="button" accessibilityLabel={offline ? PHONE_CHAT_V2.copy.macUnreachable : A.send} accessibilityState={{ disabled: !sendEnabled }} disabled={!sendEnabled} onPress={() => void send()} testID="send" hitSlop={SPACE.xs}
              style={({ pressed }) => [offline ? st.reason : st.round, { backgroundColor: sendEnabled ? c.accent : c.muted }, pressed ? s.pressed : null]}>
              {offline
                ? <T style={[TYPE.caption, { color: sendEnabled ? c['on-accent'] : c['subtle-foreground'], textAlign: 'center' }]} maxFontSizeMultiplier={1}>{PHONE_CHAT_V2.copy.macUnreachable}</T>
                : <Chevron color={sendEnabled ? c['on-accent'] : c['subtle-foreground']} dir="up" size={SPACE.lg} />}
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Screen>
  );
}

function MessageView({ m, failed }: { m: Message; failed: ReadonlySet<string> }) {
  const { c } = useTheme();
  // Tool results show as a step's "failed"; a system message is the turn summary (worked, files changed), shown like the agent's.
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
      case 'notice': return [<T key={i} style={[TYPE.footnote, { color: p.tone === 'error' ? c['error-foreground'] : c['muted-foreground'] }]}>{p.title}</T>];
      default: return [];
    }
  });
  if (rows.length === 0) return null;
  return <View style={st.agent} testID="msg-agent">{rows}</View>;
}

/**
 * A request waiting on you. Tools: Allow / Deny (Always allow stays on the Mac until Face ID lands in P2). Plans: Approve plan /
 * Keep planning. Questions: tap an option. Forms: answered on the Mac. Nothing answers by itself. IDX-743: one clear card with
 * a "Waiting for you" line, the command in a code well, and big (50 pt) side-by-side answers.
 */
function PermissionCard({ p, sessionId, conn }: { p: Permission; sessionId: string; conn: Connection }) {
  const { c } = useTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const armed = useArmedAction(PHONE_CHAT_V2.undoMs);
  const answer = async (decision: PermissionDecision, extra: { answers?: Record<string, string>; message?: string } = {}) => {
    setBusy(true);
    setError(null);
    try {
      await conn.call('session.answerPermission', { id: sessionId, permissionId: p.id, decision, ...extra });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  const serious = p.risk?.level === 'serious';
  // Amber, never red: a request is a blocker, not an error (a serious one gets the full amber edge and its reason in the body colour).
  const box = [st.card, { backgroundColor: c.card, borderColor: serious ? c['attn-needs'] : c['warning-border'] }];
  const title = p.title ?? p.displayName ?? p.tool;
  const waiting = (
    <View style={st.waiting}>
      <View style={[st.stepDot, { backgroundColor: c['attn-needs'] }]} />
      <T style={[TYPE.footnote, SEMIBOLD, { color: c['attn-needs-foreground'] }]}>{A.waiting}</T>
    </View>
  );
  const head = <>{waiting}<T style={[TYPE.headline, { color: c['foreground-strong'] }]}>{title}</T></>;
  const err = error ? <T style={[TYPE.footnote, { color: c['error-foreground'] }]} accessibilityRole="alert">{error}</T> : null;
  const muted = [TYPE.subhead, { color: c['muted-foreground'] }];

  if (p.elicitation) {
    return <View style={box} testID="permission">{head}<T style={muted}>{A.formOnMac}</T></View>;
  }
  const qs = p.isQuestion ? questionsOf(p.input) : [];
  if (qs.length === 1 && !qs[0]!.multiSelect) {
    const q = qs[0]!;
    return (
      <View style={box} testID="permission">
        {waiting}
        <T style={[TYPE.headline, { color: c['foreground-strong'] }]}>{q.question}</T>
        {q.options.map((o, i) => <Btn big key={o.label} label={o.label} disabled={busy} onPress={() => void answer('allow', { answers: { [q.question]: o.label } })} testID={`answer-${i}`} />)}
        {err}
        <Btn kind="plain" label={A.deny} disabled={busy} onPress={() => void answer('deny')} testID="deny" />
      </View>
    );
  }
  if (qs.length > 0) {
    return <View style={box} testID="permission">{head}<T style={muted}>{A.formOnMac}</T></View>;
  }
  if (p.tool === 'ExitPlanMode') {
    const plan = typeof (p.input as { plan?: unknown } | null)?.plan === 'string' ? (p.input as { plan: string }).plan : '';
    return (
      <View style={box} testID="permission">
        {head}
        {plan ? <View style={[st.planWell, { backgroundColor: c.background }]}><T style={[TYPE.subhead, { color: c.foreground }]} selectable>{plan}</T></View> : null}
        {err}
        <View style={st.actions}>
          <Btn big kind="primary" label={A.approvePlan} disabled={busy} onPress={() => void answer('allow')} testID="approve-plan" style={s.grow} />
          <Btn big label={A.keepPlanning} disabled={busy} onPress={() => void answer('deny', { message: PERMISSION_ANSWER.keepPlanning })} testID="keep-planning" style={s.grow} />
        </View>
      </View>
    );
  }
  const detail = p.description ?? requestDetail(p.input);
  return (
    <View style={box} testID="permission">
      {head}
      {detail ? <CodeBlock text={detail} /> : null}
      {p.risk ? <T style={[TYPE.subhead, serious ? SEMIBOLD : null, { color: serious ? c.foreground : c['muted-foreground'] }]}>{p.risk.reason}</T> : null}
      {err}
      <View style={st.actions}>
        <Btn big kind="primary" label={A.allow} disabled={busy} onPress={() => { if (allowPath(p) === 'undo') armed.arm(PHONE_V2.copy.undoAllow, () => void answer('allow')); else setConfirm(true); }} testID="allow" style={s.grow} />
        <Btn big label={A.deny} disabled={busy} onPress={() => { armed.cancel(); void answer('deny'); }} testID="deny" style={s.grow} />
      </View>
      <UndoToast note={armed.note} onUndo={armed.cancel} testID="allow-undo" />
      <Sheet visible={confirm} onClose={() => setConfirm(false)} testID="allow-confirm">
        <T style={[TYPE.headline, { color: c['foreground-strong'] }]}>{PHONE_V2.copy.confirmTitle}</T>
        <T style={[TYPE.subhead, { color: c.foreground }]} selectable testID="allow-confirm-command">{detail ?? title}</T>
        <Btn big kind="primary" label={A.allow} disabled={busy} onPress={() => { tapHaptic(); setConfirm(false); void answer('allow'); }} testID="allow-confirm-send" />
        <Btn big label={PHONE_V2.copy.confirmCancel} onPress={() => setConfirm(false)} testID="allow-confirm-cancel" />
      </Sheet>
    </View>
  );
}

const ROUND = HIT - SPACE.xs * 2;
const st = StyleSheet.create({
  thread: { paddingHorizontal: SPACE.lg, paddingVertical: SPACE.lg, gap: SPACE.lg },
  user: { alignSelf: 'flex-end', maxWidth: '85%', paddingHorizontal: SPACE.md + SPACE.xs, paddingVertical: SPACE.sm + SPACE.xs / 2, borderRadius: RADIUS.bubble, gap: SPACE.sm },
  agent: { gap: SPACE.sm },
  step: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  stepDot: { width: SPACE.xs * 1.5, height: SPACE.xs * 1.5, borderRadius: SPACE.xs },
  working: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  waiting: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  card: { padding: SPACE.lg, gap: SPACE.md, borderRadius: RADIUS.card, borderWidth: HAIRLINE },
  planWell: { padding: SPACE.md, borderRadius: RADIUS.control },
  actions: { flexDirection: 'row', gap: SPACE.md },
  composer: { paddingHorizontal: SPACE.md, paddingTop: SPACE.sm, gap: SPACE.xs, borderTopWidth: HAIRLINE },
  composerRow: { flexDirection: 'row', alignItems: 'flex-end', gap: SPACE.sm },
  input: { flex: 1, minHeight: ROUND, maxHeight: TYPE.body.lineHeight! * 6, borderWidth: HAIRLINE, borderRadius: ROUND / 2, paddingHorizontal: SPACE.lg, paddingTop: SPACE.sm, paddingBottom: SPACE.sm },
  round: { width: ROUND, height: ROUND, borderRadius: ROUND / 2, alignItems: 'center', justifyContent: 'center' },
  stopSquare: { width: SPACE.md, height: SPACE.md, borderRadius: SPACE.xs / 2 },
  reason: { minHeight: ROUND, maxWidth: 120, borderRadius: ROUND / 2, alignItems: 'center', justifyContent: 'center', paddingHorizontal: SPACE.sm },
  jump: { position: 'absolute', alignSelf: 'center', bottom: 88, flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, minHeight: HIT - SPACE.sm, paddingHorizontal: SPACE.md, borderRadius: RADIUS.pill, borderWidth: HAIRLINE },
});
