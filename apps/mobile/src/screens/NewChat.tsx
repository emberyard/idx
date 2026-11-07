import { useEffect, useMemo, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { accountFor, type Connection } from '@idx/phone-core';
import { AGENT_CHOICE_LABEL, GLOSSARY, PHONE_REMOTE, permissionModeInfo, phoneStartMode, type PhoneKind } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { back, go, upsertSession, useApp } from '../store';
import { HAIRLINE, MAX_SCALE, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { RpcNote } from '../chat/RpcNote';
import { Bar, Btn, Chip, Screen, T, s, useKeyboardUp } from '../ui';

const A = PHONE_REMOTE.app;
const N = PHONE_REMOTE.native.copy;
const V = PHONE_REMOTE.v2.newChat;
/** IDX-674 P1: the native app starts chats only in the modes that ask before acting. Bypass from the native app waits for Face ID (P2). */
export const NATIVE_START_MODES = PHONE_REMOTE.modes.filter((m) => m !== 'bypass');

/** New chat: project, agent, mode, first message. Nothing is made until Start. */
export function NewChatScreen({ conn, projectId: initialProject }: { conn: Connection; projectId?: string | undefined }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const keyboardUp = useKeyboardUp();
  const projects = useApp((x) => x.projects);
  const profiles = useApp((x) => x.profiles);
  const safety = useApp((x) => x.safety);
  const online = useApp((x) => x.conn === 'online');
  const choices = useMemo(() => projects.filter((p) => !p.archived).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt).slice(0, 12), [projects]);
  const agents = useMemo(() => PHONE_REMOTE.kinds.filter((k) => accountFor(profiles, k) !== undefined), [profiles]);
  const [projectId, setProjectId] = useState<string | null>(initialProject ?? null);
  const [kind, setKind] = useState<PhoneKind | null>(null);
  const [mode, setMode] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [modelsOpen, setModelsOpen] = useState(false);
  const [model, setModel] = useState('');
  const [models, setModels] = useState<Array<{ id: string; label?: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [showRun, setShowRun] = useState(false);
  const pid = projectId ?? choices[0]?.id ?? null;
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
    if (!online || !pid || !agent || !text.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const account = accountFor(profiles, agent);
      const session = await conn.call('session.create', { projectId: pid, kind: agent, permissionMode: startMode as (typeof NATIVE_START_MODES)[number], ...(account ? { profileId: account.id } : {}), ...(model ? { model } : {}) });
      upsertSession(session);
      await conn.call('session.send', { id: session.id, input: { text: text.trim() } });
      go({ name: 'chat', id: session.id });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const modelHead = models.slice(0, V.modelChipCap);
  const pickedModel = models.find((m) => m.id === model);
  const shownModels = modelsOpen || !pickedModel || modelHead.some((m) => m.id === pickedModel.id)
    ? (modelsOpen ? models : modelHead)
    : [...modelHead, pickedModel];

  return (
    <Screen testID="screen-new-chat" edges={['top', 'left', 'right']}>
      <Bar title={GLOSSARY.newChat} onBack={back} />
      <KeyboardAvoidingView style={s.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={st.page} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
          <TextInput style={[st.field, TYPE.body, { color: c.foreground, backgroundColor: c.card, borderColor: c.separator }]} multiline autoFocus value={text} onChangeText={setText}
            maxFontSizeMultiplier={MAX_SCALE} placeholder={A.firstMessagePlaceholder} placeholderTextColor={c['muted-foreground']} accessibilityLabel={A.firstMessagePlaceholder} testID="first-message" />
          <SectionTitle title={A.agent} inset={false} />
          <View style={st.chips}>
            {agents.length === 0 ? <T style={[TYPE.subhead, { color: c['muted-foreground'] }]}>{A.noAgents}</T> : agents.map((k) => (
              <Chip key={k} on={agent === k} mark={k} label={AGENT_CHOICE_LABEL[k]} onPress={() => setKind(k)} testID={`agent-${k}`} />
            ))}
          </View>
          <Chip on={showRun} label={PHONE_WEB.copy.howItRuns} onPress={() => setShowRun((v) => !v)} testID="how-it-runs" />
          {showRun && models.length > 0 ? (
            <>
              <T style={[TYPE.footnote, st.cap, { color: c['muted-foreground'] }]}>{V.model}</T>
              <View style={st.chips} accessibilityLabel={V.model}>
                <Chip on={model === ''} label={V.modelDefault} onPress={() => setModel('')} testID="model-default" />
                {shownModels.map((m) => (
                  <Chip key={m.id} on={model === m.id} label={m.label || m.id} onPress={() => setModel(m.id)} testID={`model-${m.id}`} />
                ))}
                {models.length > V.modelChipCap ? (
                  <Chip on={false} label={modelsOpen ? V.fewerModels : V.moreModels(models.length - V.modelChipCap)} onPress={() => setModelsOpen((v) => !v)} testID="models-more" />
                ) : null}
              </View>
            </>
          ) : null}
          {showRun ? (
            <>
          <SectionTitle title={A.mode} inset={false} />
          <View style={st.chips}>
            {NATIVE_START_MODES.map((m) => (
              <Chip key={m} on={startMode === m} label={permissionModeInfo(m).label} onPress={() => setMode(m)} testID={`mode-${m}`} />
            ))}
          </View>
            </>
          ) : null}
          <SectionTitle title={V.templates} inset={false} />
          <View style={st.starters}>
            {V.templatesList.map((t) => (
              <Chip key={t.id} on={text === t.text} label={t.label} onPress={() => setText(t.text)} testID={`template-${t.id}`} />
            ))}
          </View>
          {choices.length === 0 ? <T style={[TYPE.subhead, { color: c['muted-foreground'] }]}>{A.noProjects}</T>
            : choices.length > N.projectChipMax ? (
              <>
              <T style={[TYPE.footnote, st.cap, { color: c['muted-foreground'] }]}>{N.project}</T>
              <View style={st.starters} accessibilityLabel={N.project}>
                <Chip on label={(choices.find((p) => p.id === pid)?.quick ? GLOSSARY.noProject : choices.find((p) => p.id === pid)?.name) ?? N.project} onPress={() => setProjectsOpen((v) => !v)} testID="project-picker" />
                {projectsOpen ? choices.map((p) => (
                  <Chip key={p.id} on={pid === p.id} label={p.quick ? GLOSSARY.noProject : p.name} onPress={() => { setProjectId(p.id); setProjectsOpen(false); }} testID={`project-${p.id}`} />
                )) : null}
              </View>
              </>
            ) : (
              <>
              <T style={[TYPE.footnote, st.cap, { color: c['muted-foreground'] }]}>{N.project}</T>
              <View style={st.chips} accessibilityLabel={N.project}>
                {choices.map((p) => (
                  <Chip key={p.id} on={pid === p.id} label={p.quick ? GLOSSARY.noProject : p.name} onPress={() => setProjectId(p.id)} testID={`project-${p.id}`} />
                ))}
              </View>
              </>
            )}
          {error ? <RpcNote raw={error} testID="new-chat-error" /> : null}
        </ScrollView>
        <View style={[st.bottom, { position: 'absolute', left: 0, right: 0, bottom: 0, borderTopColor: c.separator, backgroundColor: c.background, paddingBottom: keyboardUp ? SPACE.sm : Math.max(insets.bottom, SPACE.sm) }]}>
          <Btn big kind="primary" label={busy ? A.starting : A.start} onPress={() => void start()} disabled={busy || !pid || !agent || !text.trim()} testID="start-chat" />
        </View>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const st = StyleSheet.create({
  page: { paddingHorizontal: SPACE.lg, paddingBottom: SPACE.lg, gap: SPACE.sm },
  cap: { marginTop: SPACE.md },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm },
  field: { minHeight: TYPE.body.lineHeight! * 3, borderWidth: HAIRLINE, borderRadius: RADIUS.card, padding: SPACE.lg, paddingTop: SPACE.md, textAlignVertical: 'top' },
  starters: { gap: SPACE.sm },
  bottom: { paddingHorizontal: SPACE.lg, paddingTop: SPACE.sm, borderTopWidth: HAIRLINE },
});
