import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { questionsOf, requestDetail, stepTitle, type Connection } from '@idx/phone-core';
import { GLOSSARY, PERMISSION_ANSWER, PHONE_REMOTE, UNITS } from '@idx/protocol/config';
import type { Message, Permission, PermissionDecision } from '@idx/protocol/schemas';
import { loadChat } from '../net';
import { go, useApp } from '../store';
import { HAIRLINE, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { Bar, Btn, Screen, s, statusWord } from '../ui';

const A = PHONE_REMOTE.app;

/** One chat: its messages (live), what waits on you (Allow / Deny), Stop while it works, and the message box. */
export function ChatScreen({ id, conn }: { id: string; conn: Connection }) {
  const { c } = useTheme();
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
    <Screen testID="screen-chat">
      <Bar title={session?.title || GLOSSARY.newChat} subtitle={[project?.name, session ? statusWord(session.status) : null].filter(Boolean).join(' · ')} onBack={() => go({ name: 'inbox' })} />
      <KeyboardAvoidingView style={s.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView ref={scroller} style={s.fill} contentContainerStyle={st.thread} onContentSizeChange={() => scroller.current?.scrollToEnd({ animated: false })} testID="chat-thread">
          {messages.map((m) => <MessageView key={m.id} m={m} failed={failed} />)}
          {streaming.map((t, i) => <View key={i} style={st.agent}><Text style={[TYPE.body, { color: c.foreground }]}>{t}</Text></View>)}
          {working && streaming.length === 0 ? <Text style={[TYPE.small, { color: c['muted-foreground'] }]} testID="chat-working">{A.working}</Text> : null}
          {(chat?.pending ?? []).map((p) => <PermissionCard key={p.id} p={p} sessionId={id} conn={conn} />)}
        </ScrollView>
        <View style={[st.composer, { borderTopColor: c.border, backgroundColor: c.background }]}>
          {error ? <Text style={[TYPE.small, { color: c.error }]} accessibilityRole="alert" testID="chat-error">{error}</Text> : null}
          <View style={st.composerRow}>
            <TextInput style={[st.input, TYPE.body, { color: c.foreground, backgroundColor: c.card, borderColor: c['field-border'] }]} multiline value={text} onChangeText={setText}
              placeholder={A.messagePlaceholder} placeholderTextColor={c['subtle-foreground']} accessibilityLabel={A.messagePlaceholder} testID="composer" />
            {working ? <Btn label={A.stop} onPress={stop} testID="stop" /> : null}
            <Btn kind="primary" label={A.send} onPress={() => void send()} disabled={!online || sending || !text.trim()} testID="send" />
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
    return <View style={[st.user, { backgroundColor: c.message }]} testID="msg-user"><Text style={[TYPE.body, { color: c.foreground }]}>{text}</Text></View>;
  }
  const rows = m.parts.flatMap((p, i) => {
    const muted = [TYPE.small, { color: c['muted-foreground'] }];
    switch (p.type) {
      case 'text': return p.text.trim() ? [<Text key={i} style={[TYPE.body, { color: c.foreground }]} selectable>{p.text.trim()}</Text>] : [];
      case 'tool_use': return [<Text key={i} style={muted} testID="step">{stepTitle(p.name, p.input)}{failed.has(p.id) ? ` · ${A.toolFailed}` : ''}</Text>];
      case 'files_changed': return [<Text key={i} style={muted}>{A.changedFiles(p.files.length)}</Text>];
      case 'worked': return [<Text key={i} style={muted}>{A.worked(Math.round(p.durationMs / UNITS.secondMs), p.toolCount)}</Text>];
      case 'notice': return [<Text key={i} style={[TYPE.small, { color: p.tone === 'error' ? c.error : c['muted-foreground'] }]}>{p.title}</Text>];
      default: return [];
    }
  });
  if (rows.length === 0) return null;
  return <View style={st.agent} testID="msg-agent">{rows}</View>;
}

/**
 * A request waiting on you. Tools: Allow / Deny (Always allow stays on the Mac until Face ID lands in P2). Plans: Approve plan /
 * Keep planning. Questions: tap an option. Forms: answered on the Mac. Nothing answers by itself.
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
  const box = [st.card, { backgroundColor: c['warning-surface'], borderColor: serious ? c.error : c['warning-border'] }];
  const title = p.title ?? p.displayName ?? p.tool;
  const head = <Text style={[TYPE.body, s.bold, { color: c['foreground-strong'] }]}>{title}</Text>;
  const err = error ? <Text style={[TYPE.small, { color: c.error }]} accessibilityRole="alert">{error}</Text> : null;

  if (p.elicitation) {
    return <View style={box} testID="permission">{head}<Text style={[TYPE.small, { color: c['muted-foreground'] }]}>{A.formOnMac}</Text></View>;
  }
  const qs = p.isQuestion ? questionsOf(p.input) : [];
  if (qs.length === 1 && !qs[0]!.multiSelect) {
    const q = qs[0]!;
    return (
      <View style={box} testID="permission">
        <Text style={[TYPE.body, { color: c.foreground }]}>{q.question}</Text>
        {q.options.map((o, i) => <Btn key={o.label} label={o.label} disabled={busy} onPress={() => void answer('allow', { answers: { [q.question]: o.label } })} testID={`answer-${i}`} />)}
        {err}
        <Btn kind="quiet" label={A.deny} disabled={busy} onPress={() => void answer('deny')} testID="deny" />
      </View>
    );
  }
  if (qs.length > 0) {
    return <View style={box} testID="permission">{head}<Text style={[TYPE.small, { color: c['muted-foreground'] }]}>{A.formOnMac}</Text></View>;
  }
  if (p.tool === 'ExitPlanMode') {
    const plan = typeof (p.input as { plan?: unknown } | null)?.plan === 'string' ? (p.input as { plan: string }).plan : '';
    return (
      <View style={box} testID="permission">
        {head}
        {plan ? <Text style={[TYPE.small, { color: c.foreground }]}>{plan}</Text> : null}
        {err}
        <View style={st.actions}>
          <Btn kind="primary" label={A.approvePlan} disabled={busy} onPress={() => void answer('allow')} testID="approve-plan" />
          <Btn label={A.keepPlanning} disabled={busy} onPress={() => void answer('deny', { message: PERMISSION_ANSWER.keepPlanning })} testID="keep-planning" />
        </View>
      </View>
    );
  }
  const detail = p.description ?? requestDetail(p.input);
  return (
    <View style={box} testID="permission">
      {head}
      {detail ? <Text style={[TYPE.code, st.code, { color: c['well-foreground'], backgroundColor: c.well }]} selectable>{detail}</Text> : null}
      {p.risk ? <Text style={[TYPE.small, { color: c['muted-foreground'] }]}>{p.risk.reason}</Text> : null}
      {err}
      <View style={st.actions}>
        <Btn kind="primary" label={A.allow} disabled={busy} onPress={() => void answer('allow')} testID="allow" />
        <Btn label={A.deny} disabled={busy} onPress={() => void answer('deny')} testID="deny" />
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  thread: { padding: SPACE.lg, gap: SPACE.md },
  user: { alignSelf: 'flex-end', maxWidth: '85%', padding: SPACE.md, borderRadius: RADIUS.card },
  agent: { gap: SPACE.xs },
  card: { padding: SPACE.md, gap: SPACE.sm, borderRadius: RADIUS.card, borderWidth: HAIRLINE },
  code: { padding: SPACE.sm, borderRadius: RADIUS.control, fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }) },
  actions: { flexDirection: 'row', gap: SPACE.sm, flexWrap: 'wrap' },
  composer: { padding: SPACE.sm, gap: SPACE.xs, borderTopWidth: HAIRLINE },
  composerRow: { flexDirection: 'row', alignItems: 'flex-end', gap: SPACE.sm },
  input: { flex: 1, maxHeight: TYPE.body.lineHeight * 6, borderWidth: HAIRLINE, borderRadius: RADIUS.control, paddingHorizontal: SPACE.md, paddingVertical: SPACE.sm },
});
