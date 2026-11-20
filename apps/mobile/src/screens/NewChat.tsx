import { useEffect, useMemo, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { accountFor, has, type Connection } from '@idx/phone-core';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { AGENT_CHOICE_LABEL, GLOSSARY, PHONE_REMOTE, permissionModeInfo, phoneStartMode, type PhoneKind } from '@idx/protocol/config';
import { back, go, upsertSession, useApp } from '../store';
import { BIG, HAIRLINE, MAX_SCALE, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { RpcNote } from '../chat/RpcNote';
import { Bar, Screen, SectionTitle, s, useKeyboardUp } from '../ui';
import { Button, Chevron, Chip, Row, Sheet, T, Textarea } from '../kit';

const A = PHONE_REMOTE.app;
const N = PHONE_REMOTE.native.copy;
const V = PHONE_REMOTE.v2.newChat;
const NC = PHONE_NATIVE.newChat;
/** IDX-674 P1: the native app starts chats only in the modes that ask before acting. Bypass from the native app waits for Face ID (P2). */
export const NATIVE_START_MODES = PHONE_REMOTE.modes.filter((m) => m !== 'bypass');

/** New chat: project, agent, mode, first message. Nothing is made until Start. */
export function NewChatScreen({ conn, projectId: initialProject, autoFocus }: { conn: Connection; projectId?: string | undefined; /** Opens with the keyboard up (the pictures of the keyboard state). */ autoFocus?: boolean }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const keyboardUp = useKeyboardUp();
  const projects = useApp((x) => x.projects);
  const profiles = useApp((x) => x.profiles);
  const safety = useApp((x) => x.safety);
  const choices = useMemo(() => projects.filter((p) => !p.archived).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt).slice(0, 12), [projects]);
  const agents = useMemo(() => PHONE_REMOTE.kinds.filter((k) => accountFor(profiles, k) !== undefined), [profiles]);
  const allowNone = useApp((x) => x.compat !== null && has(x.compat, 'quick.chat'));
  const [projectId, setProjectId] = useState<string | null>(initialProject ?? null);
  const [kind, setKind] = useState<PhoneKind | null>(null);
  const [mode, setMode] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [model, setModel] = useState('');
  const [models, setModels] = useState<Array<{ id: string; label?: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, setProjectsOpen] = useState(false);
  const [open, setOpen] = useState<Picker | null>(null);
  const pid = projectId;
  const agent = kind ?? agents[0] ?? null;
  const startMode = mode ?? (pid ? phoneStartMode(safety, pid, NATIVE_START_MODES) : PHONE_REMOTE.defaultMode);
  const account = agent ? accountFor(profiles, agent) : undefined;
  useEffect(() => {
    setModel('');
    setModels([]);
    if (!account) return;
    let live = true;
    void conn.call('account.models', { id: account.id }).then((r) => { if (live) setModels(r.models.map((m) => ({ id: m.value, label: m.displayName }))); }, () => undefined);
    return () => { live = false; };
  }, [conn, account?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = async () => {
    if (!agent || !text.trim()) return;
    if (!pid && !allowNone) { setError(PHONE_WEB.copy.newChatEmpty.updateMac); return; }
    setBusy(true);
    setError(null);
    try {
      const account = accountFor(profiles, agent);
      const opts = { kind: agent, permissionMode: startMode as (typeof NATIVE_START_MODES)[number], ...(account ? { profileId: account.id } : {}), ...(model ? { model } : {}) };
      const session = pid
        ? await conn.call('session.create', { projectId: pid, ...opts })
        : (await conn.call('session.quickStart', { ...opts, firstPrompt: text.trim() })).session;
      upsertSession(session);
      await conn.call('session.send', { id: session.id, input: { text: text.trim() } });
      go({ name: 'chat', id: session.id });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const projectLabel = pid ? (choices.find((p) => p.id === pid)?.quick ? GLOSSARY.noProject : choices.find((p) => p.id === pid)?.name ?? N.project) : GLOSSARY.noProject;
  const modelLabel = model ? (models.find((m) => m.id === model)?.label || model) : V.modelDefault;
  const modeLabel = permissionModeInfo(startMode as (typeof NATIVE_START_MODES)[number]).label;
  const canStart = !busy && !!agent && !!text.trim();
  // Start never sits greyed without a reason: one line says what is missing.
  const why = !agent ? A.noAgents : !text.trim() ? NC.needsText : null;
  const pick = (what: Picker) => { setProjectsOpen(false); setOpen(what); };
  const projectOptions: ReadonlyArray<{ id: string | null; label: string }> = [
    ...(allowNone ? [{ id: null, label: GLOSSARY.noProject }] : []),
    ...choices.map((p) => ({ id: p.id as string | null, label: p.quick ? GLOSSARY.noProject : p.name })),
  ];

  return (
    <Screen testID="screen-new-chat" edges={['top', 'left', 'right']}>
      <Bar title={GLOSSARY.newChat} onBack={back} />
      <KeyboardAvoidingView style={s.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView style={s.fill} contentContainerStyle={st.page} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
          <Textarea style={st.field} value={text} onChangeText={setText} autoFocus={autoFocus}
            placeholder={A.firstMessagePlaceholder} accessibilityLabel={A.firstMessagePlaceholder} testID="first-message" />
          {/* IDX-1256 round 2: one card, four rows, each with its current value; a tap opens a sheet with the choices. */}
          <View style={[st.group, { backgroundColor: c.card }]} testID="new-chat-setup">
            <SetupRow first label={N.project} value={projectLabel} onPress={() => pick('project')} testID="project-picker" />
            {agents.length > 1 ? <SetupRow label={A.agent} value={agent ? AGENT_CHOICE_LABEL[agent] : ''} onPress={() => pick('agent')} testID="agent-picker" /> : null}
            {models.length > 0 ? <SetupRow label={V.model} value={modelLabel} onPress={() => pick('model')} testID="model-picker" /> : null}
            <SetupRow label={A.mode} value={modeLabel} onPress={() => pick('mode')} testID="mode-picker" />
          </View>
          {!allowNone && choices.filter((p) => !p.quick).length === 0 ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} testID="new-chat-update-mac">{PHONE_WEB.copy.newChatEmpty.updateMac}</T> : null}
          {agents.length === 0 ? <T style={[TYPE.subhead, { color: c['muted-foreground'] }]}>{A.noAgents}</T> : null}
          <SectionTitle title={V.templates} inset={false} />
          <View style={st.chips} accessibilityLabel={V.templates}>
            {V.templatesList.map((t) => (
              <Chip key={t.id} on={text === t.text} label={t.label} onPress={() => setText(t.text)} testID={`template-${t.id}`} />
            ))}
          </View>
          {error ? <RpcNote raw={error} testID="new-chat-error" /> : null}
        </ScrollView>
        <View style={[st.bottom, { borderTopColor: c.separator, backgroundColor: c.background, paddingBottom: keyboardUp ? SPACE.sm : Math.max(insets.bottom, SPACE.sm) }]}>
          {why ? <T style={[TYPE.footnote, st.why, { color: c['muted-foreground'] }]} testID="start-why">{why}</T> : null}
          <Button size="big" variant="primary" label={busy ? A.starting : A.start} onPress={() => void start()} disabled={!canStart} testID="start-chat" />
        </View>
      </KeyboardAvoidingView>
      <Sheet visible={open !== null} onClose={() => setOpen(null)} detent="medium" testID="new-chat-sheet">
        <T style={[TYPE.title3, { color: c['foreground-strong'] }]} accessibilityRole="header">{NC.choose(open === 'project' ? N.project : open === 'agent' ? A.agent : open === 'model' ? V.model : A.mode)}</T>
        <View style={[st.group, st.sheetGroup, { backgroundColor: c.card }]}>
          {open === 'project' ? projectOptions.map((p, i) => (
            <Row key={p.id ?? 'none'} variant="selectable" first={i === 0} selected={pid === p.id} title={p.label} onPress={() => { setProjectId(p.id); setOpen(null); }} testID={p.id ? `project-${p.id}` : 'project-none'} />
          )) : null}
          {open === 'agent' ? agents.map((k, i) => (
            <Row key={k} variant="selectable" first={i === 0} selected={agent === k} title={AGENT_CHOICE_LABEL[k]} onPress={() => { setKind(k); setOpen(null); }} testID={`agent-${k}`} />
          )) : null}
          {open === 'model' ? [{ id: '', label: V.modelDefault }, ...models].map((m, i) => (
            <Row key={m.id || 'default'} variant="selectable" first={i === 0} selected={model === m.id} title={m.label || m.id} onPress={() => { setModel(m.id); setOpen(null); }} testID={m.id ? `model-${m.id}` : 'model-default'} />
          )) : null}
          {open === 'mode' ? NATIVE_START_MODES.map((m, i) => (
            <Row key={m} variant="selectable" first={i === 0} selected={startMode === m} title={permissionModeInfo(m).label} detail={permissionModeInfo(m).description} onPress={() => { setMode(m); setOpen(null); }} testID={`mode-${m}`} />
          )) : null}
        </View>
      </Sheet>
    </Screen>
  );
}

type Picker = 'project' | 'agent' | 'model' | 'mode';

/** A setup row: the name and its current value side by side; with large text the value goes under the name (never a word cut in two). */
function SetupRow({ label, value, onPress, testID, first }: { label: string; value: string; onPress: () => void; testID: string; first?: boolean }) {
  const { c } = useTheme();
  const big = useWindowDimensions().fontScale >= 1.3;
  if (!big) return <Row variant="nav" first={first} title={label} accessory={<Value text={value} />} onPress={onPress} testID={testID} accessibilityLabel={`${label}: ${value}`} />;
  return (
    <Row variant="nav" first={first} onPress={onPress} testID={testID} accessibilityLabel={`${label}: ${value}`}>
      <T style={[TYPE.body, { color: c['foreground-strong'] }]}>{label}</T>
      <T style={[TYPE.body, { color: c['muted-foreground'] }]}>{value}</T>
    </Row>
  );
}

/** The current value at the end of a setup row, quiet ink. */
function Value({ text }: { text: string }) {
  const { c } = useTheme();
  const big = useWindowDimensions().fontScale >= 1.3;
  return (
    <View style={[st.value, big ? st.valueBig : null]}>
      <T style={[TYPE.body, st.valueText, { color: c['muted-foreground'] }]} numberOfLines={big ? 2 : 1} ellipsizeMode="middle" cutOk maxFontSizeMultiplier={MAX_SCALE}>{text}</T>
      <Chevron color={c['subtle-foreground']} dir="right" size={SPACE.md} />
    </View>
  );
}

const st = StyleSheet.create({
  page: { paddingHorizontal: SPACE.lg, paddingTop: SPACE.md, paddingBottom: SPACE.xl, gap: SPACE.md },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm },
  field: { minHeight: TYPE.body.lineHeight! * 4, borderWidth: HAIRLINE, borderRadius: RADIUS.card, padding: SPACE.lg, paddingTop: SPACE.md, textAlignVertical: 'top' },
  group: { borderRadius: RADIUS.card, overflow: 'hidden' },
  sheetGroup: { marginTop: SPACE.sm },
  value: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, maxWidth: '60%' },
  valueText: { flexShrink: 1 },
  /** Large text: the value may take the row's width and wrap rather than cut. */
  valueBig: { maxWidth: '100%' },
  why: { textAlign: 'center' },
  bottom: { paddingHorizontal: SPACE.lg, paddingTop: SPACE.sm, gap: SPACE.sm, borderTopWidth: HAIRLINE },
});
