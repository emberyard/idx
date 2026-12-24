import { Fragment, useEffect, useMemo, useState } from 'react';
import { Image, Keyboard, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { create } from 'zustand';
import { accountFor, accountsFor, bypassAskNeeded, bypassFlag, firstSend, firstSendKey, has, phoneTooLong, rememberBypass, rpcReason, voiceStatusWords, type Connection, type FirstSendMade } from '@idx/phone-core';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_INBOX } from '@idx/protocol/config-phone-inbox';
import { PHONE_CONNECTION } from '@idx/protocol/config-phone-connection';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import { AGENT_CHOICE_LABEL, DANGER_DIALOGS, GLOSSARY, PHONE_REMOTE, permissionModeInfo, phoneStartMode, type PermissionModeId, type PhoneKind } from '@idx/protocol/config';
import { joinVoiceText } from '@idx/protocol/config-voice';
import { compactModelName } from '@idx/protocol/model-search';
import { nameHintOf } from '@idx/protocol/name-hint';
import type { Session } from '@idx/protocol/schemas';
import { AttachSheet, AttachStrip } from '../chat/AttachParts';
import { agentReadsImages, ATTACH, pickers, useHeldPictures } from '../chat/attach';
import { BypassConfirmBody } from '../chat/BypassConfirm';
import { Composer } from '../chat/Composer';
import { modeChoices } from '../chat/modes';
import { RpcNote } from '../chat/RpcNote';
import { Sheet } from '../chat/Sheet';
import { VoiceMic, VoiceNotice, VoiceRow } from '../chat/VoiceNote';
import { loadSpeech, useMacVoice, useVoiceNote } from '../chat/voice';
import { setDraft, useDraft } from '../drafts';
import { sendHaptic } from '../haptic';
import { Bubble, Chevron, Icon, MenuSheet, NavBar, Press, SearchField, T, TextButton, WorkLine, type MenuItem } from '../kit';
import { takeRecord } from '../newChatOpen';
import { newChatPrefs, rememberNewChat, type NewChatPrefs } from '../newChatPrefs';
import { useProbe } from '../probe';
import { providerMarkFor } from '../ProviderMark';
import { sendMessage } from '../sender';
import { useShotMenu } from '../shotFixture';
import { Prose } from './ChatParts';
import { back, swap, upsertSession, useApp } from '../store';
import { CHROME_SCALE, HIT, MEDIUM, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { Screen, s, useKeyboardHeight } from '../ui';

/** IDX-1370: characters a model name keeps on the line above the box and on a picker row (the row's title has two lines). */
const MODEL_LINE_MAX = 26;
const MODEL_ROW_MAX = 64;

const A = PHONE_REMOTE.app;
const N = PHONE_REMOTE.native.copy;
const V = PHONE_REMOTE.v2.newChat;
const NC = PHONE_NATIVE.newChat;
const P = PHONE_V2.copy.projects;
const W = PHONE_WORK.copy.start;
const DRAFT = PHONE_CONNECTION.drafts.newChatKey;
/** More projects than this and the picker gets a search field. */
const SEARCH_ABOVE = 12;
/** The projects one tap away. */
const RECENT = 3;
/** From this text size up the line above the box takes a second line instead of cutting its words. */
const WRAP_SCALE = 1.3;

/** The page has left the screen by then. */
const LEAVE_MS = 700;

/** What a new chat starts with. */
interface Order {
  projectId: string | null; quick: boolean; agent: PhoneKind; accountId: string | undefined; model: string; mode: PermissionModeId;
  /** Kept for the next New chat once this one has started. */ prefs: NewChatPrefs;
}
interface Going { text: string; pictures: readonly string[] }
/**
 * ticket 1904: the chat being started. It lives here, not in the page: closing the page does not stop it, and opening the page again shows it instead of the same
 * words ready to be sent a second time. The words stay in the draft until the app's sender has them, so no failure and no restart loses them.
 */
const useStarting = create<{ going: Going | null; error: string | null }>(() => ({ going: null, error: null }));
/** A first send that failed keeps the chat it made; the next one goes into it (never a second chat or folder). */
let made: FirstSendMade<Session> | null = null;
/** New chat pages on the screen now. */
let pages = 0;
useApp.subscribe((x, prev) => {
  if (x.conn !== 'unpaired' || prev.conn === 'unpaired') return;
  made = null;
  useStarting.setState({ going: null, error: null });
});

/** Pictures only: the page as it stands while a chat is being made. */
export const previewStarting = (text: string | null): void => useStarting.setState({ going: text === null ? null : { text, pictures: [] }, error: null });

async function startChat(conn: Connection, o: Order, words: Going, taken: () => void): Promise<void> {
  if (useStarting.getState().going) return;
  // IDX-1529: too long for the phone = said here, before a chat is made on the Mac (it used to leave an empty chat behind).
  const tooLong = phoneTooLong(words.text);
  if (tooLong) { useStarting.setState({ error: tooLong }); return; }
  useStarting.setState({ going: words, error: null });
  const opts = { kind: o.agent, permissionMode: o.mode, ...bypassFlag(o.mode), ...(o.accountId ? { profileId: o.accountId } : {}), ...(o.model ? { model: o.model } : {}) };
  const make = async (): Promise<Session> => {
    if (o.projectId) return conn.call('session.create', { projectId: o.projectId, ...opts });
    if (o.quick) return (await conn.call('session.quickStart', { ...opts, firstPrompt: nameHintOf(words.text) })).session;
    // A Mac from before 0.1.85 has no `session.quickStart`: a chat with no project is a fresh scratch folder on that Mac, then the chat in it.
    const scratch = await conn.call('project.createSandbox', {});
    return conn.call('session.create', { projectId: scratch.id, ...opts });
  };
  try {
    const session = await firstSend({
      made, key: firstSendKey([o.projectId, o.agent, o.accountId, o.model, o.mode]), create: make,
      onMade: (m) => { made = m; upsertSession(m.session); },
      send: async (x) => {
        // Ticket 1899: the app's sender takes it, with a copy of each picture, and puts it on the Mac itself.
        const r = sendMessage(x.id, { text: words.text, pictures: words.pictures.map((uri) => ({ uri })) });
        if (!r.ok) throw new Error(r.message);
      },
    });
    // The sender has the words, on disk: only now they leave the box.
    made = null;
    setDraft(DRAFT, '');
    taken();
    rememberNewChat(o.prefs);
    // The chat takes New chat's place in the stack, so Back from it returns to the list.
    const shown = pages > 0;
    if (shown) swap({ name: 'chat', id: session.id });
    // The bubble stays on the page while it leaves the screen.
    setTimeout(() => useStarting.setState({ going: null }), shown ? LEAVE_MS : 0);
  } catch (e) {
    useStarting.setState({ going: null, error: e instanceof Error ? e.message : String(e) });
    if (pages === 0) useApp.setState({ inboxNote: W.failed });
  }
}

/**
 * New chat: the box with the keyboard up, one line above it that says where it goes (project, agent, model, mode: each word opens its choice), and the projects used
 * last. Nothing is made until Send. On Send the message stands as a bubble in the same frame, and the chat takes the page's place when the Mac has made it.
 * It opens on what was used last. `record` (the mic on the list) opens it already recording.
 */
export function NewChatScreen({ conn, projectId: initialProject, autoFocus = true }: { conn: Connection; projectId?: string | undefined; /** Opens with the keyboard up. */ autoFocus?: boolean }) {
  const viewport = useProbe('viewport', 'new-chat-page', 'new chat');
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  // A sheet's foot is the screen's foot, so the box sits exactly the keyboard's height up.
  const keyboard = useKeyboardHeight();
  const large = useWindowDimensions().fontScale > WRAP_SCALE;
  const online = useApp((x) => x.conn === 'online');
  const [last] = useState(newChatPrefs);
  const [record] = useState(takeRecord);
  const projects = useApp((x) => x.projects);
  const profiles = useApp((x) => x.profiles);
  const safety = useApp((x) => x.safety);
  const quick = useApp((x) => has(x.compat, 'quick.chat'));
  const mac = useApp((x) => x.hosts?.[0]?.label?.replace(/:\d+$/, '')) || W.mac;
  const going = useStarting((x) => x.going);
  const error = useStarting((x) => x.error);
  useEffect(() => { pages += 1; return () => { pages -= 1; }; }, []);

  // Every project, last used first. The one a chat with no project was made in is not listed (that choice is "No project"), unless opened from it.
  const choices = useMemo(() => projects.filter((p) => p.id === initialProject || (!p.archived && !p.quick)).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt), [projects, initialProject]);
  const [query, setQuery] = useState('');
  const agents = useMemo(() => PHONE_REMOTE.kinds.filter((k) => accountFor(profiles, k) !== undefined), [profiles]);
  const [pickedProject, setProjectId] = useState<string | null | undefined>(initialProject);
  const pid = pickedProject !== undefined ? pickedProject : choices.some((p) => p.id === last.projectId) ? last.projectId : null;
  const [kind, setKind] = useState<PhoneKind | null>(null);
  const [mode, setMode] = useState<string | null>(null);
  // What was picked here, per agent; and the Mac's list, null until it has answered for this account.
  const [picks, setPicks] = useState<Partial<Record<PhoneKind, string>>>({});
  const [list, setList] = useState<{ account: string; models: Array<{ id: string; label?: string }> } | null>(null);
  const [open, setOpen] = useState<Picker | null>(() => useShotMenu.getState().newPicker);
  const agent = kind ?? agents.find((k) => k === last.kind) ?? agents[0] ?? null;
  // The modes of THIS agent in the desktop's words; one the agent lacks, or the Mac refuses from a phone, is dimmed with its reason (chat/modes.ts).
  const modes = useMemo(() => modeChoices(agent, safety.bypassHeld), [agent, safety.bypassHeld]);
  const startable = modes.filter((m) => m.available).map((m) => m.id);
  const chosen = mode ?? (last.mode && last.mode.projectId === pid ? last.mode.id : null);
  const picked = chosen !== null && startable.includes(chosen as PermissionModeId) ? (chosen as PermissionModeId) : null;
  // IDX-1343: Run without asking once it is confirmed for this project (on the Mac, or once on this phone), as on the Mac. A confirm re-reads it.
  const [, setConfirmedTick] = useState(0);
  const [confirmBypass, setConfirmBypass] = useState(false);
  const wanted = (picked ?? (pid ? phoneStartMode(safety, pid, startable) : PHONE_REMOTE.defaultMode)) as PermissionModeId;
  const startMode = (wanted === 'bypass' && bypassAskNeeded(safety, pid) ? PHONE_REMOTE.defaultMode : wanted) as PermissionModeId;
  // More than one account of this agent: the one the newest chat of this project runs on, or what he picks on the line. Never unsaid.
  const accounts = useMemo(() => (agent ? accountsFor(profiles, agent) : []), [profiles, agent]);
  const lastAccount = useApp((x) => Object.values(x.sessions).filter((y) => y.kind === agent && (pid === null || y.projectId === pid)).sort((a, b) => b.lastEventAt - a.lastEventAt)
    .find((y) => accounts.some((p) => p.id === y.profileId))?.profileId);
  const [pickedAccount, setAccount] = useState<string | null>(null);
  const account = accounts.find((p) => p.id === pickedAccount) ?? accounts.find((p) => p.id === lastAccount) ?? accounts[0];
  // The model picked here, else the one this agent was last started with, until the Mac's list says it is gone.
  const pickedModel = agent ? picks[agent] : undefined;
  const models = list && list.account === account?.id ? list.models : null;
  const remembered = agent ? last.models[agent] : undefined;
  const model = pickedModel ?? (remembered && (models === null || models.some((m) => m.id === remembered)) ? remembered : '');
  // The agent's own "default" row is the "Default model" this list starts with: said once.
  useEffect(() => {
    if (!account || !online) return undefined;
    let live = true;
    void conn.call('account.models', { id: account.id }).then((r) => { if (live) setList({ account: account.id, models: r.models.filter((m) => m.value !== 'default').map((m) => ({ id: m.value, label: m.displayName })) }); }, () => undefined);
    return () => { live = false; };
  }, [conn, account?.id, online]); // eslint-disable-line react-hooks/exhaustive-deps

  const order: Order | null = agent && online ? {
    projectId: pid, quick, agent, accountId: account?.id, model, mode: startMode,
    prefs: { projectId: pid, kind: agent, models: pickedModel === undefined && !model ? last.models : { ...last.models, [agent]: model }, mode: picked ? { projectId: pid, id: picked } : last.mode },
  } : null;
  const start = (words: Going, taken: () => void) => {
    if (!order) return;
    Keyboard.dismiss();
    sendHaptic();
    void startChat(conn, order, words, taken);
  };

  const here = choices.find((p) => p.id === pid);
  const projectLabel = pid ? (here?.quick ? GLOSSARY.noProject : here?.name ?? N.project) : GLOSSARY.noProject;
  // IDX-1370: a long local model by its short form with its tag kept (`orchid-c…GGUF:Q5_K_M`), never cut at the end.
  const modelLabel = model ? compactModelName(models?.find((m) => m.id === model)?.label || model, MODEL_LINE_MAX) : V.modelDefault;
  const modeLabel = permissionModeInfo(startMode).label;
  const pick = (what: Picker) => { setQuery(''); setOpen(what); };
  const line: Array<{ id: Picker; label: string; a11y: string; strong?: boolean; gives?: boolean; fixed?: boolean }> = [
    { id: 'project', label: projectLabel, a11y: `${N.project}: ${projectLabel}`, strong: true, gives: true },
    ...(agent ? [{ id: 'agent' as const, label: AGENT_CHOICE_LABEL[agent], a11y: `${A.agent}: ${AGENT_CHOICE_LABEL[agent]}`, fixed: agents.length < 2 }] : []),
    ...(account && accounts.length > 1 ? [{ id: 'account' as const, label: account.label, a11y: `${NC.account}: ${account.label}`, gives: true }] : []),
    ...((models?.length ?? 0) > 0 || model ? [{ id: 'model' as const, label: modelLabel, a11y: `${V.model}: ${providerMarkFor(agent, model)?.label ?? modelLabel}`, gives: true }] : []),
    { id: 'mode', label: modeLabel, a11y: `${A.mode}: ${modeLabel}` },
  ];
  // The projects used last; the one in use is always among them.
  const recent = useMemo(() => {
    const top = choices.filter((p) => !p.quick).slice(0, RECENT);
    const mine = choices.find((p) => p.id === pid && !p.quick);
    return mine && !top.includes(mine) ? [mine, ...top.slice(0, RECENT - 1)] : top;
  }, [choices, pid]);

  // The rows of a picker are made only while it is open.
  const searching = open === 'project' && choices.length > SEARCH_ABOVE;
  const needle = searching ? query.trim().toLowerCase() : '';
  const items = ((): MenuItem[] => {
    if (open === 'project') {
      const all = [{ id: null as string | null, label: GLOSSARY.noProject as string }, ...choices.map((p) => ({ id: p.id as string | null, label: p.quick ? GLOSSARY.noProject : p.name }))];
      // The current one stays listed whatever is typed.
      return (needle ? all.filter((p) => p.id === pid || p.label.toLowerCase().includes(needle)) : all)
        .map((p) => ({ id: p.id ?? 'none', title: p.label, selected: pid === p.id, testID: p.id ? `project-${p.id}` : 'project-none', onPress: () => setProjectId(p.id) }));
    }
    if (open === 'account') return accounts.map((p) => ({ id: p.id, title: p.label, selected: account?.id === p.id, testID: `account-${p.id}`, onPress: () => setAccount(p.id) }));
    if (open === 'agent') return agents.map((k) => ({ id: k, title: AGENT_CHOICE_LABEL[k], selected: agent === k, testID: `agent-${k}`, onPress: () => setKind(k) }));
    if (open === 'mode') return modes.map((m) => ({ id: m.id, title: m.label, detail: m.reason ?? m.description, selected: startMode === m.id, disabled: !m.available, testID: `mode-${m.id}`, onPress: () => { if (m.id === 'bypass' && bypassAskNeeded(safety, pid)) setConfirmBypass(true); else setMode(m.id); } }));
    if (open !== 'model') return [];
    // IDX-1370: a row's title is the name without its org path (two lines); the whole id is the detail line when it differs, so two long names never look alike.
    return [{ id: '', label: V.modelDefault as string }, ...(models ?? (model ? [{ id: model }] : []))].map((m) => {
      const name = m.label || m.id;
      const title = m.id ? compactModelName(name, MODEL_ROW_MAX) : name;
      const pm = m.id ? providerMarkFor(agent, m.id) : null;
      return { id: m.id || 'default', title, ...(pm ? { mark: pm.id, markLabel: pm.label } : {}), ...(/[:/]/.test(m.id) && title !== m.id ? { detail: m.id } : {}), selected: model === m.id, testID: m.id ? `model-${m.id}` : 'model-default', onPress: () => { if (agent) setPicks((cur) => ({ ...cur, [agent]: m.id })); } };
    });
  })();

  return (
    <Screen testID="screen-new-chat" edges={['top', 'left', 'right']}>
      <NavBar title={GLOSSARY.newChat} backLabel={A.back} left={<TextButton label={going ? W.close : PHONE_INBOX.newChat.cancel} onPress={back} testID="new-chat-cancel" />} />
      {going ? (
        <ScrollView style={s.fill} contentContainerStyle={st.thread} testID="new-chat-starting">
          {going.pictures.length > 0 ? <View style={st.sent}>{going.pictures.map((uri) => <Image key={uri} source={{ uri }} style={[st.picture, { backgroundColor: c.fill }]} resizeMode="cover" accessibilityIgnoresInvertColors />)}</View> : null}
          <Bubble testID="msg-user"><Prose text={going.text} color={c['foreground-strong']} /></Bubble>
          <WorkLine testID="starting-line" running label={W.on(mac)} />
        </ScrollView>
      ) : (
        <ScrollView ref={viewport} style={s.fill} contentContainerStyle={st.page} keyboardShouldPersistTaps="handled" testID="new-chat-page">
          {/* Said before anything is typed, and here only: why it cannot start yet. */}
          {online ? null : <T style={[TYPE.secondary, st.note, { color: c['ink-2'] }]} testID="start-why">{PHONE_INBOX.newChat.offline}</T>}
          {agents.length === 0 ? <T style={[TYPE.secondary, st.note, { color: c['ink-2'] }]}>{A.noAgents}</T> : null}
          {recent.map((p) => (
            <Press key={p.id} onPress={() => setProjectId(p.id)} testID={`recent-${p.id}`} label={p.name} role="radio" state={{ selected: p.id === pid }} hitSlop={0} style={st.project}>
              <Icon name="folder" color={p.id === pid ? c['foreground-strong'] : c['ink-3']} size={SPACE.lg + SPACE.xs / 2} />
              <T style={[TYPE.rowTitle, s.grow, { color: p.id === pid ? c['foreground-strong'] : c['ink-2'] }]} numberOfLines={1} cutOk>{p.name}</T>
              {p.id === pid ? <Icon name="check" color={c['foreground-strong']} size={SPACE.lg} /> : null}
            </Press>
          ))}
          {choices.length > 0 ? (
            <Press onPress={() => pick('project')} testID="project-picker" label={W.allProjects} hitSlop={0} style={st.project}>
              <Icon name="folder" color={c['ink-3']} size={SPACE.lg + SPACE.xs / 2} />
              <T style={[TYPE.rowTitle, s.grow, { color: c['ink-2'] }]} numberOfLines={1}>{W.allProjects}</T>
              <Chevron color={c['ink-3']} dir="right" size={SPACE.md} />
            </Press>
          ) : null}
        </ScrollView>
      )}
      {going ? null : (
        <View style={[st.line, large ? st.wrap : null]} testID="new-chat-line">
          {line.map((x, i) => (
            <Fragment key={x.id}>
              {i > 0 ? <T style={[TYPE.secondary, { color: c['ink-3'] }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" maxFontSizeMultiplier={CHROME_SCALE}>·</T> : null}
              <Press onPress={() => pick(x.id)} disabled={x.fixed} label={x.a11y} testID={`${x.id}-word`} hitSlop={{ left: SPACE.xs, right: SPACE.xs, top: 0, bottom: 0 }} style={[st.word, x.gives ? st.gives : st.keeps]}>
                <T style={[TYPE.secondary, x.strong ? MEDIUM : null, { color: x.strong ? c['foreground-strong'] : c['ink-2'] }]} numberOfLines={1} cutOk maxFontSizeMultiplier={CHROME_SCALE}>{x.label}</T>
              </Press>
            </Fragment>
          ))}
        </View>
      )}
      <View style={{ paddingBottom: keyboard > 0 ? keyboard + SPACE.sm : Math.max(insets.bottom, SPACE.sm) }}>
        <StartBox conn={conn} agent={agent} ready={order !== null} starting={going !== null} error={error} record={record} autoFocus={autoFocus} onStart={start} />
      </View>
      <Sheet visible={confirmBypass} hug onClose={() => setConfirmBypass(false)} testID="new-bypass-sheet">
        <T style={[TYPE.title3, { color: c['foreground-strong'] }]}>{DANGER_DIALOGS.bypass.title(DANGER_DIALOGS.bypass.scope.thisProject)}</T>
        <BypassConfirmBody onCancel={() => setConfirmBypass(false)} onConfirmed={() => { setConfirmBypass(false); rememberBypass(pid); setConfirmedTick((t) => t + 1); setMode('bypass'); }} />
      </Sheet>
      <MenuSheet visible={open !== null} onClose={() => setOpen(null)} testID="new-chat-sheet" title={NC.choose(open === 'project' ? N.project : open === 'account' ? NC.account : open === 'agent' ? A.agent : open === 'model' ? V.model : A.mode)} items={items}
        {...(needle && items.every((x) => x.selected) ? { footer: <T style={[TYPE.secondary, st.note, { color: c['ink-2'] }]}>{P.noMatch}</T> } : {})}>
        {searching ? <SearchField value={query} onChange={setQuery} placeholder={P.filterPlaceholder} testID="new-chat-project-search" /> : null}
      </MenuSheet>
    </Screen>
  );
}

type Picker = 'project' | 'agent' | 'account' | 'model' | 'mode';
const noop = (): void => undefined;

/**
 * The box of New chat. It holds the words, the pictures and the voice note itself, so a letter typed here draws nothing else on the page. What was typed is
 * kept: Cancel, a swipe down or a restart loses nothing.
 */
function StartBox({ conn, agent, ready, starting, error, record, autoFocus, onStart }: {
  conn: Connection; agent: PhoneKind | null; ready: boolean; starting: boolean; /** Why the last start did not work. */ error: string | null; /** Opens already recording. */ record: boolean; autoFocus: boolean;
  onStart: (words: Going, taken: () => void) => void;
}) {
  const [text, setText] = useDraft(DRAFT);
  // IDX-1528: pictures wait on the phone until the chat is made; then they go to the Mac and ride the first message.
  const held = useHeldPictures({ key: DRAFT });
  const [adding, setAdding] = useState(false);
  // The same voice note as the chat's message box: Apple's speech on this iPhone first, the Mac when the iPhone cannot. The words land in the box, never sent by themselves.
  const speech = useMemo(() => loadSpeech(), []);
  const macVoice = useMacVoice(() => conn.call('voice.status', {}));
  const voice = useVoiceNote({
    keep: DRAFT,
    speech, call: (m, p, opts) => conn.call(m, p, opts),
    macReady: async () => { const r = await conn.call('voice.status', {}); return r.ready ? { ready: true } : { ready: false, message: voiceStatusWords(r.reason) }; },
    onText: (said) => setText((cur) => joinVoiceText(cur, said)),
  });
  const { phase, wrote } = voice.st;
  const recording = phase === 'recording' || phase === 'working';
  /** The keyboard is up from the start, except while he speaks; it comes up when he does not go on with that (Cancel, or the mic is not allowed). */
  // A note of last time that still waits to be written down is not talked over: its line, with Try again, comes first.
  const [speaking, setSpeaking] = useState(record && !starting && !voice.st.canRetry);
  const [begun, setBegun] = useState(false);
  const { begin } = voice;
  useEffect(() => { if (speaking) void begin(false); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!speaking) return;
    if (recording) { setBegun(true); return; }
    if (!begun) return;
    setBegun(false);
    if (!wrote) setSpeaking(false);
  }, [speaking, recording, begun, wrote]);

  const change = (next: string): void => {
    if (starting) return;
    if (error) useStarting.setState({ error: null });
    setText(next);
  };
  const said = text.trim();
  const canStart = ready && !starting && said !== '' && !held.busy && !held.failed;
  const notice = error ? <RpcNote raw={error} testID="new-chat-error" /> : phase === 'error' || (phase === 'idle' && wrote) ? <VoiceNotice v={voice} /> : undefined;
  const focus = autoFocus && !speaking && !starting;
  const failed = (e: unknown) => held.setNotice(rpcReason(e instanceof Error ? e.message : String(e)).text);
  return (
    <>
      <Composer key={focus ? 'focused' : 'idle'} compact value={starting ? '' : text} onChangeText={change} placeholder={A.firstMessagePlaceholder} onSend={() => { if (canStart) onStart({ text: said, pictures: held.items.filter((i) => i.status === 'ready').map((i) => i.uri) }, held.clear); }}
        sendEnabled={canStart} sendLabel={starting ? A.starting : A.start} working={false} onStop={noop} optionsLabel={ATTACH.copy.add} onOptions={() => { if (!starting) setAdding(true); }}
        attachments={starting ? undefined : <AttachStrip items={held.items} notice={held.notice} onRemove={held.remove} />} chips={NO_CHIPS} autoFocus={focus} notice={starting ? undefined : notice}
        micSlot={(macVoice === false && !speech) || starting ? undefined : <VoiceMic v={voice} />} voice={recording ? <VoiceRow v={voice} /> : undefined} />
      <AttachSheet visible={adding} onClose={() => setAdding(false)} reads={agentReadsImages(agent)} atMax={held.items.length >= ATTACH.max}
        onLibrary={() => { void pickers.current.library(ATTACH.max - held.items.length).then((got) => { if (got.length > 0) void held.add(got); }, failed); }}
        onCamera={() => { void pickers.current.camera().then((got) => { if (got) void held.add([got]); }, failed); }} />
    </>
  );
}
/** Where the chat goes is said above the box. */
const NO_CHIPS: never[] = [];

const st = StyleSheet.create({
  /** The projects sit right above the line and the box, under the thumb. */
  page: { flexGrow: 1, justifyContent: 'flex-end', paddingTop: SPACE.md, paddingBottom: SPACE.xs },
  project: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md, minHeight: HIT, paddingHorizontal: SPACE.lg },
  /** Where the chat puts his first message, so nothing jumps when the chat takes this page's place. */
  thread: { paddingHorizontal: SPACE.lg, paddingTop: SPACE.xl + SPACE.xs, gap: SPACE.md },
  sent: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: SPACE.xs },
  picture: { width: HIT * 3, height: HIT * 3, borderRadius: RADIUS.card },
  line: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, paddingHorizontal: SPACE.lg },
  wrap: { flexWrap: 'wrap' },
  word: { minHeight: HIT, justifyContent: 'center' },
  gives: { flexShrink: 1 },
  keeps: { flexShrink: 0 },
  note: { marginHorizontal: SPACE.lg, marginVertical: SPACE.sm },
});
