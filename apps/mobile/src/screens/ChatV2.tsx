import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { File, Paths } from 'expo-file-system';
import { rpcReason, agentLineFor, bypassFlag, has, imagePreviewParams, lastSentByPerson, macNameOf, modelLabel, modelPickOf, phoneCard, repairReplays, type Connection, type OutPicture, type SessionImageParams } from '@idx/phone-core';
import { newClientId } from '@idx/protocol/client-id';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { compactModelName } from '@idx/protocol/model-search';
import type { ChatResult, Message, ModelInfo, Permission } from '@idx/protocol/schemas';
import { AGENT_CHOICE_LABEL, GLOSSARY, PHONE_CHAT_V2, PHONE_REMOTE, type PermissionModeId } from '@idx/protocol/config';
import { afterOpen, SEEN_ON_OPEN } from '../attention';
import { useChatLoad } from '../chatLoad';
import { AgentLine } from '../chat/AgentLine';
import { useBoxFocus } from '../chat/boxFocus';
import { ChatBar } from '../chat/ChatBar';
import { ChatBox } from '../chat/ChatBox';
import { ChatLookupCtx } from '../chat/ChatChip';
import { ChatLimit } from '../chat/ChatLimit';
import { ChatMenu } from '../chat/ChatMenu';
import { ChatThread } from '../chat/ChatThread';
import { FindSheet } from '../chat/FindSheet';
import { SettingsSheet, type DetailsPage } from '../chat/SettingsSheet';
import { useChatPr, useChatResult } from '../chat/ShipCard';
import { PictureCtx } from '../chat/ThreadPicture';
import { useToolOutputCaller } from '../chat/toolOutput';
import { stopHaptic } from '../haptic';
import { commandSheet, Toast } from '../kit';
import { loadSafety } from '../net';
import { PERF_ON, perfCount } from '../perfCount';
import { endReview, useReview } from '../review';
import { sendMessage, useSendNote } from '../sender';
import { useShotMenu } from '../shotFixture';
import { useSlidIn } from '../slidIn';
import { back, go, upsertSession, useApp } from '../store';
import { SPACE } from '../theme';
import { ConnectionLine, KeyboardRoom, Screen } from '../ui';
import { copyText, ReadingCtx, type ReadingActions } from './ChatParts';

export { elapsed, workingLine, workingParts } from '../chat/ChatRows';

/** Each account's own model list, asked once per connection: a name under the title, and the picker. */
const modelLists = new WeakMap<Connection, Map<string, ModelInfo[]>>();
const C = PHONE_CHAT_V2.copy;
const W = PHONE_CHAT.copy;
const CN = PHONE_NATIVE.chat;
const NO_MESSAGES: readonly Message[] = [];
const NO_PENDING: readonly Permission[] = [];
const words = (e: unknown): string => (e instanceof Error ? e.message : String(e));
/** With a request waiting, a window this low (an iPhone on its side) leaves only Back in the title row. */

/** One chat. Another chat is another screen: nothing of the last one (its scroll, its box, its errors) is carried over. */
export function ChatV2({ id, at, conn }: { id: string; /** A search hit: the message to open at. */ at?: { id: string; ts: number } | undefined; conn: Connection }) {
  return <ChatScreen key={`${id}:${at?.id ?? ''}`} id={id} at={at} conn={conn} />;
}

/**
 * Ticket 1899: the shell of the open chat: the title row, the sheets, Stop and the calls to the Mac. The messages (`ChatThread`) and the message box
 * (`ChatBox`) keep their own state, so a letter typed, a second passed or a word streamed never draws this again.
 */
function ChatScreen({ id, at, conn }: { id: string; at?: { id: string; ts: number } | undefined; conn: Connection }) {
  if (PERF_ON) perfCount.screen += 1;
  const insets = useSafeAreaInsets();
  const session = useApp((x) => x.sessions[id]);
  const project = useApp((x) => (session ? x.projects.find((p) => p.id === session.projectId)?.name : undefined));
  const pending = useApp((x) => x.chats[id]?.pending ?? NO_PENDING);
  const safety = useApp((x) => x.safety);
  const profiles = useApp((x) => x.profiles);
  const compat = useApp((x) => x.compat);
  const online = useApp((x) => x.conn === 'online');
  const link = useApp((x) => x.conn);
  const host = useApp((x) => x.hosts?.[0]);
  // A finished result keeps its mark while he looks at it (ticket 1904). A failed run's item goes when the chat is opened (ticket 1375).
  const doneAt = useApp((x) => x.attention.find((a) => a.sessionId === id && a.kind === 'done')?.since ?? null);
  const failedMark = useApp((x) => x.attention.some((a) => a.sessionId === id && SEEN_ON_OPEN.has(a.kind))) && doneAt === null;
  const slid = useSlidIn();
  // Ticket 1387: switched off on the Mac, or not installed there: one plain line instead of a send that fails.
  const agentLine = useMemo(() => agentLineFor(profiles, session?.profileId), [profiles, session?.profileId]);
  const load = useChatLoad(id, conn);
  useToolOutputCaller(conn);

  // IDX-942: "Working" (and Stop) only while the Mac can say so; offline the last known status is not shown as live.
  const working = online && session?.status === 'working';
  const failed = session?.status === 'error' && !working;
  useChatPr(conn, id, working, slid);
  const { result, loaded: resultRead } = useChatResult(conn, id, working);
  const first = pending[0];

  const [error, setError] = useState<string | null>(null);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [settings, setSettings] = useState<DetailsPage | null>(() => { const page = useShotMenu.getState().page; return page === 'limits' ? null : page; });

  const [finding, setFinding] = useState(false);
  const openFind = useCallback(() => { Keyboard.dismiss(); setFinding(true); }, []);

  // ---- What the Mac is asked while the chat is open ----------------------------------------------------------------------------
  const covered = useApp((x) => x.route.name === 'chat' && x.route.id !== id);
  useEffect(() => {
    if (!online || !failedMark || covered) return;
    void conn.call('attention.dismiss', { sessionId: id }).then(() => useApp.setState((x) => ({ attention: afterOpen(x.attention, id) })), () => undefined);
  }, [conn, id, online, failedMark, covered]);
  // ticket 1918: looking at a finished reply only clears its unread mark, here and on the Mac. It stays to review.
  const unseen = useApp((x) => x.attention.some((a) => a.sessionId === id && a.kind === 'done' && !a.seen));
  const marksSeen = compat !== null && has(compat, 'attention.seen');
  useEffect(() => {
    if (!online || !unseen || !marksSeen || covered) return;
    void conn.call('attention.seen', { sessionId: id }).catch(() => undefined);
  }, [conn, id, online, unseen, marksSeen, covered]);
  // An unread result in front is the one being judged, however it was opened: it stays in To review and the bar shows. Leaving the chat ends that.
  const [asResult] = useState(() => doneAt !== null && at === undefined);
  useEffect(() => {
    if (doneAt === null || covered) return;
    const { held } = useReview.getState();
    if (held?.sessionId !== id) useReview.setState({ held: { sessionId: id, at: doneAt }, pass: 0 });
    else if (held.at !== doneAt) useReview.setState({ held: { sessionId: id, at: doneAt } });
  }, [id, doneAt, covered]);
  useEffect(() => () => { if (useReview.getState().held?.sessionId === id) endReview(); }, [id]);
  // "Send now" on a waiting message that the agent keeps in its own line.
  const sendNote = useSendNote((x) => (x.note?.chatId === id ? x.note.text : null));
  useEffect(() => { if (sendNote) { setError(sendNote); useSendNote.setState({ note: null }); } }, [sendNote]);
  // IDX-1689: the CLI's own list for this chat's account (with the badges that mark a billed Cursor model).
  // Asked when "This chat" opens, or once the page stands when this account's names are not known yet (the model is under the title).
  const profileId = session?.profileId;
  const [modelRows, setModelRows] = useState<{ models: ModelInfo[]; loading: boolean } | undefined>(() => { const m = profileId ? modelLists.get(conn)?.get(profileId) : undefined; return m ? { models: m, loading: false } : undefined; });
  const askModels = settings !== null || (slid && modelRows === undefined);
  useEffect(() => {
    if (!online || !profileId || !askModels) return undefined;
    let live = true;
    void conn.call('account.models', { id: profileId }).then((r) => {
      const all = modelLists.get(conn) ?? new Map<string, ModelInfo[]>();
      modelLists.set(conn, all.set(profileId, r.models));
      if (live) setModelRows({ models: r.models, loading: false });
    }, () => { if (live) setModelRows((cur) => cur ?? { models: [], loading: false }); });
    return () => { live = false; };
  }, [conn, online, profileId, askModels]);
  // ---- Who answers --------------------------------------------------------------------------------------------------------------
  const kind = session?.kind;
  const who = kind ? (AGENT_CHOICE_LABEL as Partial<Record<string, string>>)[kind] : undefined;
  const names = useMemo(() => Object.fromEntries((modelRows?.models ?? []).map((m) => [m.value, m.displayName])), [modelRows]);
  const modelName = modelLabel(session?.model, names, who ? CN.modelDefault(who) : CN.modelFallback).full;
  const shownModel = session?.model ? modelName : undefined;

  // ---- Stop, send again ----------------------------------------------------------------------------------------------------------
  const [stopping, setStopping] = useState(false);
  useEffect(() => {
    if (!working) { setStopping(false); return undefined; }
    if (!stopping) return undefined;
    const t = setTimeout(() => setStopping(false), PHONE_CHAT.stoppingMaxMs);
    return () => clearTimeout(t);
  }, [working, stopping]);
  const stop = useCallback(() => {
    stopHaptic();
    setStopping(true);
    setError(null);
    void conn.call('session.interrupt', { id }).catch((e: unknown) => { setStopping(false); setError(words(e)); });
  }, [conn, id]);

  const [retrying, setRetrying] = useState(false);
  const retryBusy = useRef(false);
  /** The last message again, its pictures with it. When a picture cannot be read back nothing is sent: the agent would answer to half a message. */
  const retry = useCallback(() => {
    if (retryBusy.current) return;
    const last = lastSentByPerson(useApp.getState().chats[id]?.messages ?? []);
    if (!last) return;
    const text = last.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim();
    retryBusy.current = true;
    setRetrying(true);
    setError(null);
    void (async () => {
      try {
        const pictures: OutPicture[] = [];
        for (const p of imagePreviewParams(id, last)) {
          const got = await conn.call('session.image', p);
          const file = new File(Paths.cache, `again-${newClientId()}.jpg`);
          await file.write(got.data, { encoding: 'base64' });
          pictures.push({ uri: file.uri });
        }
        const r = sendMessage(id, { text, pictures, once: true });
        if (!r.ok && r.message) setError(r.message);
      } catch {
        setError(W.picturesGone);
      } finally {
        retryBusy.current = false;
        setRetrying(false);
      }
    })();
  }, [conn, id]);
  const askFix = useCallback(() => {
    const r = sendMessage(id, { text: C.askFixText, once: true });
    setError(r.ok ? null : r.message || null);
  }, [id]);

  // ---- This chat ------------------------------------------------------------------------------------------------------------------
  const openSettings = useCallback(() => setSettings('root'), []);
  // Ticket 2000: opened by a word under the message box. The keyboard goes down for the sheet and comes back when it closes.
  const fromBox = useRef(false);
  const chooseFromBox = useCallback((page: 'mode' | 'model') => { fromBox.current = true; Keyboard.dismiss(); setSettings(page); }, []);
  const closeSettings = () => {
    setSettings(null);
    setSheetError(null);
    if (fromBox.current) { fromBox.current = false; useBoxFocus.setState({ id }); }
  };
  // IDX-1689: change the model of a started chat. The Mac judges the pick (this chat's own list, never billed); its refusal is shown as written.
  const modelPick = modelPickOf(session, profiles, modelRows, compat !== null && has(compat, 'chat.model'));
  /** Ticket 2015: the choice on its way to the Mac. Its row turns at the tap; the check stays on what is in force until the Mac says so. */
  const [picking, setPicking] = useState<string | null>(null);
  /** Every pick is sent, in the order made (never dropped: it may be the switch to a stricter mode); the ring stays on the last one until all are answered. */
  const picks = useRef(0);
  const picked = () => { if ((picks.current -= 1) === 0) setPicking(null); };
  const setModel = async (model: string) => {
    picks.current += 1;
    setPicking(model);
    setSheetError(null);
    try { upsertSession(await conn.call('session.setModel', { id, model })); } catch (e) { setSheetError(e instanceof Error && e.message ? rpcReason(e.message).text : CN.modelPick.failed); }
    finally { picked(); }
  };
  const setMode = async (mode: PermissionModeId, confirmBypass: boolean) => {
    picks.current += 1;
    setPicking(mode);
    setSheetError(null);
    try {
      upsertSession(await conn.call('session.setMode', { id, mode, ...(confirmBypass ? bypassFlag(mode) : {}) }));
      void loadSafety(conn);
    } catch (e) {
      // IDX-1185: the host's refusal (for example "Change to Bypass on the Mac") is the message. A failure with no words stays generic.
      setSheetError(e instanceof Error && e.message ? rpcReason(e.message).text : C.settingsFailed);
    } finally {
      picked();
    }
  };
  const summaryId = result?.summaryId && result.files.diff ? result.summaryId : null;
  const card = result ? phoneCard(result) : null;
  const changesLine = summaryId && card ? { text: W.changesValue(result!.files.count, card.add, card.del), onPress: () => go({ name: 'changes', id, summaryId }) } : undefined;

  // ---- Reading ----------------------------------------------------------------------------------------------------------------------
  const pictureCtx = useMemo(() => ({ sessionId: id, call: (p: SessionImageParams) => conn.call('session.image', p) }), [conn, id]);
  // IDX-1884: a chip for a chat this phone's list does not hold asks the Mac once (archived chats too).
  const chatLookup = useMemo(() => ({ key: conn, all: () => conn.call('session.list', { includeArchived: true }) }), [conn]);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  useEffect(() => {
    if (!note) return undefined;
    const t = setTimeout(() => setNote(null), PHONE_CHAT.noteMs);
    return () => clearTimeout(t);
  }, [note]);
  // A tap on a file path in an answer: its two commands, as the system draws them.
  const turn = useRef<{ result: ChatResult | null; summaryId: string | null }>({ result, summaryId });
  turn.current = { result, summaryId };
  const diffs = compat !== null && has(compat, 'results.v1');
  const reading = useMemo<ReadingActions>(() => ({
    ...(diffs ? { turnChanges: (messageId: string) => go({ name: 'changes', id, summaryId: messageId }) } : {}),
    linkFailed: () => setNote({ text: W.linkFailed, bad: true }),
    path: (path) => {
      const { result: last, summaryId: summary } = turn.current;
      commandSheet(path, [
        { id: 'path-copy', title: W.copyPath, onPress: () => { void copyText(path).then(() => setNote({ text: W.pathCopied, bad: false }), () => setNote({ text: W.copyFailed, bad: true })); } },
        ...(summary && changed(last, path) ? [{ id: 'path-change', title: W.seeChange, onPress: () => go({ name: 'changes', id, summaryId: summary }) }] : []),
      ]);
    },
  }), [id, diffs]);

  // A chat the phone's list does not hold yet has no name to show; one it holds without a name is a new chat.
  const title = session ? session.title || GLOSSARY.newChat : '';
  // Ticket 2000: which Mac this chat runs on, and whether it is there, in words.
  const macName = macNameOf(host) ?? PHONE_NATIVE.mac.fallbackName;
  // Ticket 2020: an unreachable or removed Mac is said once, by the line under this row; here it keeps its name and a grey dot.
  // ticket 2024: the Mac's name says something only when it is not there, or this phone knows more than one.
  const manyMacs = useApp((x) => (x.hosts?.length ?? 0) > 1);
  const mac = session && (!online || manyMacs) ? { words: link === 'offline' || link === 'unpaired' ? macName : W.mac[link](macName), online } : undefined;
  const retryLink = useCallback(() => conn.retryNow(), [conn]);
  return (
    <Screen testID="screen-chat" edges={['top', 'left', 'right']}>
      <View>
        <ChatBar title={title} agent={session?.kind} project={project} mac={mac} onBack={back} onTitle={openSettings} limit={<ChatLimit conn={conn} online={online} session={session} />} more={<ChatMenu id={id} conn={conn} online={online} onNote={setNote} onStopError={setError} onFind={openFind} />} />
        <ConnectionLine onRetry={retryLink} />
      </View>
      <PictureCtx.Provider value={pictureCtx}><ChatLookupCtx.Provider value={chatLookup}><ReadingCtx.Provider value={reading}>
        <KeyboardRoom rest={Math.max(insets.bottom - SPACE.sm, 0)}>
          <ChatThread id={id} at={at} conn={conn} load={load} online={online} working={working} stopping={stopping} failed={failed} retrying={retrying} onRetry={retry} onAskFix={askFix} onStop={stop}
            first={first} more={pending.length - 1} result={result} resultRead={resultRead} asResult={asResult} settled={slid} onError={setError} boxless={!!agentLine}
            over={note ? <View style={st.note} pointerEvents="none"><Toast note={note.text} variant={note.bad ? 'error' : 'info'} testID="chat-note" /></View> : undefined} />
          <View style={st.foot}>
            {agentLine ? <AgentLine line={agentLine.line} state={agentLine.state} />
              : <ChatBox id={id} conn={conn} kind={kind} online={online} working={working} error={error} onError={setError}
                mode={session ? session.permissionMode ?? PHONE_REMOTE.defaultMode : undefined} asked={first !== undefined} model={compactModelName(shownModel ?? CN.modelFallback, PHONE_CHAT_V2.modelChipChars)} onChoose={chooseFromBox} />}
          </View>
        </KeyboardRoom>
      </ReadingCtx.Provider></ChatLookupCtx.Provider></PictureCtx.Provider>
      <FindSheet id={id} visible={finding} onClose={() => setFinding(false)} load={load} online={online} />
      <SettingsSheet conn={conn} online={online} visible={settings !== null} page={settings ?? 'root'} onClose={closeSettings} session={session} safety={safety} changes={changesLine}
        modelName={modelName} models={modelPick.kind === 'menu' ? modelPick.rows.map((r) => ({ id: r.id, label: r.label })) : []}
        /* IDX-1689: a picker only where the Mac would accept the pick (its own list, not billed, not a terminal or Antigravity chat, a Mac that has the call); otherwise the model is text. */
        {...(modelPick.kind === 'menu' ? { onModel: (m: string) => void setModel(m) } : {})}
        onMode={(m, ok) => void setMode(m, ok)} picking={picking} error={sheetError} />
    </Screen>
  );
}

/** The last turn changed this file. The agent writes a path whole, from the project, or with a line number behind it. */
function changed(result: ChatResult | null, path: string): boolean {
  const p = path.replace(/(:\d+)+$/, '').replace(/^\.\//, '');
  return !!result?.files.list.some((f) => f.path === p || f.path.endsWith(`/${p}`) || p.endsWith(`/${f.path}`));
}

const st = StyleSheet.create({
  foot: { paddingBottom: SPACE.sm },
  /** Over the end of the thread, above the message box. */
  note: { position: 'absolute', left: SPACE.sm, right: SPACE.sm, bottom: SPACE.sm },
});
