import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { accountFor, bypassAskNeeded, bypassFlag, firstSend, firstSendKey, has, rememberBypass, rpcReason, type Connection, type FirstSendMade } from '@idx/phone-core';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_INBOX } from '@idx/protocol/config-phone-inbox';
import { AGENT_CHOICE_LABEL, DANGER_DIALOGS, GLOSSARY, PHONE_REMOTE, permissionModeInfo, phoneStartMode, type PermissionModeId, type PhoneKind } from '@idx/protocol/config';
import { back, swap, upsertSession, useApp } from '../store';
import { CHROME_SCALE, HIT, MEDIUM, SPACE, TYPE, useTheme } from '../theme';
import { RpcNote } from '../chat/RpcNote';
import { ConnectionLine, Screen, s, useKeyboardHeight } from '../ui';
import { newChatPrefs, rememberNewChat } from '../newChatPrefs';
import { useDraft } from '../drafts';
import { sendMessage } from '../sender';
import { PHONE_CONNECTION } from '@idx/protocol/config-phone-connection';
import { Icon, MenuSheet, NavBar, Press, SearchField, T, TextButton, type IconName, type MenuItem } from '../kit';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { Composer, type ComposerChip } from '../chat/Composer';
import { AttachSheet, AttachStrip } from '../chat/AttachParts';
import { agentReadsImages, ATTACH, pickers, useHeldPictures } from '../chat/attach';
import { BypassConfirmBody } from '../chat/BypassConfirm';
import { Sheet } from '../chat/Sheet';
import { VoiceMic, VoiceRow } from '../chat/VoiceNote';
import { loadSpeech, useMacVoice, useVoiceNote } from '../chat/voice';
import { phoneTooLong, voiceStatusWords } from '@idx/phone-core';
import { joinVoiceText } from '@idx/protocol/config-voice';
import { modeChoices } from '../chat/modes';
import { useShotFocus, useShotMenu } from '../shotFixture';
import { ProbeLayer, layerIn, useProbe } from '../probe';
import { nameHintOf } from '@idx/protocol/name-hint';
import type { Session } from '@idx/protocol/schemas';
import { compactModelName } from '@idx/protocol/model-search';
import { providerMarkFor } from '../ProviderMark';

/** IDX-1370: characters a model name keeps on the box's chip and on a picker row (the row's title has two lines). */
const MODEL_CHIP_MAX = 26;
const MODEL_ROW_MAX = 64;

const A = PHONE_REMOTE.app;
const N = PHONE_REMOTE.native.copy;
const V = PHONE_REMOTE.v2.newChat;
const NC = PHONE_NATIVE.newChat;
const P = PHONE_V2.copy.projects;
/** More projects than this and the picker gets a search field. */
const SEARCH_ABOVE = 12;

/**
 * New chat: project, agent, mode, first message. Nothing is made until Start. Ticket 1899: a sheet with Cancel and Start that opens on what
 * was used last (project, agent, model, and the mode for that project).
 */
export function NewChatScreen({ conn, projectId: initialProject, autoFocus }: { conn: Connection; projectId?: string | undefined; /** Opens with the keyboard up (the pictures of the keyboard state). */ autoFocus?: boolean }) {
  const viewport = useProbe('viewport', 'new-chat-hero', 'new chat');
  const heroLayer = layerIn(useContext(ProbeLayer), 'new-chat-hero');
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  // A sheet's foot is the screen's foot, so the box sits exactly the keyboard's height up.
  const keyboard = useKeyboardHeight();
  const online = useApp((x) => x.conn === 'online');
  const [last] = useState(newChatPrefs);
  const projects = useApp((x) => x.projects);
  const profiles = useApp((x) => x.profiles);
  const safety = useApp((x) => x.safety);
  // Every project, last used first. The one a chat with no project was made in is not listed (that choice is "No project"), unless opened from it.
  const choices = useMemo(() => projects.filter((p) => p.id === initialProject || (!p.archived && !p.quick)).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt), [projects, initialProject]);
  const [query, setQuery] = useState('');
  const agents = useMemo(() => PHONE_REMOTE.kinds.filter((k) => accountFor(profiles, k) !== undefined), [profiles]);
  const quickChat = useApp((x) => has(x.compat, 'quick.chat'));
  const [pickedProject, setProjectId] = useState<string | null | undefined>(initialProject);
  const projectId = pickedProject !== undefined ? pickedProject : choices.some((p) => p.id === last.projectId) ? last.projectId : null;
  const [kind, setKind] = useState<PhoneKind | null>(null);
  const [mode, setMode] = useState<string | null>(null);
  // What was typed is kept: Cancel, a swipe down or a restart loses nothing.
  const [text, setText] = useDraft(PHONE_CONNECTION.drafts.newChatKey);
  // What was picked here, per agent; and the Mac's list, null until it has answered for this account.
  const [picks, setPicks] = useState<Partial<Record<PhoneKind, string>>>({});
  const [list, setList] = useState<{ account: string; models: Array<{ id: string; label?: string }> } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Picker | null>(() => useShotMenu.getState().newPicker);
  // IDX-1528: pictures wait on the phone until Start makes the chat; then they go to the Mac and ride the first message.
  const held = useHeldPictures({ key: PHONE_CONNECTION.drafts.newChatKey });
  const [attachOpen, setAttachOpen] = useState(false);
  const pid = projectId;
  // The same voice note as the chat's message box: Apple's speech on this iPhone first, the Mac when the iPhone cannot; the words land in the box.
  const speech = useMemo(() => loadSpeech(), []);
  const macVoice = useMacVoice(() => conn.call('voice.status', {}));
  const voice = useVoiceNote({
    keep: PHONE_CONNECTION.drafts.newChatKey,
    speech, call: (m, p, opts) => conn.call(m, p, opts),
    macReady: async () => { const r = await conn.call('voice.status', {}); return r.ready ? { ready: true } : { ready: false, message: voiceStatusWords(r.reason) }; },
    onText: (said) => setText((cur) => joinVoiceText(cur, said)),
  });
  // The message box opens with the keyboard up (a new chat starts by typing). The box takes its focus from this store, so the screen sets it for as long as it is open.
  const focused = useShotFocus((x) => x.focus);
  useEffect(() => {
    const before = useShotFocus.getState().focus;
    useShotFocus.setState({ focus: autoFocus ?? true });
    return () => useShotFocus.setState({ focus: before });
  }, [autoFocus]);
  const agent = kind ?? agents.find((k) => k === last.kind) ?? agents[0] ?? null;
  // The modes of THIS agent in the desktop's words; one the agent lacks, or the Mac refuses from a phone, is dimmed with its reason (chat/modes.ts).
  const modes = modeChoices(agent, safety.bypassHeld);
  const startable = modes.filter((m) => m.available).map((m) => m.id);
  const chosen = mode ?? (last.mode && last.mode.projectId === pid ? last.mode.id : null);
  const picked = chosen !== null && startable.includes(chosen as PermissionModeId) ? (chosen as PermissionModeId) : null;
  // IDX-1343: Run without asking once it is confirmed for this project (on the Mac, or once on this phone), as on the Mac. A confirm re-reads it.
  const [, setConfirmedTick] = useState(0);
  const bypassOk = !bypassAskNeeded(safety, pid);
  const [confirmBypass, setConfirmBypass] = useState(false);
  const wanted = (picked ?? (pid ? phoneStartMode(safety, pid, startable) : PHONE_REMOTE.defaultMode)) as PermissionModeId;
  const startMode = (wanted === 'bypass' && !bypassOk ? PHONE_REMOTE.defaultMode : wanted) as PermissionModeId;
  const account = agent ? accountFor(profiles, agent) : undefined;
  // The model picked here, else the one this agent was last started with, until the Mac's list says it is gone.
  const pickedModel = agent ? picks[agent] : undefined;
  const models = list && list.account === account?.id ? list.models : null;
  const remembered = agent ? last.models[agent] : undefined;
  const model = pickedModel ?? (remembered && (models === null || models.some((m) => m.id === remembered)) ? remembered : '');
  useEffect(() => {
    if (!account || !online) return undefined;
    let live = true;
    void conn.call('account.models', { id: account.id }).then((r) => { if (live) setList({ account: account.id, models: r.models.map((m) => ({ id: m.value, label: m.displayName })) }); }, () => undefined);
    return () => { live = false; };
  }, [conn, account?.id, online]); // eslint-disable-line react-hooks/exhaustive-deps

  // A first send that failed keeps the chat it made; the next tap sends into it (never a second chat or folder).
  const made = useRef<FirstSendMade<Session> | null>(null);
  const start = async () => {
    if (!agent || !text.trim() || held.busy || held.failed) return;
    // IDX-1529: too long for the phone = said here, before a chat is made on the Mac (it used to leave an empty chat behind).
    const tooLong = phoneTooLong(text.trim());
    if (tooLong) { setError(tooLong); return; }
    setBusy(true);
    setError(null);
    try {
      const account = accountFor(profiles, agent);
      const opts = { kind: agent, permissionMode: startMode, ...bypassFlag(startMode), ...(account ? { profileId: account.id } : {}), ...(model ? { model } : {}) };
      const create = async (): Promise<Session> => {
        if (pid) return conn.call('session.create', { projectId: pid, ...opts });
        if (quickChat) return (await conn.call('session.quickStart', { ...opts, firstPrompt: nameHintOf(text) })).session;
        // A Mac from before 0.1.85 has no `session.quickStart`: a chat with no project is a fresh scratch folder on that Mac, then the chat in it.
        const scratch = await conn.call('project.createSandbox', {});
        return conn.call('session.create', { projectId: scratch.id, ...opts });
      };
      // Ticket 1899: the first message goes to the app's sender, so the chat opens at once with the bubble. The sender keeps a copy of
      // each picture and puts it on the Mac itself.
      const session = await firstSend({
        made: made.current, key: firstSendKey([pid, agent, account?.id, model, startMode]), create,
        onMade: (m) => { made.current = m; upsertSession(m.session); },
        send: async (s) => {
          const r = sendMessage(s.id, { text: text.trim(), pictures: held.items.filter((i) => i.status === 'ready').map((i) => ({ uri: i.uri })) });
          // Not taken: the words stay here with the reason, and the next Start goes into the same chat.
          if (!r.ok) throw new Error(r.message);
        },
      });
      made.current = null;
      rememberNewChat({ projectId: pid, kind: agent, models: pickedModel === undefined && !model ? last.models : { ...last.models, [agent]: model }, mode: picked ? { projectId: pid, id: picked } : last.mode });
      // The chat takes New chat's place in the stack, so Back from it returns to the Inbox.
      swap({ name: 'chat', id: session.id });
      setText('');
      held.clear();
      setBusy(false);
      setMode(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const projectLabel = pid ? (choices.find((p) => p.id === pid)?.quick ? GLOSSARY.noProject : choices.find((p) => p.id === pid)?.name ?? N.project) : GLOSSARY.noProject;
  // IDX-1370: the chip names a long local model by its short form with its tag kept (`orchid-c…GGUF:Q5_K_M`), never cut at the end.
  const modelLabel = model ? compactModelName(models?.find((m) => m.id === model)?.label || model, MODEL_CHIP_MAX) : V.modelDefault;
  const modeLabel = permissionModeInfo(startMode).label;
  const canStart = online && !busy && !!agent && !!text.trim() && !held.busy && !held.failed;
  // Said before anything is typed: why Start cannot work yet.
  const why = online ? null : PHONE_INBOX.newChat.offline;
  const pick = (what: Picker) => { setQuery(''); setOpen(what); };
  const projectOptions: ReadonlyArray<{ id: string | null; label: string }> = [
    { id: null, label: GLOSSARY.noProject },
    ...choices.map((p) => ({ id: p.id as string | null, label: p.quick ? GLOSSARY.noProject : p.name })),
  ];
  const searching = open === 'project' && choices.length > SEARCH_ABOVE;
  const needle = searching ? query.trim().toLowerCase() : '';
  // The current one stays listed whatever is typed.
  const shownProjects = needle ? projectOptions.filter((p) => p.id === pid || p.label.toLowerCase().includes(needle)) : projectOptions;

  // Inside the box: the model (with the agent's own mark) and the mode, as quiet chips.
  const boxChips: ComposerChip[] = [
    ...((models?.length ?? 0) > 0 || model ? [{ label: modelLabel, a11y: `${V.model}: ${providerMarkFor(agent, model)?.label ?? modelLabel}`, testID: 'model-picker', ...(agent ? { mark: providerMarkFor(agent, model)?.id ?? agent } : {}), bg: 'transparent', onPress: () => pick('model') }] : []),
    { label: modeLabel, a11y: `${A.mode}: ${modeLabel}`, testID: 'mode-picker', bg: 'transparent', onPress: () => pick('mode') },
  ];
  // The choices of whichever picker is open, as menu rows (a check on the current one).
  const menuItems: MenuItem[] = open === 'project' ? shownProjects.map((p) => ({ id: p.id ?? 'none', title: p.label, selected: pid === p.id, testID: p.id ? `project-${p.id}` : 'project-none', onPress: () => setProjectId(p.id) }))
    : open === 'agent' ? agents.map((k) => ({ id: k, title: AGENT_CHOICE_LABEL[k], selected: agent === k, testID: `agent-${k}`, onPress: () => setKind(k) }))
    // IDX-1370: a row's title is the name without its org path (two lines); the whole id is the detail line when it differs, so two long names never look alike.
    : open === 'model' ? [{ id: '', label: V.modelDefault }, ...(models ?? (model ? [{ id: model }] : []))].map((m) => { const name = m.label || m.id; const title = m.id ? compactModelName(name, MODEL_ROW_MAX) : name; const pm = m.id ? providerMarkFor(agent, m.id) : null; return { id: m.id || 'default', title, ...(pm ? { mark: pm.id, markLabel: pm.label } : {}), ...(/[:/]/.test(m.id) && title !== m.id ? { detail: m.id } : {}), selected: model === m.id, testID: m.id ? `model-${m.id}` : 'model-default', onPress: () => { if (agent) setPicks((cur) => ({ ...cur, [agent]: m.id })); } }; })
    : open === 'mode' ? modes.map((m) => ({ id: m.id, title: m.label, detail: m.reason ?? m.description, selected: startMode === m.id, disabled: !m.available, testID: `mode-${m.id}`, onPress: () => { if (m.id === 'bypass' && bypassAskNeeded(safety, pid)) setConfirmBypass(true); else setMode(m.id); } }))
    : [];
  return (
    <Screen testID="screen-new-chat" edges={['top', 'left', 'right']}>
      <NavBar title={GLOSSARY.newChat} backLabel={A.back}
        left={<TextButton label={PHONE_INBOX.newChat.cancel} onPress={back} testID="new-chat-cancel" />}
        right={<TextButton align="flex-end" label={busy ? A.starting : A.start} disabled={!canStart} onPress={() => void start()} testID="new-chat-start" />} />
      <ConnectionLine />
      <View style={s.fill}>
        {/* IDX-1113 look pass (phone drawing): the heading centred on the page, the chips (project, agent) above the rounded box, the model and mode inside it. */}
        {/* IDX-1354: centred while it fits, scrolls when it does not (the keyboard on the iPhone SE): it used to spill under Back and over the project row. */}
        <ScrollView ref={viewport} style={s.fill} contentContainerStyle={st.hero} keyboardShouldPersistTaps="handled" testID="new-chat-hero">
          <ProbeLayer.Provider value={heroLayer}>
          <T style={[TYPE.title, st.heading, { color: c['foreground-strong'] }]} accessibilityRole="header">{V.heading}</T>
          {/* The starters stay, as quiet chips under the heading: a tap fills the box and starts nothing. */}
          {why ? <T style={[TYPE.secondary, st.note, st.center, { color: c['ink-2'] }]} testID="start-why">{why}</T> : null}
          <View style={st.starters}>{V.templatesList.map((t) => <Chip key={t.id} label={t.label} a11y={t.label} testID={`template-${t.id}`} onPress={() => setText(t.text)} />)}</View>
          {agents.length === 0 ? <T style={[TYPE.secondary, st.note, { color: c['ink-2'] }]}>{A.noAgents}</T> : null}
          {error ? <View style={st.note}><RpcNote raw={error} testID="new-chat-error" /></View> : null}
          </ProbeLayer.Provider>
        </ScrollView>
        <View style={st.chipsRow}>
          <Chip icon="folder" label={projectLabel} a11y={`${N.project}: ${projectLabel}`} testID="project-picker" onPress={() => pick('project')} strong />
          {agents.length > 1 ? <Chip label={agent ? AGENT_CHOICE_LABEL[agent] : ''} a11y={`${A.agent}: ${agent ? AGENT_CHOICE_LABEL[agent] : ''}`} testID="agent-picker" onPress={() => pick('agent')} /> : null}
        </View>
        <View style={{ paddingBottom: keyboard > 0 ? keyboard + SPACE.sm : Math.max(insets.bottom, SPACE.sm), backgroundColor: c.background }}>
          <Composer key={focused ? 'focused' : 'idle'} value={text} onChangeText={setText} placeholder={A.firstMessagePlaceholder} onSend={() => void start()} sendEnabled={canStart} sendLabel={busy ? A.starting : A.start}
            working={false} onStop={noop} optionsLabel={ATTACH.copy.add} onOptions={() => setAttachOpen(true)} attachments={<AttachStrip items={held.items} notice={held.notice} onRemove={held.remove} />} chips={boxChips} autoFocus={focused} micSlot={macVoice === false ? undefined : <VoiceMic v={voice} />} voice={voice.st.phase === 'recording' || voice.st.phase === 'working' ? <VoiceRow v={voice} /> : undefined} />
        </View>
      </View>
      <Sheet visible={confirmBypass} hug onClose={() => setConfirmBypass(false)} testID="new-bypass-sheet">
        <T style={[TYPE.title3, { color: c['foreground-strong'] }]}>{DANGER_DIALOGS.bypass.title(DANGER_DIALOGS.bypass.scope.thisProject)}</T>
        <BypassConfirmBody onCancel={() => setConfirmBypass(false)} onConfirmed={() => { setConfirmBypass(false); rememberBypass(pid); setConfirmedTick((t) => t + 1); setMode('bypass'); }} />
      </Sheet>
      <AttachSheet visible={attachOpen} onClose={() => setAttachOpen(false)} reads={agentReadsImages(agent)} atMax={held.items.length >= ATTACH.max}
        onLibrary={() => { void pickers.current.library(ATTACH.max - held.items.length).then((got) => { if (got.length > 0) void held.add(got); }, (e: unknown) => held.setNotice(rpcReason(e instanceof Error ? e.message : String(e)).text)); }}
        onCamera={() => { void pickers.current.camera().then((got) => { if (got) void held.add([got]); }, (e: unknown) => held.setNotice(rpcReason(e instanceof Error ? e.message : String(e)).text)); }} />
      <MenuSheet visible={open !== null} onClose={() => setOpen(null)} testID="new-chat-sheet" title={NC.choose(open === 'project' ? N.project : open === 'agent' ? A.agent : open === 'model' ? V.model : A.mode)} items={menuItems}
        {...(needle && shownProjects.every((p) => p.id === pid) ? { footer: <T style={[TYPE.secondary, st.note, { color: c['ink-2'] }]}>{P.noMatch}</T> } : {})}>
        {searching ? <SearchField value={query} onChange={setQuery} placeholder={P.filterPlaceholder} testID="new-chat-project-search" /> : null}
      </MenuSheet>
    </Screen>
  );
}

type Picker = 'project' | 'agent' | 'model' | 'mode';
const noop = (): void => undefined;

/** A quiet glass chip above the box (the project, the agent, where it runs). Without `onPress` it only informs. */
function Chip({ icon, label, a11y, testID, onPress, strong }: { icon?: IconName; label: string; a11y: string; testID: string; onPress?: () => void; strong?: boolean }) {
  const { c } = useTheme();
  const inner = (
    <>
      {icon ? <Icon name={icon} color={c['ink-2']} size={SPACE.md + SPACE.xs} /> : null}
      <T style={[TYPE.secondary, strong ? MEDIUM : null, { color: strong ? c['foreground-strong'] : c['ink-2'] }]} numberOfLines={1} cutOk maxFontSizeMultiplier={CHROME_SCALE}>{label}</T>
    </>
  );
  if (!onPress) return <View style={[st.chip, { backgroundColor: c.fill }]} accessible accessibilityLabel={a11y} testID={testID}>{inner}</View>;
  return <Press onPress={onPress} testID={testID} label={a11y} hitSlop={SPACE.xs} style={[st.chip, { backgroundColor: c.fill }]}>{inner}</Press>;
}

const st = StyleSheet.create({
  hero: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: SPACE.xl, paddingVertical: SPACE.md },
  heading: { textAlign: 'center' },
  starters: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: SPACE.sm, marginTop: SPACE.lg },
  chipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm, paddingHorizontal: SPACE.lg, paddingTop: SPACE.sm, paddingBottom: SPACE.sm },
  chip: { minHeight: HIT, borderRadius: 999, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, paddingHorizontal: SPACE.md, maxWidth: '100%' },
  note: { marginHorizontal: SPACE.lg, marginTop: SPACE.md },
  center: { textAlign: 'center' },
});
