import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { accountFor, type Connection } from '@idx/phone-core';
import { AGENT_CHOICE_LABEL, GLOSSARY, PHONE_REMOTE, permissionModeInfo, phoneStartMode, type PhoneKind } from '@idx/protocol/config';
import { go, upsertSession, useApp } from '../store';
import { HAIRLINE, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { Bar, Btn, Screen, SectionTitle, s } from '../ui';

const A = PHONE_REMOTE.app;
const N = PHONE_REMOTE.native.copy;
/** IDX-674 P1: the native app starts chats only in the modes that ask before acting. Bypass from the native app waits for Face ID (P2). */
export const NATIVE_START_MODES = PHONE_REMOTE.modes.filter((m) => m !== 'bypass');

/** New chat: project, agent, mode, first message. Nothing is made until Start. */
export function NewChatScreen({ conn }: { conn: Connection }) {
  const { c } = useTheme();
  const projects = useApp((x) => x.projects);
  const profiles = useApp((x) => x.profiles);
  const safety = useApp((x) => x.safety);
  const choices = useMemo(() => projects.filter((p) => !p.archived).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt).slice(0, 12), [projects]);
  const agents = useMemo(() => PHONE_REMOTE.kinds.filter((k) => accountFor(profiles, k) !== undefined), [profiles]);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [kind, setKind] = useState<PhoneKind | null>(null);
  const [mode, setMode] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pid = projectId ?? choices[0]?.id ?? null;
  const agent = kind ?? agents[0] ?? null;
  const startMode = mode ?? (pid ? phoneStartMode(safety, pid, NATIVE_START_MODES) : PHONE_REMOTE.defaultMode);

  const start = async () => {
    if (!pid || !agent || !text.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const account = accountFor(profiles, agent);
      const session = await conn.call('session.create', { projectId: pid, kind: agent, permissionMode: startMode as (typeof NATIVE_START_MODES)[number], ...(account ? { profileId: account.id } : {}) });
      upsertSession(session);
      await conn.call('session.send', { id: session.id, input: { text: text.trim() } });
      go({ name: 'chat', id: session.id });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const chip = (on: boolean) => [st.chip, { borderColor: on ? c.ring : c.border, backgroundColor: on ? c.secondary : c.card }];
  return (
    <Screen testID="screen-new-chat">
      <Bar title={GLOSSARY.newChat} onBack={() => go({ name: 'inbox' })} />
      <ScrollView contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
        <SectionTitle title={N.project} inset={false} />
        <View style={st.chips}>
          {choices.length === 0 ? <Text style={[TYPE.body, { color: c['muted-foreground'] }]}>{A.noProjects}</Text> : choices.map((p) => (
            <View key={p.id} style={chip(pid === p.id)}>
              <Btn kind="quiet" label={p.quick ? GLOSSARY.noProject : p.name} onPress={() => setProjectId(p.id)} testID={`project-${p.id}`} />
            </View>
          ))}
        </View>
        <SectionTitle title={A.agent} inset={false} />
        <View style={st.chips}>
          {agents.length === 0 ? <Text style={[TYPE.body, { color: c['muted-foreground'] }]}>{A.noAgents}</Text> : agents.map((k) => (
            <View key={k} style={chip(agent === k)}><Btn kind="quiet" label={AGENT_CHOICE_LABEL[k]} onPress={() => setKind(k)} testID={`agent-${k}`} /></View>
          ))}
        </View>
        <SectionTitle title={A.mode} inset={false} />
        <View style={st.chips}>
          {NATIVE_START_MODES.map((m) => (
            <View key={m} style={chip(startMode === m)}><Btn kind="quiet" label={permissionModeInfo(m).label} onPress={() => setMode(m)} testID={`mode-${m}`} /></View>
          ))}
        </View>
        <TextInput style={[st.field, TYPE.body, { color: c.foreground, backgroundColor: c.card, borderColor: c['field-border'] }]} multiline value={text} onChangeText={setText}
          placeholder={A.firstMessagePlaceholder} placeholderTextColor={c['subtle-foreground']} accessibilityLabel={A.firstMessagePlaceholder} testID="first-message" />
        {error ? <Text style={[TYPE.small, { color: c.error }]} accessibilityRole="alert" testID="new-chat-error">{error}</Text> : null}
        <Btn kind="primary" label={busy ? A.starting : A.start} onPress={() => void start()} disabled={busy || !pid || !agent || !text.trim()} testID="start-chat" />
      </ScrollView>
    </Screen>
  );
}

const st = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm },
  chip: { borderWidth: HAIRLINE, borderRadius: RADIUS.control },
  field: { minHeight: TYPE.body.lineHeight * 4, borderWidth: HAIRLINE, borderRadius: RADIUS.control, padding: SPACE.md, textAlignVertical: 'top' },
});
