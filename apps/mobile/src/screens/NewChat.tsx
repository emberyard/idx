import { useEffect, useMemo, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { accountFor, has, type Connection } from '@idx/phone-core';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { AGENT_CHOICE_LABEL, GLOSSARY, PHONE_REMOTE, permissionModeInfo, phoneStartMode, type PhoneKind } from '@idx/protocol/config';
import { back, go, upsertSession, useApp } from '../store';
import { BIG, HAIRLINE, MAX_SCALE, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { RpcNote } from '../chat/RpcNote';
import { Bar, Screen, s, useKeyboardUp } from '../ui';
import { Button, Chip, T, Textarea } from '../kit';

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
  const [projectsOpen, setProjectsOpen] = useState(false);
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

  return (
    <Screen testID="screen-new-chat" edges={['top', 'left', 'right']}>
      <Bar title={GLOSSARY.newChat} onBack={back} />
      <KeyboardAvoidingView style={s.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView style={{ flex: 1, marginBottom: SPACE.sm + BIG + HAIRLINE + (keyboardUp ? SPACE.sm : Math.max(insets.bottom, SPACE.sm)) }} contentContainerStyle={st.page} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
          <Textarea style={st.field} value={text} onChangeText={setText}
            placeholder={A.firstMessagePlaceholder} accessibilityLabel={A.firstMessagePlaceholder} testID="first-message" />
          {allowNone ? <Chip on={pid === null} label={GLOSSARY.noProject} onPress={() => setProjectId(null)} testID="project-none" /> : choices.filter((p) => !p.quick).length === 0 ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} testID="new-chat-update-mac">{PHONE_WEB.copy.newChatEmpty.updateMac}</T> : null}
          {choices.length === 0 ? null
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
          {agents.length === 0 ? <T style={[TYPE.subhead, { color: c['muted-foreground'] }]}>{A.noAgents}</T> : agents.length === 1 ? null : (
            <>
              <T style={[TYPE.footnote, st.cap, { color: c['muted-foreground'] }]}>{A.agent}</T>
              <View style={st.chips} accessibilityLabel={A.agent}>
                {agents.map((k) => (
                  <Chip key={k} on={agent === k} label={AGENT_CHOICE_LABEL[k]} onPress={() => setKind(k)} testID={`agent-${k}`} />
                ))}
              </View>
            </>
          )}
          {models.length > 0 ? (
            <>
              <T style={[TYPE.footnote, st.cap, { color: c['muted-foreground'] }]}>{V.model}</T>
              <View style={st.chips} accessibilityLabel={V.model}>
                <Chip on={model === ''} label={V.modelDefault} onPress={() => setModel('')} testID="model-default" />
                {models.map((m) => (
                  <Chip key={m.id} on={model === m.id} label={m.label || m.id} onPress={() => setModel(m.id)} testID={`model-${m.id}`} />
                ))}
              </View>
            </>
          ) : null}
          <T style={[TYPE.footnote, st.cap, { color: c['muted-foreground'] }]}>{A.mode}</T>
          <View style={st.chips} accessibilityLabel={A.mode}>
            {NATIVE_START_MODES.map((m) => (
              <Chip key={m} mode={m} on={startMode === m} label={permissionModeInfo(m).label} onPress={() => setMode(m)} testID={`mode-${m}`} />
            ))}
          </View>
          <T style={[TYPE.footnote, st.cap, { color: c['muted-foreground'] }]}>{V.templates}</T>
          <View style={st.starters} accessibilityLabel={V.templates}>
            {V.templatesList.map((t) => (
              <Chip key={t.id} on={text === t.text} label={t.label} onPress={() => setText(t.text)} testID={`template-${t.id}`} />
            ))}
          </View>
          {error ? <RpcNote raw={error} testID="new-chat-error" /> : null}
        </ScrollView>
        <View style={[st.bottom, { position: 'absolute', left: 0, right: 0, bottom: 0, borderTopColor: c.separator, backgroundColor: c.background, paddingBottom: keyboardUp ? SPACE.sm : Math.max(insets.bottom, SPACE.sm) }]}>
          <Button size="big" variant="primary" label={busy ? A.starting : A.start} onPress={() => void start()} disabled={busy || !agent || !text.trim()} testID="start-chat" />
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
