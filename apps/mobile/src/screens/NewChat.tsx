import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Keyboard, ScrollView, StyleSheet, useWindowDimensions, View, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { create } from 'zustand';
import { accountFor, accountsFor, bypassAskNeeded, bypassFlag, chatLimitView, firstSend, firstSendKey, has, phoneBar, planWord, phoneTooLong, rememberBypass, rpcReason, voiceStatusWords, type Connection, type FirstSendMade } from '@idx/phone-core';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_INBOX } from '@idx/protocol/config-phone-inbox';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import { PHONE_CONNECTION } from '@idx/protocol/config-phone-connection';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import { AGENT_CHOICE_LABEL, DANGER_DIALOGS, GLOSSARY, PHONE_REMOTE, permissionModeInfo, phoneStartMode, WORDS, type PermissionModeId, type PhoneKind } from '@idx/protocol/config';
import { joinVoiceText } from '@idx/protocol/config-voice';
import { LIMIT_VIEW } from '@idx/protocol/config-limits';
import { COMPOSER_PICKERS } from '@idx/protocol/config-pickers';
import { compactModelName } from '@idx/protocol/model-search';
import { nameHintOf } from '@idx/protocol/name-hint';
import { PHONE_GRID } from '@idx/tokens';
import type { Profile, Session } from '@idx/protocol/schemas';
import { attachItems, AttachStrip } from '../chat/AttachParts';
import { agentReadsImages, ATTACH, pickers, useHeldPictures } from '../chat/attach';
import { BypassConfirmBody } from '../chat/BypassConfirm';
import { Composer } from '../chat/Composer';
import { modeChoices } from '../chat/modes';
import { useAccountModels, useModelItems, useModelSheet } from '../chat/ModelSheet';
import { RpcNote } from '../chat/RpcNote';
import { VoiceMic, VoiceNotice, VoiceRow } from '../chat/VoiceNote';
import { loadSpeech, useMacVoice, useVoiceNote } from '../chat/voice';
import { setDraft, useDraft, useHasDraft } from '../drafts';
import { sendHaptic } from '../haptic';
import { BrandMark, isBrandIcon } from '../BrandMark';
import { Bubble, Chevron, Icon, LimitRow, limitTone, MenuSheet, Press, SearchField, Sheet, T, WorkLine, type IconName, type MenuItem } from '../kit';
import { loadCards, loadUsage } from '../net';
import { takeRecord } from '../newChatOpen';
import { newChatPrefs, rememberNewChat, type NewChatPrefs } from '../newChatPrefs';
import { useProbe } from '../probe';
import { PageBack, PageTitle } from '../PageHead';
import { sendMessage } from '../sender';
import { useShotMenu } from '../shotFixture';
import { Prose } from './ChatParts';
import { back, swap, upsertSession, useApp } from '../store';
import { HAIRLINE, HIT, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { KeyboardRoom, Screen, s } from '../ui';

/** IDX-1370: characters a model name keeps on the line above the box. */
const MODEL_LINE_MAX = 26;

const A = PHONE_REMOTE.app;
const N = PHONE_REMOTE.native.copy;
const V = PHONE_REMOTE.v2.newChat;
const NC = PHONE_NATIVE.newChat;
const P = PHONE_V2.copy.projects;
const W = PHONE_WORK.copy.start;
const DRAFT = PHONE_CONNECTION.drafts.newChatKey;
/** More projects than this and the picker gets a search field. */
const SEARCH_ABOVE = 12;
/** From this text size up a row's value stands under its name instead of squeezing it. */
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
 * New chat: the box with the keyboard up and, above it, one row for each thing it starts with (project, agent, account, model, mode: each row opens
 * its choice). Once there are words the rows fold to one line that opens them again. Nothing is made until Send. On Send the message stands as a bubble in the same frame, and the chat takes the page's place when the Mac has made it.
 * It opens on what was used last. `record` (the mic on the list) opens it already recording.
 */
export function NewChatScreen({ conn, projectId: initialProject, autoFocus = true }: { conn: Connection; projectId?: string | null | undefined; /** Opens with the keyboard up. */ autoFocus?: boolean }) {
  const viewport = useProbe('viewport', 'new-chat-page', 'new chat');
  // The rows stand on the box: when they are taller than the room (large text, a small phone with the keyboard up), the page stays at its foot, so the
  // mode (a red "Run without asking" among them) is never behind the box. The title and first rows are a scroll up.
  const page = useRef<ScrollViewInstance | null>(null);
  const pageRef = useCallback((el: ScrollViewInstance | null) => { page.current = el; viewport?.(el); }, [viewport]);
  const toFoot = (): void => page.current?.scrollToEnd({ animated: false });
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const large = useWindowDimensions().fontScale > WRAP_SCALE;
  const written = useHasDraft(DRAFT);
  const [unfolded, setUnfolded] = useState(false);
  useEffect(() => { if (!written) setUnfolded(false); }, [written]);
  const online = useApp((x) => x.conn === 'online');
  const [last] = useState(newChatPrefs);
  const [record] = useState(takeRecord);
  const projects = useApp((x) => x.projects);
  const profiles = useApp((x) => x.profiles);
  const safety = useApp((x) => x.safety);
  const quick = useApp((x) => has(x.compat, 'quick.chat'));
  const mac = useApp((x) => x.hosts?.[0]?.label?.replace(/:\d+$/, '')) || W.mac;
  const cards = useApp((x) => x.cards);
  const accountUsage = useApp((x) => x.accountUsage);
  const going = useStarting((x) => x.going);
  const error = useStarting((x) => x.error);
  useEffect(() => { pages += 1; return () => { pages -= 1; }; }, []);
  // The branch, what is unsaved and the account's limits: the same two reads the Projects list and Settings make.
  useEffect(() => { if (online) { void loadCards(conn); void loadUsage(conn); } }, [conn, online]);

  // Every project, last used first. The one a chat with no project was made in is not listed (that choice is "No project"), unless opened from it.
  const choices = useMemo(() => projects.filter((p) => p.id === initialProject || (!p.archived && !p.quick)).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt), [projects, initialProject]);
  const [query, setQuery] = useState('');
  const agents = useMemo(() => PHONE_REMOTE.kinds.filter((k) => accountFor(profiles, k) !== undefined), [profiles]);
  const [pickedProject, setProjectId] = useState<string | null | undefined>(initialProject);
  const pid = pickedProject !== undefined ? pickedProject : choices.some((p) => p.id === last.projectId) ? last.projectId : null;
  const [kind, setKind] = useState<PhoneKind | null>(null);
  const [mode, setMode] = useState<string | null>(null);
  // What was picked here, per agent.
  const [picks, setPicks] = useState<Partial<Record<PhoneKind, string>>>({});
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
  // IDX-2057: the model sheet shows every agent, so while it is open the list of each agent's account is read; else this account's only.
  const accountOf = (k: PhoneKind): Profile | undefined => (k === agent ? account : accountFor(profiles, k));
  const listIds = (open === 'model' ? agents : agent ? [agent] : []).flatMap((k) => accountOf(k)?.id ?? []);
  const read = useAccountModels(conn, online, listIds);
  const byAgent = Object.fromEntries(agents.map((k) => { const id = accountOf(k)?.id; return [k, id ? read[id] : undefined]; }));
  const rowsByAgent = useModelItems(byAgent, false);
  // The model picked here, else the one this agent was last started with, until the Mac's list says it is gone.
  const pickedModel = agent ? picks[agent] : undefined;
  const models = account && read[account.id] && agent ? rowsByAgent[agent] ?? null : null;
  const remembered = agent ? last.models[agent] : undefined;
  const model = pickedModel ?? (remembered && (models === null || models.some((m) => m.value === remembered)) ? remembered : '');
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
  const card = pid && !here?.quick ? cards[pid] : undefined;
  // IDX-1370: a long local model by its short form with its tag kept (`orchid-c…GGUF:Q5_K_M`), never cut at the end.
  const chosenItem = models?.find((m) => m.value === model);
  const modelName = model ? compactModelName(chosenItem?.label || model, MODEL_LINE_MAX) : null;
  const modeLabel = permissionModeInfo(startMode).label;
  const bypass = startMode === 'bypass';
  // What is left of the account a new chat would use, in the Mac's words. Unknown is said as unknown, and an old figure says how old.
  const local = !!chosenItem?.local || account?.config?.endpointMode === 'local';
  const plan = planWord(account, accountUsage, { model, local });
  const limit = [plan.text, plan.age].filter(Boolean).join(' \u00b7 ');
  // Quiet here, low too: the page stays calm and amber is for what waits on him. Only a reached limit is red.
  const limitInk = plan.bar?.state === 'reached' ? limitTone(c, plan.bar.state).text : undefined;
  const pick = (what: Picker) => { setQuery(''); setOpen(what); };
  const agentName = agent ? AGENT_CHOICE_LABEL[agent] : '';
  const several = account !== undefined && accounts.length > 1;
  const modelValue = modelName ?? WORDS.newChat.agentDefault(agentName);
  const rows: Row[] = [
    { id: 'project', icon: 'folder', name: WORDS.newChat.project, value: projectLabel, sub: card?.branch ?? undefined },
    // IDX-2057: agent and model are one row: the agent's mark beside the model.
    ...(agent ? [{ id: 'model' as const, mark: agent, icon: 'model' as const, name: WORDS.newChat.model, value: modelValue, spoken: `${agentName}, ${modelValue}` }] : []),
    // What is left, beside the account it belongs to; with one account the row is just the limit.
    ...(account ? [{ id: 'account' as const, icon: 'user' as const, name: several ? WORDS.newChat.account : PHONE_NATIVE.picker.limit, value: several ? `${account.label} \u00b7 ${limit}` : limit, subColor: limitInk }] : []),
    { id: 'mode', icon: 'shield', name: WORDS.newChat.mode, value: modeLabel, red: bypass },
  ];
  // The folded line: every value, in the rows' order. Run without asking stays red, and a reached limit too.
  const beforeLimit = [projectLabel, agentName, several ? account.label : ''].filter(Boolean).join(' \u00b7 ');
  const modelWord = agent ? modelValue : '';
  const folded = [beforeLimit, several ? limit : '', modelWord].filter(Boolean).join(' \u00b7 ');
  const unsaved = card && (card.dirty || card.unpushed) ? WORDS.newChat.unsaved(projectLabel, PHONE_V2.copy.projects.unsaved(card.dirty ?? null, card.unpushed ?? null)) : null;
  // The rows of a picker are made only while it is open.
  const modelSheet = useModelSheet({ conn, online, visible: open === 'model', agents, items: rowsByAgent, selected: agent ? { agent, value: model } : null, defaultRow: true,
    onAgent: (k) => setKind(k as PhoneKind),
    onPick: (k, value) => { setKind(k as PhoneKind); setPicks((cur) => ({ ...cur, [k]: value })); setOpen(null); },
    testRow: (value) => (value ? `model-${value}` : 'model-default') });
  const searching = open === 'project' && choices.length > SEARCH_ABOVE;
  const needle = searching ? query.trim().toLowerCase() : '';
  const items = ((): MenuItem[] => {
    if (open === 'project') {
      const all = [{ id: null as string | null, label: GLOSSARY.noProject as string }, ...choices.map((p) => ({ id: p.id as string | null, label: p.quick ? GLOSSARY.noProject : p.name }))];
      // The current one stays listed whatever is typed.
      return (needle ? all.filter((p) => p.id === pid || p.label.toLowerCase().includes(needle)) : all)
        .map((p) => ({ id: p.id ?? 'none', title: p.label, selected: pid === p.id, testID: p.id ? `project-${p.id}` : 'project-none', onPress: () => setProjectId(p.id) }));
    }
    if (open === 'mode') return modes.map((m) => ({ id: m.id, title: m.label, detail: m.reason ?? m.description, selected: startMode === m.id, disabled: !m.available, testID: `mode-${m.id}`, onPress: () => { if (m.id === 'bypass' && bypassAskNeeded(safety, pid)) setConfirmBypass(true); else setMode(m.id); } }));
    return [];
  })();

  return (
    <Screen testID="screen-new-chat" edges={['top', 'left', 'right']}>
      <PageBack label={A.back} onPress={back} testID="new-chat-cancel" />
      {/* The page's foot is the screen's foot, so the box sits exactly the keyboard's height up, and moves with it. */}
      <KeyboardRoom rest={Math.max(insets.bottom - SPACE.sm, 0)}>
      {going ? (
        <ScrollView style={s.fill} contentContainerStyle={st.thread} testID="new-chat-starting">
          {going.pictures.length > 0 ? <View style={st.sent}>{going.pictures.map((uri) => <Image key={uri} source={{ uri }} style={[st.picture, { backgroundColor: c.fill }]} resizeMode="cover" accessibilityIgnoresInvertColors />)}</View> : null}
          <Bubble testID="msg-user"><Prose text={going.text} color={c['foreground-strong']} /></Bubble>
          <WorkLine testID="starting-line" running label={W.on(mac)} />
        </ScrollView>
      ) : (
        <ScrollView ref={pageRef} onLayout={toFoot} onContentSizeChange={toFoot} style={s.fill} contentContainerStyle={st.page} keyboardShouldPersistTaps="handled" testID="new-chat-page">
          <PageTitle title={GLOSSARY.newChat} />
          {/* Said before anything is typed, and here only: why it cannot start yet. */}
          {online ? null : <T style={[TYPE.secondary, st.note, { color: c['ink-2'] }]} testID="start-why">{PHONE_INBOX.newChat.offline}</T>}
          {agents.length === 0 ? <T style={[TYPE.secondary, st.note, { color: c['ink-2'] }]}>{A.noAgents}</T> : null}
          <View testID="new-chat-line">
            {written && !unfolded ? (
              <Press onPress={() => setUnfolded(true)} testID="new-chat-folded" label={`${folded}, ${modeLabel}`} state={{ expanded: false }} hitSlop={0} style={[st.group, st.summary, { backgroundColor: c.fill }]}>
                <T style={[TYPE.meta, st.grow, { color: c['ink-2'] }]}>{`${beforeLimit} \u00b7 `}{several ? <><T style={[TYPE.meta, { color: limitInk ?? c['ink-2'] }]} testID="folded-limit">{limit}</T>{' \u00b7 '}</> : null}{modelWord ? `${modelWord} \u00b7 ` : ''}<T style={[TYPE.meta, { color: bypass ? c['danger-text'] : c['ink-2'] }]}>{modeLabel}</T></T>
                <Chevron dir="right" color={c['ink-2']} size={ROW_CHEVRON} />
              </Press>
            ) : (
              <View style={[st.group, { backgroundColor: c.fill }]}>
                {rows.map((x, i) => (
                  <Press key={x.id} onPress={() => pick(x.id)} disabled={x.fixed} label={[`${x.name}: ${x.spoken ?? x.value}`, x.sub].filter(Boolean).join(', ')} testID={`${x.id}-word`} hitSlop={0}
                    style={[st.row, i > 0 ? { borderTopWidth: HAIRLINE, borderTopColor: c.hairline } : null]}>
                    {x.mark && isBrandIcon(x.mark) ? <View style={st.mark}><BrandMark id={x.mark} size={16} mono={c['ink-2']} /></View> : <Icon name={x.icon ?? 'desktop'} color={c['ink-2']} size={ROW_ICON} />}
                    <View style={[st.pair, large ? st.stack : null]}>
                      <T style={[TYPE.rowTitle, st.name, { color: c['foreground-strong'] }]}>{x.name}</T>
                      <View style={large ? st.valuesStacked : st.values}>
                        <T style={[TYPE.secondary, st.value, { color: x.red ? c['danger-text'] : x.id === 'account' && x.subColor ? x.subColor : c['ink-2'] }]} numberOfLines={2} cutOk testID={`${x.id}-value`}>{x.value}</T>
                        {x.sub ? <T style={[TYPE.caption, { color: x.subColor ?? c['ink-3'] }]} numberOfLines={2} cutOk>{x.sub}</T> : null}
                      </View>
                    </View>
                    {/* A row that opens a list says so (ticket 2010). */}
                    {x.fixed ? <View style={st.noChevron} /> : <Chevron dir="right" color={c['ink-3']} size={ROW_CHEVRON} />}
                  </Press>
                ))}
              </View>
            )}
          </View>
          {unsaved && !(written && !unfolded) ? <T style={[TYPE.meta, st.unsaved, { color: c['ink-3'] }]} testID="new-chat-unsaved">{unsaved}</T> : null}
        </ScrollView>
      )}
      <View style={st.foot}>
        <StartBox conn={conn} agent={agent} ready={order !== null} starting={going !== null} error={error} record={record} autoFocus={autoFocus} onStart={start} />
      </View>
      </KeyboardRoom>
      <Sheet visible={confirmBypass} hug onClose={() => setConfirmBypass(false)} title={DANGER_DIALOGS.bypass.title(DANGER_DIALOGS.bypass.scope.thisProject)} testID="new-bypass-sheet">
        <BypassConfirmBody onCancel={() => setConfirmBypass(false)} onConfirmed={() => { setConfirmBypass(false); rememberBypass(pid); setConfirmedTick((t) => t + 1); setMode('bypass'); }} />
      </Sheet>
      <MenuSheet visible={open === 'project' || open === 'mode'} onClose={() => setOpen(null)} testID="new-chat-sheet" title={NC.choose(open === 'project' ? N.project : A.mode)} items={items}
        {...(needle && items.every((x) => x.selected) ? { footer: <T style={[TYPE.secondary, st.note, { color: c['ink-2'] }]}>{P.noMatch}</T> } : {})}>
        {searching ? <SearchField value={query} onChange={setQuery} placeholder={P.filterPlaceholder} testID="new-chat-project-search" /> : null}
      </MenuSheet>
      <Sheet visible={open === 'model'} onClose={() => setOpen(null)} title={V.model} testID="new-model-sheet" closeTestID="new-chat-sheet-close" header={modelSheet.header ?? undefined} footer={modelSheet.footer} fill>
        {modelSheet.body}
      </Sheet>
      <Sheet visible={open === 'account'} onClose={() => setOpen(null)} floating detent="medium" title={agent ? (several ? COMPOSER_PICKERS.account.forThisChat(agentName) : COMPOSER_PICKERS.account.plan(agentName)) : NC.account} testID="new-account-sheet">
        {accounts.map((p) => <AccountChoice key={p.id} account={p} model={model} selected={several && account?.id === p.id} onPress={several ? () => { setAccount(p.id); setOpen(null); } : undefined} />)}
      </Sheet>
    </Screen>
  );
}

type Picker = 'project' | 'account' | 'model' | 'mode';
interface Row { id: Picker; name: string; value: string; /** What VoiceOver says for the value, where a mark says part of it. */ spoken?: string; /** The quiet second line under the value. */ sub?: string | undefined; /** Set when that line is a warning. */ subColor?: string | undefined; icon?: IconName; /** An agent's own mark, in place of an icon. */ mark?: string; fixed?: boolean; red?: boolean }
/** IDX-2057: one account and its plan's windows; a press starts the chat on it. */
function AccountChoice({ account, model, selected, onPress }: { account: Profile; model: string; selected: boolean; onPress?: (() => void) | undefined }) {
  const { c } = useTheme();
  const usage = useApp((x) => x.accountUsage);
  const view = chatLimitView({ profileId: account.id, model }, usage, Date.now());
  const plan = planWord(account, usage, { model, local: account.config?.endpointMode === 'local' });
  const windows = account.metered || account.config?.endpointMode === 'local' ? [] : (view?.windows ?? []).map((w) => ({ w, bar: phoneBar(w) })).filter((x) => x.bar.state !== 'unknown');
  const body = (
    <View style={st.account}>
      <View style={st.accountHead}>
        <T style={[TYPE.rowTitle, st.grow, { color: c['foreground-strong'] }]}>{account.label}</T>
        {selected ? <Icon name="check" color={c['foreground-strong']} size={SPACE.lg} /> : null}
      </View>
      {windows.length === 0 ? <T style={[TYPE.secondary, { color: c['ink-2'] }]}>{plan.text}</T>
        : windows.map(({ w, bar }) => <LimitRow key={w.id} name={w.name} bar={bar} reset={[w.reset ? LIMIT_VIEW.copy.resets(w.reset) : null, w.age].filter(Boolean).join(' \u00b7 ') || undefined} />)}
    </View>
  );
  if (!onPress) return <View testID={`account-${account.id}`}>{body}</View>;
  return <Press testID={`account-${account.id}`} onPress={onPress} state={{ selected }} label={[account.label, plan.text, plan.age].filter(Boolean).join(', ')} hitSlop={0}>{body}</Press>;
}

/** The drawing's row icon and chevron. */
const ROW_ICON = SPACE.lg + SPACE.xs / 2;
const ROW_CHEVRON = SPACE.md + SPACE.xs / 2;

/**
 * The box of New chat. It holds the words, the pictures and the voice note itself, so a letter typed here draws nothing else on the page. What was typed is
 * kept: Back, a swipe back or a restart loses nothing.
 */
function StartBox({ conn, agent, ready, starting, error, record, autoFocus, onStart }: {
  conn: Connection; agent: PhoneKind | null; ready: boolean; starting: boolean; /** Why the last start did not work. */ error: string | null; /** Opens already recording. */ record: boolean; autoFocus: boolean;
  onStart: (words: Going, taken: () => void) => void;
}) {
  const [text, setText] = useDraft(DRAFT);
  // IDX-1528: pictures wait on the phone until the chat is made; then they go to the Mac and ride the first message.
  const held = useHeldPictures({ key: DRAFT });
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
      <Composer key={focus ? 'focused' : 'idle'} value={starting ? '' : text} onChangeText={change} placeholder={A.firstMessagePlaceholder} onSend={() => { if (canStart) onStart({ text: said, pictures: held.items.filter((i) => i.status === 'ready').map((i) => i.uri) }, held.clear); }}
        sendEnabled={canStart} sendLabel={starting ? A.starting : A.start} optionsLabel={ATTACH.copy.add} options={starting ? [] : attachItems({ reads: agentReadsImages(agent), atMax: held.items.length >= ATTACH.max,
          onLibrary: () => { void pickers.current.library(ATTACH.max - held.items.length).then((got) => { if (got.length > 0) void held.add(got); }, failed); },
          onCamera: () => { void pickers.current.camera().then((got) => { if (got) void held.add([got]); }, failed); } })}
        attachments={starting ? undefined : <AttachStrip items={held.items} notice={held.notice} onRemove={held.remove} />} autoFocus={focus} notice={starting ? undefined : notice}
        micSlot={(macVoice === false && !speech) || starting ? undefined : <VoiceMic v={voice} />} voice={recording ? <VoiceRow v={voice} /> : undefined} />
    </>
  );
}

const st = StyleSheet.create({
  foot: { paddingBottom: SPACE.sm },
  /** Everything stands on the box. */
  page: { flexGrow: 1, justifyContent: 'flex-end', paddingBottom: SPACE.xs },
  /** Where the chat puts his first message, so nothing jumps when the chat takes this page's place. */
  thread: { paddingHorizontal: SPACE.lg, paddingTop: SPACE.xl + SPACE.xs, gap: SPACE.md },
  sent: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: SPACE.xs },
  picture: { width: HIT * 3, height: HIT * 3, borderRadius: RADIUS.card },
  group: { marginHorizontal: PHONE_GRID.edge, borderRadius: RADIUS.control },
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: HIT + SPACE.xs, paddingHorizontal: PHONE_GRID.text - PHONE_GRID.edge },
  pair: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  stack: { flexDirection: 'column', alignItems: 'flex-start', gap: 0, paddingVertical: SPACE.sm },
  grow: { flex: 1 },
  /** The name is always read whole; a long value gives way beside it (two lines, then cut). */
  name: { flexShrink: 0 },
  values: { flex: 1, minWidth: 0, alignItems: 'flex-end' },
  valuesStacked: { flexShrink: 1, alignItems: 'flex-start' },
  value: { lineHeight: TYPE.rowTitle.lineHeight },
  noChevron: { width: ROW_CHEVRON },
  account: { gap: SPACE.sm, minHeight: HIT, paddingHorizontal: PHONE_GRID.text - PHONE_GRID.edge, paddingVertical: SPACE.sm },
  accountHead: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  /** The agent's mark stands in the icons' column. */
  mark: { width: ROW_ICON, alignItems: 'center' },
  summary: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: HIT, paddingHorizontal: SPACE.md, paddingVertical: SPACE.xs },
  unsaved: { paddingHorizontal: PHONE_GRID.text, paddingTop: SPACE.sm - SPACE.xs / 2 },
  note: { marginHorizontal: PHONE_GRID.text, marginVertical: SPACE.sm },
});
