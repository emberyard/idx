import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { bypassAskNeeded, chatLimitView, detailsOf, phoneBar, phoneShip, rememberBypass, tasksOf, type Connection } from '@idx/phone-core';
import { AGENT_CHOICE_LABEL, DANGER_DIALOGS, GLOSSARY, PHONE_CHAT_V2, PHONE_REMOTE, WORDS, permissionModeInfo, type PermissionModeId } from '@idx/protocol/config';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import type { ChatResult, Message, Session } from '@idx/protocol/schemas';
import type { BypassFacts } from '@idx/protocol/config';
import { loadHelperLinks, useReview } from '../review';
import { go, useApp, useMacAway } from '../store';
import { usePr } from '../ship';
import { Chevron, Grouped, limitTone, MenuRow, Press, Row, T, type IconName, type MenuItem } from '../kit';
import { HAIRLINE, HIT, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { PHONE_GRID } from '@idx/tokens';
import { Sheet } from '../kit';
import { ProviderMark } from '../ProviderMark';
import { modeChoices, type ModeChoice } from './modes';
import { useAccountModels, useModelItems, useModelSheet } from './ModelSheet';
import { BypassConfirmBody } from './BypassConfirm';
import { ChatActionRow, type ChatAction } from './ChatMenu';
import { prLine, SendFailure } from './ShipCard';
import { compactModelName } from '@idx/protocol/model-search';

const C = PHONE_CHAT_V2.copy;
const D = PHONE_WEB.copy.details;
const H = PHONE_CHAT.copy.helpers;
const NO_MESSAGES: readonly Message[] = [];
const NO_IDS: readonly string[] = [];
const NO_SESSIONS: Readonly<Record<string, Session | undefined>> = {};
const NO_WAITING: Readonly<Record<string, unknown>> = {};
export type DetailsPage = 'root' | 'mode' | 'model' | 'files' | 'pictures' | 'helpers';

/**
 * "This chat" (ticket 2038), opened by the title or "...": its actions in a row, then one row per fact: the plan limit, the account, mode and model;
 * then what it made: the changes of the last turn, the pull request, pictures and helpers. Mode and Model open their choices on the sheet's next
 * page. The model and mode behaviour and the Bypass confirmation are unchanged: the Mac still decides, the sheet only asks. The checks of the last
 * answer stand under the answer itself.
 */
export function SettingsSheet({ conn, online, visible, onClose, actions, onLimits, session, safety, onMode, onModel, picking, error, modelName, models = [], page: start = 'root', changes }: {
  conn: Connection; online: boolean;
  visible: boolean; onClose: () => void; session: Session | undefined; safety: BypassFacts;
  /** The row of actions at the top. */ actions: readonly ChatAction[];
  /** Opens the plan limits. */ onLimits: () => void;
  onMode: (mode: PermissionModeId, confirmBypass: boolean) => void;
  /** Present when the Mac lists models (`session.setModel`). Absent = the name is plain text. */
  onModel?: (model: string) => void;
  /** The model or mode on its way to the Mac. */ picking?: string | null | undefined;
  error: string | null;
  modelName?: string;
  models?: ReadonlyArray<{ id: string; label: string }>;
  /** Which page the sheet opens on. */
  page?: DetailsPage;
  /** The last turn's changes: "2 files · +10 −3", and what opens them. Absent = no row. */
  changes?: { text: string; onPress: () => void } | undefined;
}) {
  const { c } = useTheme();
  const away = useMacAway();
  const [page, setPage] = useState<DetailsPage>(start);
  const [confirming, setConfirming] = useState(false);
  const profiles = useApp((x) => x.profiles);
  const { pr, checks } = usePr(session?.id ?? null);
  const accountUsage = useApp((x) => x.accountUsage);
  useEffect(() => { if (visible) { setPage(start); setConfirming(false); } }, [visible, start]);
  // What the last answer made and what it checked: asked when the sheet opens (`session.result`, read only).
  const id = session?.id;
  const [last, setLast] = useState<{ id: string; result: ChatResult | null; failed: boolean } | null>(null);
  useEffect(() => {
    if (!visible || !online || !id) return undefined;
    let live = true;
    conn.call('session.result', { id, detail: true }).then((r) => { if (live) setLast({ id, result: r ?? null, failed: false }); }, () => { if (live) setLast({ id, result: null, failed: true }); });
    return () => { live = false; };
  }, [conn, id, online, visible]);
  const facts = last && last.id === id ? detailsOf(last.result) : null;
  // Ticket 2013: what works under this chat. Helpers and tasks come from the messages the phone holds, a lead's helper chats from the links it already reads.
  const messages = useApp((x) => (visible && id ? x.chats[id]?.messages ?? NO_MESSAGES : NO_MESSAGES));
  const tasks = useMemo(() => tasksOf(messages), [messages]);
  // Read only while the sheet is up: it stays mounted, and other chats change all the time.
  const links = useReview((x) => x.links);
  const sessions = useApp((x) => (visible ? x.sessions : NO_SESSIONS));
  const helperChats = links.flatMap((l) => { const s = l.mainId === id ? sessions[l.sessionId] : undefined; return s && !s.archived ? [s] : []; });
  useEffect(() => { if (visible && online) void loadHelperLinks(conn); }, [conn, online, visible]);
  // A helper chat that waits on him or stopped with an error is not finished: the row says so before anything else.
  const waiting = useApp((x) => (visible ? x.waiting : NO_WAITING));
  const stateOf = (s: Session): 'needs' | 'failed' | 'working' | 'quiet' => (s.status === 'error' ? 'failed' : s.status === 'needs_you' || waiting[s.id] ? 'needs' : s.status === 'working' ? 'working' : 'quiet');
  const states = helperChats.map(stateOf);
  const needing = states.filter((x) => x === 'needs').length;
  const broken = states.filter((x) => x === 'failed').length;
  const running = tasks.filter((t) => t.status === 'running').length + states.filter((x) => x === 'working').length;
  const inside = tasks.length + helperChats.length;
  /** What each one is, said only where the list holds both. */
  const mixed = tasks.some((t) => t.command) && (helperChats.length > 0 || tasks.some((t) => !t.command));
  const helpersName = tasks.some((t) => t.command) ? H.row : WORDS.details.helpers;
  const insideText = needing > 0 ? H.needsYou(needing) : running > 0 ? (online ? H.running(running) : H.lastSeen) : broken > 0 ? H.failed(broken) : H.finished(inside);
  const helperText = (s: Session): string => {
    const state = stateOf(s);
    return state === 'needs' ? PHONE_WORDS.state.needs_you : state === 'failed' ? H.state.failed : state === 'working' ? (online ? H.state.running : H.lastSeen) : H.chat;
  };
  const currentMode = session?.permissionMode ?? PHONE_REMOTE.defaultMode;
  const agent = session?.kind ? (AGENT_CHOICE_LABEL as Partial<Record<string, string>>)[session.kind] ?? session.kind : null;
  // The account by its id, never the first account of its CLI (IDX-1529).
  const accountLabel = profiles.find((p) => p.id === session?.profileId)?.label ?? null;
  const ship = pr ? phoneShip(pr, checks) : null;
  // IDX-1370: a long local name shows its short form with its tag kept (the value cell is one line); the picker rows carry the whole id.
  const modelText = compactModelName(modelName ?? session?.model ?? C.modelUnknown, 28);
  // Not memoised: the Mac's rule for Run without asking is read every time the list is drawn.
  const choices = modeChoices(session?.kind, safety.bypassHeld);
  // IDX-2057: the model page is the shared model sheet, for this chat's own agent only; what it may offer is still the Mac's rule
  // (`modelPickOf`: its own list, never a billed model).
  const kind = session?.kind ?? '';
  const offered = useMemo(() => new Set(models.map((m) => m.id)), [models]);
  const read = useAccountModels(conn, online, visible && page === 'model' && onModel && session?.profileId ? [session.profileId] : NO_IDS);
  const raw = session?.profileId ? read[session.profileId] : undefined;
  const byAgent = useMemo(() => ({ [kind]: (raw ?? models.map((m) => ({ value: m.id, displayName: m.label }))).filter((m) => offered.has(m.value)) }), [kind, raw, models, offered]);
  const items = useModelItems(byAgent, true);
  const current = items[kind]?.find((m) => m.value === session?.model) ?? items[kind]?.find((m) => m.label === modelName);
  const modelSheet = useModelSheet({ conn, online, visible: visible && page === 'model', agents: kind ? [kind] : [], items, selected: current ? { agent: kind, value: current.value } : null, picking,
    onPick: (_, value) => onModel?.(value), testRow: (value) => `sheet-model-${value}` });
  const listed = page === 'model' && !confirming && onModel !== undefined && models.length > 0;
  const choose = (mode: PermissionModeId) => {
    // IDX-1343: Run without asking asks once per project, as on the Mac (none where the Mac or this phone already confirmed it). Every Bypass call carries the flag.
    if (mode === 'bypass' && bypassAskNeeded(safety, session?.projectId)) { setConfirming(true); return; }
    onMode(mode, mode === 'bypass');
  };
  const close = () => { setConfirming(false); onClose(); };
  const mode = permissionModeInfo(currentMode);
  const label = (text: string) => <T style={[TYPE.rowTitle, { color: c['foreground-strong'] }]}>{text}</T>;
  // Without a diff to open, the changed files are named on their own page.
  const fileCount = !changes && facts ? facts.files.length + facts.hiddenFiles : 0;
  const titles: Record<DetailsPage, string> = { root: session ? session.title || GLOSSARY.newChat : C.chatDetails, mode: C.modeHeading, model: C.model, files: D.changed(fileCount), pictures: D.pictures, helpers: helpersName };
  const title = confirming ? DANGER_DIALOGS.bypass.title(DANGER_DIALOGS.bypass.scope.thisProject) : titles[page];
  const failure = error ? <T style={[TYPE.meta, st.err, { color: c['danger-text'] }]} accessibilityRole="alert" testID="settings-error">{error}</T> : null;
  // Not memoised: a window past its reset must not keep its old figure. The same words as the header's chip.
  const view = chatLimitView(session, accountUsage, Date.now());
  const binding = view?.tightest ?? view?.windows[0];
  const bar = binding ? phoneBar(binding) : undefined;
  const known = binding && bar && bar.state !== 'unknown' ? bar : undefined;
  const limit = known ? PHONE_CHAT.copy.limitChip(binding!.short, known.figure, known.state === 'reached') : WORDS.limit.notReported;
  // The part of "2 files · +10 −3" that is counted lines is coloured.
  const counted = changes ? /^(.*?)(\+\d+) (\u2212\d+)$/.exec(changes.text) : null;
  const make: ReactNode[] = [
    changes ? <Fact key="changes" testID="sheet-changes" name={C.changesRow} onPress={() => { close(); changes.onPress(); }}
      spoken={`${C.changesRow}: ${changes.text}`}>
      {counted ? <T style={[TYPE.secondary, TYPE.num, st.value, { color: c['ink-2'] }]}>{counted[1]}<T style={{ color: c['ok-text'] }}>{counted[2]}</T>{' '}<T style={{ color: c['danger-text'] }}>{counted[3]}</T></T> : <Value text={changes.text} />}
    </Fact> : null,
    fileCount > 0 ? <Fact key="files" testID="sheet-files" name={C.changesRow} onPress={() => setPage('files')}><Value text={String(fileCount)} /></Fact> : null,
    ship ? (
      <View key="pr">
        <Fact testID="sheet-pr" name={C.pullRequestRow} onPress={ship.url ? () => { void Linking.openURL(ship.url!).catch(() => undefined); } : undefined}
          spoken={`${C.pullRequestRow}: #${ship.number}: ${ship.hover}`}><Value text={prLine(ship)} danger={ship.kind === 'failing'} /></Fact>
        {ship.canSendFailure && session ? <View style={st.send}><SendFailure id={session.id} conn={conn} disabled={!online} wide /></View> : null}
      </View>
    ) : null,
    facts && facts.pictures.length > 0 ? <Fact key="pictures" testID="sheet-pictures" name={D.pictures} onPress={() => setPage('pictures')}><Value text={String(facts.pictures.length)} /></Fact> : null,
    inside > 0 ? <Fact key="helpers" testID="sheet-helpers" name={helpersName} onPress={() => setPage('helpers')}><Value text={insideText} /></Fact> : null,
  ].filter(Boolean);
  const group = (rows: readonly ReactNode[], testID: string) => (
    <View style={[st.group, { backgroundColor: c.fill }]} testID={testID}>
      {rows.map((row, i) => <View key={i}>{i > 0 ? <View style={[st.rowLine, { backgroundColor: c.hairline }]} /> : null}{row}</View>)}
    </View>
  );
  return (
    <Sheet visible={visible} onClose={close} title={title} testID="settings-sheet" closeTestID="settings-done" backTestID="settings-back"
      onBack={page !== 'root' && !confirming ? () => setPage('root') : undefined}
      {...(listed ? { header: modelSheet.header ?? undefined, footer: modelSheet.footer, fill: true } : {})}>
      {confirming ? (
        <BypassConfirmBody onCancel={() => setConfirming(false)} onConfirmed={() => { setConfirming(false); rememberBypass(session?.projectId); onMode('bypass', true); }} />
      ) : page === 'model' ? (
        <View style={st.root}>
          {failure}
          {listed ? modelSheet.body : (
            <Grouped testID="sheet-models">
              <Row first variant="setting" title={modelText} testID="sheet-model-current" accessory={<ProviderMark kind={session?.kind} model={session?.model} />} />
            </Grouped>
          )}
        </View>
      ) : page === 'mode' ? (
        <View style={st.root}>
          <Grouped testID="sheet-modes">
            {choices.map((m, i) => {
              const item: MenuItem = { id: m.id, title: m.label, detail: m.reason ?? m.description, icon: MODE_ICON[m.id] ?? 'mode', warn: m.dangerous, selected: m.id === currentMode, busy: picking === m.id, disabled: !m.available && m.id !== currentMode, testID: `mode-${m.id}`, onPress: () => choose(m.id) };
              return <MenuRow key={m.id} item={item} first={i === 0} onPick={() => item.onPress()} />;
            })}
          </Grouped>
          <T style={[TYPE.meta, st.err, { color: c['ink-3'] }]}>{PHONE_CHAT.copy.bypassNote}</T>
          {failure}
        </View>
      ) : page === 'helpers' ? (
        <View style={st.root}>
          <Grouped testID="sheet-helper-list">
            {helperChats.map((s, i) => (
              <Row key={s.id} first={i === 0} variant="nav" testID={`sheet-helper-chat-${s.id}`} onPress={() => { close(); go({ name: 'chat', id: s.id }); }}
                accessory={<Value text={helperText(s)} />}>{label(s.title || GLOSSARY.newChat)}</Row>
            ))}
            {tasks.map((t, i) => <Line key={t.id} first={i + helperChats.length === 0} bad={t.status === 'failed'} text={t.name}
              tail={t.status === 'running' && !online ? H.lastSeen : H.state[t.status]} under={mixed ? (t.command ? H.command : H.helper) : ''} />)}
          </Grouped>
          {tasks.length > 0 ? <T style={[TYPE.meta, st.err, { color: c['ink-3'] }]}>{H.from}</T> : null}
        </View>
      ) : page === 'files' && facts ? (
        <View style={st.root}>
          <Grouped>
            {facts.files.map((f, i) => <Line key={f.path} first={i === 0} text={f.path} tail={`+${f.add} \u2212${f.del}`} />)}
            {facts.hiddenFiles > 0 ? <Line text={D.moreOnMac(facts.hiddenFiles)} /> : null}
          </Grouped>
        </View>
      ) : page === 'pictures' && facts ? (
        <View style={st.root}><Grouped>{facts.pictures.map((p, i) => <Line key={p} first={i === 0} text={p} />)}</Grouped></View>
      ) : (
        <View style={st.facts}>
          <ChatActionRow actions={actions} onPick={(run) => { close(); run(); }} />
          {group([
            <Fact key="limit" testID="sheet-limit" name={PHONE_CHAT.copy.sheet.planLimit} onPress={() => { close(); onLimits(); }} spoken={`${PHONE_CHAT.copy.sheet.planLimit}: ${limit}`}>
              <T style={[TYPE.secondary, TYPE.num, st.value, { color: known && known.state !== 'ok' ? limitTone(c, known.state, away).text : c['ink-2'] }]}>{limit}</T>
            </Fact>,
            <Fact key="agent" testID="sheet-agent" name={WORDS.newChat.account}>
              <T style={[TYPE.secondary, st.value, { color: c['ink-2'] }]} numberOfLines={2} testID="sheet-account">{[agent ?? C.modelUnknown, accountLabel].filter(Boolean).join(' · ')}</T>
            </Fact>,
            <Fact key="mode" testID="sheet-mode" name={C.modeHeading} onPress={() => setPage('mode')} spoken={`${C.modeHeading}: ${mode.label}`}><Value text={mode.label} danger={mode.dangerous} /></Fact>,
            <Fact key="model" testID="sheet-model" name={C.model} onPress={() => setPage('model')}><Value text={modelText} /></Fact>,
          ], 'sheet-facts')}
          {make.length > 0 ? group(make, 'sheet-made') : null}
          {last?.failed && last.id === id ? <T style={[TYPE.meta, st.err, { color: c['ink-3'] }]} testID="sheet-facts-failed">{D.failed}</T> : null}
          {failure}
        </View>
      )}
    </Sheet>
  );
}

/** One fact: its name, its value at the right, and an arrow where a press opens more. */
function Fact({ name, children, onPress, spoken, testID }: { name: string; children: ReactNode; onPress?: (() => void) | undefined; spoken?: string; testID: string }) {
  const { c } = useTheme();
  const body = (
    <>
      <T style={[TYPE.rowTitle, st.name, { color: c.foreground }]}>{name}</T>
      {children}
      {onPress ? <Chevron color={c['ink-3']} dir="right" size={SPACE.md} /> : null}
    </>
  );
  if (!onPress) return <View style={st.fact} testID={testID}>{body}</View>;
  return <Press {...(spoken ? { label: spoken } : {})} onPress={onPress} testID={testID} hitSlop={0} style={st.fact}>{body}</Press>;
}

const MODE_ICON: Readonly<Record<string, IconName>> = { ask: 'shield', 'accept-edits': 'copy', plan: 'plan', bypass: 'warn' };

/** One line of a page: a file, a picture, a check, or a helper (with what it is under its name; empty = nothing to tell apart). */
function Line({ text, tail, first, bad, under }: { text: string; tail?: string; first?: boolean; bad?: boolean; under?: string }) {
  const { c } = useTheme();
  return (
    <View style={st.factRow}>
      {!first ? <View style={[st.modeLine, { backgroundColor: c.hairline }]} /> : null}
      <View style={st.factText}>
        <T style={[TYPE.secondary, { color: bad ? c['danger-text'] : c.foreground }]} numberOfLines={2} ellipsizeMode={under !== undefined ? 'tail' : 'head'} cutOk>{text}</T>
        {under ? <T style={[TYPE.meta, { color: c['ink-3'] }]}>{under}</T> : null}
      </View>
      {tail ? <T style={[under !== undefined ? TYPE.meta : TYPE.code, { color: bad ? c['danger-text'] : c['ink-2'] }]}>{tail}</T> : null}
    </View>
  );
}

/** The words at the right of a fact. */
function Value({ text, danger }: { text: string; danger?: boolean }) {
  const { c } = useTheme();
  return <T style={[TYPE.secondary, st.value, { color: danger ? c['danger-text'] : c['ink-2'] }]} numberOfLines={1} ellipsizeMode="middle" cutOk>{text}</T>;
}

const st = StyleSheet.create({
  root: { gap: SPACE.sm, marginHorizontal: -SPACE.lg },
  err: { marginHorizontal: SPACE.lg + SPACE.lg },
  facts: { gap: PHONE_GRID.gap },
  group: { borderRadius: RADIUS.control, overflow: 'hidden' },
  rowLine: { height: HAIRLINE },
  fact: { minHeight: HIT + SPACE.xs, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: PHONE_GRID.gap, paddingHorizontal: PHONE_GRID.text - PHONE_GRID.edge, paddingVertical: SPACE.xs },
  name: { flexGrow: 1 },
  value: { flexShrink: 1, textAlign: 'right' },
  send: { paddingHorizontal: PHONE_GRID.text - PHONE_GRID.edge, paddingBottom: PHONE_GRID.gap },
  modeLine: { position: 'absolute', top: 0, left: SPACE.lg, right: SPACE.lg, height: HAIRLINE },
  factRow: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md, paddingVertical: SPACE.sm, paddingHorizontal: SPACE.lg },
  factText: { flex: 1 },
});
