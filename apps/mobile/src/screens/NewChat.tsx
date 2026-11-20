import { useEffect, useMemo, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { accountFor, has, type Connection } from '@idx/phone-core';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { AGENT_CHOICE_LABEL, GLOSSARY, PHONE_REMOTE, permissionModeInfo, phoneStartMode, type PhoneKind } from '@idx/protocol/config';
import { back, go, upsertSession, useApp } from '../store';
import { MAX_SCALE, SPACE, TYPE, useTheme } from '../theme';
import { RpcNote } from '../chat/RpcNote';
import { ConnectionLine, Screen, s, useKeyboardUp } from '../ui';
import { Chevron, Grouped, NavBar, Row, Section, Sheet, T } from '../kit';
import { Composer, type ComposerChip } from '../chat/Composer';
import { useShotFocus } from '../shotFixture';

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
  const [open, setOpen] = useState<Picker | null>(null);
  const pid = projectId;
  // The message box opens with the keyboard up (a new chat starts by typing). The box takes its focus from this store, so the screen sets it for as long as it is open.
  const focused = useShotFocus((x) => x.focus);
  useEffect(() => {
    const before = useShotFocus.getState().focus;
    useShotFocus.setState({ focus: autoFocus ?? true });
    return () => useShotFocus.setState({ focus: before });
  }, [autoFocus]);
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
  const pick = (what: Picker) => setOpen(what);
  const projectOptions: ReadonlyArray<{ id: string | null; label: string }> = [
    ...(allowNone ? [{ id: null, label: GLOSSARY.noProject }] : []),
    ...choices.map((p) => ({ id: p.id as string | null, label: p.quick ? GLOSSARY.noProject : p.name })),
  ];

  return (
    <Screen testID="screen-new-chat" edges={['top', 'left', 'right']}>
      <NavBar title={GLOSSARY.newChat} onBack={back} backLabel={A.back} />
      <ConnectionLine />
      <KeyboardAvoidingView style={s.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView style={s.fill} contentContainerStyle={st.page} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
          {/* The choices, each a row with its value at the right; a tap opens a sheet of selectable rows. */}
          <Section first grouped testID="new-chat-setup">
            <SetupRow first label={N.project} value={projectLabel} onPress={() => pick('project')} testID="project-picker" />
            {agents.length > 1 ? <SetupRow label={A.agent} value={agent ? AGENT_CHOICE_LABEL[agent] : ''} onPress={() => pick('agent')} testID="agent-picker" /> : null}
            {models.length > 0 ? <SetupRow label={V.model} value={modelLabel} onPress={() => pick('model')} testID="model-picker" /> : null}
            <SetupRow label={A.mode} value={modeLabel} onPress={() => pick('mode')} testID="mode-picker" />
          </Section>
          {!allowNone && choices.filter((p) => !p.quick).length === 0 ? <T style={[TYPE.meta, st.note, { color: c['ink-3'] }]} testID="new-chat-update-mac">{PHONE_WEB.copy.newChatEmpty.updateMac}</T> : null}
          {agents.length === 0 ? <T style={[TYPE.secondary, st.note, { color: c['ink-2'] }]}>{A.noAgents}</T> : null}
          <Section title={V.templates}>
            {V.templatesList.map((t, i) => (
              <Row key={t.id} first={i === 0} variant="nav" title={t.label} onPress={() => setText(t.text)} testID={`template-${t.id}`} />
            ))}
          </Section>
          {error ? <View style={st.note}><RpcNote raw={error} testID="new-chat-error" /></View> : null}
        </ScrollView>
        <View style={{ paddingBottom: keyboardUp ? SPACE.sm : Math.max(insets.bottom, SPACE.sm), backgroundColor: c.background }}>
          <Composer key={focused ? 'focused' : 'idle'} value={text} onChangeText={setText} placeholder={A.firstMessagePlaceholder} onSend={() => void start()} sendEnabled={canStart} sendLabel={busy ? A.starting : A.start}
            working={false} onStop={noop} optionsLabel={GLOSSARY.newChat} onOptions={noop} chips={NO_CHIPS}
            notice={why ? <T style={[TYPE.meta, st.why, { color: c['ink-2'] }]} testID="start-why">{why}</T> : undefined} />
        </View>
      </KeyboardAvoidingView>
      <Sheet visible={open !== null} onClose={() => setOpen(null)} testID="new-chat-sheet">
        <T style={[TYPE.cardTitle, { color: c['foreground-strong'] }]} accessibilityRole="header">{NC.choose(open === 'project' ? N.project : open === 'agent' ? A.agent : open === 'model' ? V.model : A.mode)}</T>
        <Grouped style={st.sheetGroup}>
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
        </Grouped>
      </Sheet>
    </Screen>
  );
}

type Picker = 'project' | 'agent' | 'model' | 'mode';
const noop = (): void => undefined;
const NO_CHIPS: readonly ComposerChip[] = [];

/** A setup row: the name (quiet) and its chosen value (strong) side by side; with large text the value goes under the name (never a word cut in two). */
function SetupRow({ label, value, onPress, testID, first }: { label: string; value: string; onPress: () => void; testID: string; first?: boolean }) {
  const { c } = useTheme();
  const big = useWindowDimensions().fontScale >= 1.3;
  if (!big) return <Row variant="nav" first={first} title={label} accessory={<Value text={value} />} onPress={onPress} testID={testID} accessibilityLabel={`${label}: ${value}`} />;
  return (
    <Row variant="nav" first={first} onPress={onPress} testID={testID} accessibilityLabel={`${label}: ${value}`}>
      <T style={[TYPE.secondary, { color: c['ink-2'] }]}>{label}</T>
      <T style={[TYPE.rowTitle, { color: c['foreground-strong'] }]}>{value}</T>
    </Row>
  );
}

/** The chosen value at the end of a setup row, in strong ink, then the chevron. */
function Value({ text }: { text: string }) {
  const { c } = useTheme();
  return (
    <View style={st.value}>
      <T style={[TYPE.rowTitle, st.valueText, { color: c['foreground-strong'] }]} numberOfLines={1} ellipsizeMode="middle" cutOk maxFontSizeMultiplier={MAX_SCALE}>{text}</T>
      <Chevron color={c['ink-3']} dir="right" size={SPACE.md} />
    </View>
  );
}

const st = StyleSheet.create({
  page: { paddingTop: SPACE.sm, paddingBottom: SPACE.lg },
  note: { marginHorizontal: SPACE.lg, marginTop: SPACE.md },
  sheetGroup: { marginTop: SPACE.sm, marginHorizontal: 0 },
  value: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, maxWidth: '60%' },
  valueText: { flexShrink: 1 },
  why: { marginHorizontal: SPACE.sm },
});
