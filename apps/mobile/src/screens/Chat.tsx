import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { questionsOf, requestDetail, stepTitle, type Connection } from '@idx/phone-core';
import { GLOSSARY, PERMISSION_ANSWER, PHONE_REMOTE, UNITS } from '@idx/protocol/config';
import type { Message, Permission, PermissionDecision } from '@idx/protocol/schemas';
import { loadChat } from '../net';
import { go, useApp } from '../store';
import { HAIRLINE, HIT, MAX_SCALE, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme } from '../theme';
import { Bar, Btn, Screen, T, s, statusWord, useKeyboardUp } from '../ui';

const A = PHONE_REMOTE.app;
const N = PHONE_REMOTE.native.copy;

/** One chat: its messages (live), what waits on you (Allow / Deny), Stop while it works, and the message box. */
export function ChatScreen({ id, conn }: { id: string; conn: Connection }) {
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
  const canSend = online && !sending && !!text.trim();

  const send = async () => {
    const t = text.trim();
    if (!t) return;
    setSending(true);
    setError(null);
    try {
      await conn.call('session.send', { id, input: { text: t } });
      setText('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setSending(false);
  };
  const stop = () => { void conn.call('session.interrupt', { id }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))); };

  return (
    <Screen testID="screen-chat" edges={['top', 'left', 'right']}>
      <Bar title={session?.title || GLOSSARY.newChat} subtitle={[project?.name, session ? statusWord(session.status) : null].filter(Boolean).join(' · ')}
        onBack={() => go({ name: 'inbox' })} backLabel={N.backToInbox} />
      <KeyboardAvoidingView style={s.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView ref={scroller} style={s.fill} contentContainerStyle={st.thread} keyboardDismissMode="interactive"
          onContentSizeChange={() => scroller.current?.scrollToEnd({ animated: false })} testID="chat-thread">
          {messages.map((m) => <MessageView key={m.id} m={m} failed={failed} />)}
          {streaming.map((t, i) => <View key={i} style={st.agent}><Prose text={t} /></View>)}
          {working && streaming.length === 0 ? (
            <View style={st.working} testID="chat-working">
              <ActivityIndicator size="small" color={c['muted-foreground']} />
              <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{A.working}</T>
            </View>
          ) : null}
          {(chat?.pending ?? []).map((p) => <PermissionCard key={p.id} p={p} sessionId={id} conn={conn} />)}
        </ScrollView>
        <View style={[st.composer, { borderTopColor: c.separator, backgroundColor: c.background, paddingBottom: keyboardUp ? SPACE.sm : Math.max(insets.bottom, SPACE.sm) }]}>
          {error ? <T style={[TYPE.footnote, st.composerError, { color: c['error-foreground'] }]} accessibilityRole="alert" testID="chat-error">{error}</T> : null}
          <View style={st.composerRow}>
            <TextInput style={[st.input, TYPE.body, { color: c.foreground, backgroundColor: c.card, borderColor: c.separator }]} multiline value={text} onChangeText={setText}
              maxFontSizeMultiplier={MAX_SCALE} placeholder={A.messagePlaceholder} placeholderTextColor={c['subtle-foreground']} accessibilityLabel={A.messagePlaceholder} testID="composer" />
            {working ? (
              <Pressable accessibilityRole="button" accessibilityLabel={A.stop} onPress={stop} testID="stop" hitSlop={SPACE.xs}
                style={({ pressed }) => [st.round, { backgroundColor: c['error-surface'] }, pressed ? s.pressed : null]}>
                <View style={[st.stopSquare, { backgroundColor: c['error-foreground'] }]} />
              </Pressable>
            ) : null}
            <Pressable accessibilityRole="button" accessibilityLabel={A.send} accessibilityState={{ disabled: !canSend }} disabled={!canSend} onPress={() => void send()} testID="send" hitSlop={SPACE.xs}
              style={({ pressed }) => [st.round, { backgroundColor: canSend ? c.accent : c.muted }, pressed ? s.pressed : null]}>
              <T style={[TYPE.headline, { color: canSend ? c['on-accent'] : c['subtle-foreground'] }]} maxFontSizeMultiplier={1}>↑</T>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Screen>
  );
}

/** Splits a reply into prose and fenced code blocks (```), so code keeps its lines in a monospaced well. */
export function splitFences(text: string): Array<{ code: boolean; text: string }> {
  const out: Array<{ code: boolean; text: string }> = [];
  const re = /```[^\n]*\n?([\s\S]*?)```/g;
  let at = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const before = text.slice(at, m.index).trim();
    if (before) out.push({ code: false, text: before });
    out.push({ code: true, text: (m[1] ?? '').replace(/\n$/, '') });
    at = m.index + m[0].length;
  }
  const rest = text.slice(at).trim();
  if (rest) out.push({ code: false, text: rest });
  return out;
}

function Prose({ text, color }: { text: string; color?: string }) {
  const { c } = useTheme();
  return (
    <>
      {splitFences(text).map((b, i) => (b.code ? <CodeBlock key={i} text={b.text} /> : <T key={i} style={[TYPE.body, { color: color ?? c.foreground }]} selectable>{b.text}</T>))}
    </>
  );
}

function CodeBlock({ text }: { text: string }) {
  const { c } = useTheme();
  return (
    <ScrollView horizontal style={[st.code, { backgroundColor: c.well, borderColor: c['well-border'] }]} contentContainerStyle={st.codeInner} showsHorizontalScrollIndicator={false}>
      <T style={[TYPE.code, { color: c['well-foreground'] }]} selectable>{text}</T>
    </ScrollView>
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
        <Btn big kind="primary" label={A.allow} disabled={busy} onPress={() => void answer('allow')} testID="allow" style={s.grow} />
        <Btn big label={A.deny} disabled={busy} onPress={() => void answer('deny')} testID="deny" style={s.grow} />
      </View>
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
  code: { borderRadius: RADIUS.control, borderWidth: HAIRLINE, flexGrow: 0 },
  codeInner: { paddingHorizontal: SPACE.md, paddingVertical: SPACE.sm + SPACE.xs / 2 },
  planWell: { padding: SPACE.md, borderRadius: RADIUS.control },
  actions: { flexDirection: 'row', gap: SPACE.md },
  composer: { paddingHorizontal: SPACE.md, paddingTop: SPACE.sm, gap: SPACE.xs, borderTopWidth: HAIRLINE },
  composerError: { paddingHorizontal: SPACE.xs },
  composerRow: { flexDirection: 'row', alignItems: 'flex-end', gap: SPACE.sm },
  input: { flex: 1, minHeight: ROUND, maxHeight: TYPE.body.lineHeight! * 6, borderWidth: HAIRLINE, borderRadius: ROUND / 2, paddingHorizontal: SPACE.lg, paddingTop: SPACE.sm, paddingBottom: SPACE.sm },
  round: { width: ROUND, height: ROUND, borderRadius: ROUND / 2, alignItems: 'center', justifyContent: 'center' },
  stopSquare: { width: SPACE.md, height: SPACE.md, borderRadius: SPACE.xs / 2 },
});
