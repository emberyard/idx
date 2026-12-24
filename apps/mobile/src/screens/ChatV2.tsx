import { createContext, useContext, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { reportMeasure } from '../truncation';
import { memo } from 'react';
import { PERF_ON, perfCount } from '../perfCount';
import { Animated, AppState, FlatList, Keyboard, KeyboardAvoidingView, Platform, RefreshControl, Share, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { File, Paths } from 'expo-file-system';
import { agentLineFor, commentRef, foldLabel, isReachabilityError, rpcReason, repairReplays, modelLabel, phoneCard, stepTitle, sticksToEnd, stepTitleNow, threadItems, toolCardsOf, pxFromEnd, type Connection, type RowPiece, type ThreadItem, type ToolCardData } from '@idx/phone-core';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import type { ModelInfo } from '@idx/protocol/schemas';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { limitWhenLabel } from '@idx/protocol/config-limit-continue';
import { AGENT_CHOICE_LABEL, GLOSSARY, PHONE_CHAT_V2, PHONE_REMOTE, PERMISSION_MODES, SENDING, UNITS, type PermissionModeId } from '@idx/protocol/config';
import { Approval } from '../chat/Approval';
import { Composer } from '../chat/Composer';
import { AgentLine } from '../chat/AgentLine';
import { decisionScroll } from './decisionScroll';
import { NextWaiting } from '../chat/NextWaiting';
import { RpcNote } from '../chat/RpcNote';
import { ShipCard, useChatPr, useChatResult } from '../chat/ShipCard';
import { SettingsSheet, type DetailsPage } from '../chat/SettingsSheet';
import { useShotFocus, useShotMenu } from '../shotFixture';
import { ToolCard } from '../chat/ToolCard';
import { useToolOutputCaller } from '../chat/toolOutput';
import { VoiceMic, VoiceNotice, VoiceRow } from '../chat/VoiceNote';
import { loadSpeech, sendStraightAway, useMacVoice, useVoiceNote } from '../chat/voice';
import { joinVoiceText } from '@idx/protocol/config-voice';
import { alreadyDelivered, bypassFlag, freshReadAccount, has, modelPickOf, phoneTooLong, voiceStatusWords, type SessionImageParams } from '@idx/phone-core';
import { ChatMenu, type ChatMenuOpen } from '../chat/ChatMenu';
import { ReplyPin } from '../chat/ReplyPin';
import { loadChat, loadSafety, loadUsage } from '../net';
import { sendHaptic } from '../haptic';
import { afterOpen, SEEN_ON_OPEN } from '../attention';
import { back, go, upsertSession, useApp } from '../store';
import { HIT, MOTION, SPACE, TYPE, useReduceMotion, useTheme } from '../theme';
import { ConnectionLine, Screen, s, statusWord, useKeyboardUp } from '../ui';
import { BrandMark, isBrandIcon } from '../BrandMark';
import { providerMarkFor } from '../ProviderMark';
import { AttachSheet, AttachStrip } from '../chat/AttachParts';
import { PictureCtx, ThreadPicture } from '../chat/ThreadPicture';
import { ChatLookupCtx } from '../chat/ChatChip';
import { agentReadsImages, ATTACH, pickers, useAttachments } from '../chat/attach';
import { BarIcon, Bubble, Icon, Button, ContextMenu, JumpButton, NavBar, Press, StepRow, T, TextButton, WorkLine, EnterFade } from '../kit';
import { Prose, copyText } from './ChatParts';
import { phoneOutbox, phoneSendIds } from '../outbox';

const A = PHONE_REMOTE.app;
const C = PHONE_CHAT_V2.copy;
const CN = PHONE_NATIVE.chat;
export { phoneOutbox };

/** How long a running turn has gone, the same shape as the phone web line: 42s, 4m 07s, 16m, 1h 05m. */
export function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 10) return `${m}m ${String(s % 60).padStart(2, '0')}s`;
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${String(m % 60).padStart(2, '0')}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

/** IDX-1185 PH-40: the live line. The running step in present tense, then how long this turn has run. */
export function workingParts(messages: readonly { role: string; ts: number }[], cards: readonly ToolCardData[], now: number): { step: string; age: string | null } {
  const since = [...messages].reverse().find((m) => m.role === 'user' && !(m as { queued?: boolean }).queued)?.ts ?? null;
  // Present tense, and only a step that really is running: a finished step must not stand in as the live one.
  const running = cards.filter((c) => c.state === 'running');
  const card = running[running.length - 1];
  // Several steps at once (parallel reads) say how many; the list is one tap away.
  const step = running.length > 1 ? C.runningMany(running.length) : card ? stepTitleNow(card.name, card.input) : null;
  const age = since !== null && now - since >= UNITS.secondMs ? elapsed(now - since) : null;
  return { step: step ?? PHONE_REMOTE.app.working, age };
}

export function workingLine(messages: readonly { role: string; ts: number }[], cards: readonly ToolCardData[], now: number): string {
  const { step, age } = workingParts(messages, cards, now);
  return [step, age].filter(Boolean).join(' \u00b7 ');
}

/**
 * Tool cards, a decision in the thread (never over it), model and mode chips,
 * Stop in place of Send while it works. The thread stays where the reader is, folds finished tool steps, and virtualises long chats.
 */
export function ChatV2({ id, conn }: { id: string; conn: Connection }) {
  if (PERF_ON) perfCount.screen += 1;
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const keyboardUp = useKeyboardUp();
  const session = useApp((x) => x.sessions[id]);
  const project = useApp((x) => (session ? x.projects.find((p) => p.id === session.projectId) : undefined));
  const chat = useApp((x) => x.chats[id]);
  const safety = useApp((x) => x.safety);
  // Ticket 1387: switched off on the Mac, or not installed there: one plain line instead of a send that fails.
  const appProfiles = useApp((x) => x.profiles);
  const agentLine = useMemo(() => agentLineFor(appProfiles, session?.profileId), [appProfiles, session?.profileId]);
  const online = useApp((x) => x.conn === 'online');
  // A New reply mark or a failed run's item: opening the chat clears it (ticket 1375: a failed run then sits in Recent, marked Failed).
  const unread = useApp((x) => x.attention.some((a) => a.sessionId === id && SEEN_ON_OPEN.has(a.kind)));
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const attach = useAttachments({ call: (m, p) => conn.call(m, { ...p, deviceId: 'self' }), sessionId: id });
  const [attachOpen, setAttachOpen] = useState(false);
  useToolOutputCaller(conn);
  const pictureCtx = useMemo(() => ({ sessionId: id, call: (p: SessionImageParams) => conn.call('session.image', p) }), [conn, id]);
  // IDX-1884: a chip for a chat this phone's list does not hold asks the Mac once (archived chats too).
  const chatLookup = useMemo(() => ({ key: conn, all: () => conn.call('session.list', { includeArchived: true }) }), [conn]);
  const [settings, setSettings] = useState<DetailsPage | null>(() => (useShotMenu.getState().modeSheet ? 'mode' : useShotMenu.getState().page));
  // ticket 1530: opening the chat sheet asks the Mac for ONE fresh read of this chat's Claude account when its figures are old.
  const sheetOpen = settings !== null;
  useEffect(() => {
    if (!sheetOpen || !online) return;
    const st = useApp.getState();
    const account = freshReadAccount(st.sessions[id], st.profiles, st.accountUsage, has(st.compat, 'usage.fresh') && st.compat !== null);
    if (!account) return;
    void conn.call('usage.recheck', { accountId: account, reason: 'details' }).then(() => loadUsage(conn)).catch(() => undefined);
  }, [sheetOpen, online, conn, id]);
  const [scrolled, setScrolled] = useState(false);
  const [menu, setMenu] = useState<ChatMenuOpen>(null);
  // IDX-1592: the person is typing in the message box (so a waiting request is pinned above it while the keyboard is up).
  const [typing, setTyping] = useState(false);
  const win = useWindowDimensions();
  const shotFocus = useShotFocus((x) => x.focus);
  // Bumped on every (re)connect so a queued line is tried again even when the store already reads online.
  const [reconnects, setReconnects] = useState(0);
  const [queued, setQueued] = useState<readonly string[]>(() => phoneOutbox.replay(id));
  const [refreshing, setRefreshing] = useState(false);
  const [dropping, setDropping] = useState(false);
  const remember = (t: string): boolean => { const kept = phoneOutbox.enqueue(id, t); setQueued(phoneOutbox.replay(id)); return kept; };
  useEffect(() => { setQueued(phoneOutbox.replay(id)); }, [id]);
  const [names, setNames] = useState<Record<string, string>>({});
  // IDX-1689: the CLI's own list for this chat's account (with the badges that mark a billed Cursor model).
  const [modelRows, setModelRows] = useState<{ models: ModelInfo[]; loading: boolean } | undefined>(undefined);
  const macCompat = useApp((x) => x.compat);
  const [showJump, setShowJump] = useState(false);
  const stick = useRef(true);
  // A tall footer (wrapped decisions) grows after the first paint. An onScroll
  // at offset 0 must not unpin before the user has dragged, or scroll-to-end never runs.
  const dragged = useRef(false);
  // IDX-1690: true while a finger drags the thread or its glide runs. The list grows as it builds rows above while the reader scrolls up;
  // a follow-to-end then would yank them back down, so nothing scrolls the thread while it is in the reader's hands.
  const handling = useRef(false);
  const flushing = useRef(false);
  // A send cut by a drop may have reached the Mac first: remember what and when, so the reconnect checks before it sends the line again.
  const maybeSent = useRef<{ text: string; at: number } | null>(null);
  const list = useRef<FlatList<ThreadItem>>(null);
  // IDX-1343: the list's own scrollToEnd uses its cached content length, which misses a footer that grew after it was counted (the decision
  // card's row below it): measured 48 pt short on the simulator, so the end of the thread sat under the message box. The native scroll view
  // scrolls to its real content end.
  const toEnd = useCallback((animated: boolean) => {
    const native = list.current?.getNativeScrollRef() as { scrollToEnd?: (o: { animated: boolean }) => void } | null | undefined;
    if (native?.scrollToEnd) native.scrollToEnd({ animated });
    else list.current?.scrollToEnd({ animated });
  }, []);
  // IDX-1343 (pictures build only): with the thread at its end, how far the decision card's bottom sits above the message box.
  const cardRef = useRef<React.ComponentRef<typeof View>>(null);
  const composerRef = useRef<React.ComponentRef<typeof View>>(null);
  const gapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const endGap = useRef(0);
  const measureCardGap = useCallback(() => {
    if (process.env.EXPO_PUBLIC_PHONE_SHOTS !== '1') return;
    if (gapTimer.current) clearTimeout(gapTimer.current);
    gapTimer.current = setTimeout(() => {
      // Measures where the thread itself settled (no scroll of its own), so the number is the real one.
      gapTimer.current = setTimeout(() => {
        cardRef.current?.measureInWindow((_x, cy, _w, ch) => {
          composerRef.current?.measureInWindow((_x2, ty) => { reportMeasure('cardToComposer', ty - (cy + ch - SPACE.sm)); reportMeasure('threadLeftBelow', endGap.current); });
        });
      }, 400);
    }, 600);
  }, []);
  useEffect(() => () => { if (gapTimer.current) clearTimeout(gapTimer.current); }, []);
  // One pending follow at a time (a frame after the last layout), cleared on the next follow and on unmount.
  const followFrame = useRef<ReturnType<typeof requestAnimationFrame> | null>(null);
  useEffect(() => { dragged.current = false; stick.current = true; }, [id]);
  useEffect(() => () => { if (followFrame.current !== null) cancelAnimationFrame(followFrame.current); }, []);

  useEffect(() => {
    if (!online) return;
    void loadChat(conn, id).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [conn, id, online]);
  // IDX-1592: a reconnect (the socket replaced while the app was away) and the app coming to the front both reload this chat, because events
  // were missed in between. `loadChat` merges, so a message that arrived during the load stays and none shows twice.
  useEffect(() => {
    const again = () => { void loadChat(conn, id).catch(() => undefined); setReconnects((n) => n + 1); };
    const off = conn.onOnline?.(again) ?? (() => undefined);
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active' && useApp.getState().conn === 'online') again(); });
    return () => { off(); sub.remove(); };
  }, [conn, id]);
  useEffect(() => {
    if (!online || !unread) return;
    void conn.call('attention.dismiss', { sessionId: id }).then(() => useApp.setState((s) => ({ attention: afterOpen(s.attention, id) })), () => undefined);
  }, [conn, id, online, unread]);
  useEffect(() => {
    const profileId = session?.profileId;
    if (!online || !profileId) return;
    let live = true;
    void conn.call('account.models', { id: profileId }).then((r) => {
      if (!live) return;
      const next: Record<string, string> = {};
      for (const m of r.models) next[m.value] = m.displayName;
      setNames(next);
      setModelRows({ models: r.models, loading: false });
    }, () => { if (live) setModelRows({ models: [], loading: false }); });
    return () => { live = false; };
  }, [conn, online, session?.profileId]);

  // Replayed rows shown once, as in the window. Memoised on the store's message list: a new array on every render rebuilt the cards, the thread items
  // and the list data on every re-render (a scroll that flips the jump button included), which stalled scrolling on long chats.
  const rawMessages = chat?.messages;
  const messages = useMemo(() => repairReplays(rawMessages ?? []).messages, [rawMessages]);
  const cards = useMemo(() => toolCardsOf(messages), [messages]);
  const cardList = useMemo(() => [...cards.values()], [cards]);
  // Stable between renders unless a stream really changed, so the rows below are not rebuilt on every unrelated state change.
  const streamed = chat?.streaming;
  const streaming = useMemo(() => Object.values(streamed ?? {}).filter((t) => t.trim()), [streamed]);
  // IDX-942: "Working" (and its spinner and Stop) only while the Mac can say so; offline the last known status is not shown as live.
  const working = online && session?.status === 'working';
  // The running step is the live line's (present tense, spinner); the thread holds only steps that finished or failed, so no step shows twice.
  const threadCards = useMemo(() => (working ? new Map([...cards].filter(([, card]) => card.state !== 'running')) : cards), [cards, working]);
  const items = useMemo(() => threadItems(messages, threadCards, streaming, !!working), [messages, threadCards, streaming, working]);
  const pending = chat?.pending ?? [];
  const first = pending[0];
  // IDX-1592 (as the web phone app): on its side with a request waiting, the title row shrinks to Back only so the request keeps the room. Back returns once it is answered.
  const landscapeAsking = win.width > win.height && win.height <= 500 && !!first;
  // IDX-1592: replying in the message box with the keyboard up: the request's words (and Deny / Allow where one tap is safe) move above the box.
  const pinned = keyboardUp && typing && !!first;
  // A request was waiting in this chat while it was open: once it is answered, "next waiting" may show.
  const answeredHere = useRef(false);
  if (first) answeredHere.current = true;
  useChatPr(conn, id, !!working);
  const result = useChatResult(conn, id, !!working);
  const offline = !online;
  const who = session?.kind ? (AGENT_CHOICE_LABEL as Partial<Record<string, string>>)[session.kind] : undefined;
  // While a turn runs, the header says what it is doing now and for how long (ticking each second), so the state reads at a glance from the top.
  const nowTick = useTicker(!!working);
  const liveSub = useMemo(() => {
    if (!working) return undefined;
    const { step, age } = workingParts(messages, cardList, nowTick);
    return [step, age].filter(Boolean).join(' \u00b7 ');
  }, [working, messages, cardList, nowTick]);
  const label = modelLabel(session?.model, names, who ? CN.modelDefault(who) : CN.modelFallback);

  // A decision that arrives sits at the end of the thread: bring it into view.
  // The card is the last thing in the thread. When all of it fits, the end shows it; when it does not, its TOP is shown (risk, title, question), never the files card or only its buttons.
  const firstId = first?.id;
  const box = useRef({ contentH: 0, viewH: 0, footerH: 0, cardY: 0, cardH: 0 });
  const shownFor = useRef<string | undefined>(undefined);
  const showDecision = useCallback(() => {
    const b = box.current;
    if (!firstIdRef.current || !b.cardH || !b.viewH) return;
    const to = decisionScroll({ ...b, padBottom: SPACE.lg, margin: SPACE.md });
    stick.current = to.kind === 'end';
    if (to.kind === 'end') toEnd(false);
    else list.current?.scrollToOffset({ offset: to.y, animated: false });
    shownFor.current = firstIdRef.current;
  }, []);
  const firstIdRef = useRef<string | undefined>(firstId);
  firstIdRef.current = firstId;
  useEffect(() => {
    if (!firstId) { shownFor.current = undefined; return undefined; }
    stick.current = true;
    const t = setTimeout(showDecision, 120);
    return () => clearTimeout(t);
  }, [firstId, showDecision]);

  const followIfStuck = useCallback(() => {
    if (firstIdRef.current && shownFor.current !== firstIdRef.current) { showDecision(); return; }
    if (handling.current) return;
    if (stick.current) {
      toEnd(false);
      // The decision rows measure their width after the first paint and grow the footer. Every growth fires this again;
      // one more scroll a frame after the last layout lands on the true end.
      if (followFrame.current !== null) cancelAnimationFrame(followFrame.current);
      followFrame.current = requestAnimationFrame(() => { followFrame.current = null; if (stick.current && !handling.current) toEnd(false); });
    } else setShowJump(true);
  }, [showDecision]);

  const submit = async (t: string, ids: readonly string[] = []) => {
    // IDX-1529: too long for the phone is said in words, not as the Mac's schema refusal.
    const tooLong = phoneTooLong(t);
    if (tooLong) { setError(tooLong); return false; }
    setSending(true);
    setError(null);
    const sentAt = Date.now();
    // ticket 1874: the same id for every try of this message, so the Mac takes it once even when the first answer was lost.
    const clientId = phoneSendIds.idFor(id, t);
    try {
      await conn.call('session.send', { id, input: { text: t, clientId, ...(ids.length > 0 ? { attachments: [...ids] } : {}) } });
      phoneSendIds.done(id, t);
      phoneOutbox.clearFailed(id);
      return true;
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      if (isReachabilityError(raw)) {
        if (online) maybeSent.current = { text: t, at: sentAt };
        // ticket 1874: an id lives only while its message waits here to go again. A picture alone is never queued: its id must not name the next one.
        if (!remember(t)) phoneSendIds.done(id, t);
      }
      else { phoneSendIds.done(id, t); setError(raw); phoneOutbox.markFailed(id); }
      return false;
    } finally {
      setSending(false);
    }
  };
  const send = async () => {
    const t = text.trim();
    const ids = attach.ids;
    if ((!t && ids.length === 0) || sending || attach.busy || agentLine) return;
    sendHaptic();
    if (!online) {
      // A picture cannot wait in the outbox: it is on the Mac only once it has been put there.
      if (ids.length > 0) { attach.setNotice(CN.picturesOffline); return; }
      remember(t);
      setText('');
      return;
    }
    if (await submit(t, ids)) { setText(''); attach.clear(); }
  };
  /** IDX-1828 N12: take a queued message back from the Mac. Only a confirmed take-back counts: `cancelled: false` means the agent already read it, so the row stays. */
  const dropQueued = async (messageId: string): Promise<boolean> => {
    if (dropping) return false;
    setDropping(true);
    setError(null);
    try {
      const r = await conn.call('session.cancelQueued', { id, messageId }) as { cancelled?: boolean } | undefined;
      if (r?.cancelled !== true) { setError(PHONE_WEB.copy.alreadySent); return false; }
      // Gone from the Mac: drop the row here at once (the store row would otherwise wait for the next refresh).
      void loadChat(conn, id).catch(() => undefined);
      return true;
    } catch {
      setError(PHONE_WEB.copy.queueChangeFailed);
      return false;
    } finally {
      setDropping(false);
    }
  };
  // ticket 1878: a paused message stays in its place with Resume, Edit and Remove.
  const pausedRows = items.flatMap((item) => (item.kind === 'user' && item.paused ? [item] : []));
  const resumePaused = async (keys: readonly string[]) => {
    if (dropping) return;
    setDropping(true);
    setError(null);
    try {
      for (const key of keys) {
        const m = messages.find((x) => x.id === key);
        if (!m || m.parts.some((p) => p.type === 'image')) return;
        const text = m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim();
        const input = { text, resume: true, ...(m.clientId ? { clientId: m.clientId } : {}) };
        await conn.call('session.send', { id, input: input as { text: string } });
      }
      void loadChat(conn, id).catch(() => undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setDropping(false);
    }
  };
  const pickLibrary = async () => {
    try { const got = await pickers.current.library(ATTACH.max - attach.items.length); if (got.length > 0) void attach.add(got); } catch (e) { attach.setNotice(rpcReason(e instanceof Error ? e.message : String(e)).text); }
  };
  const pickCamera = async () => {
    try { const got = await pickers.current.camera(); if (got) void attach.add([got]); } catch (e) { attach.setNotice(rpcReason(e instanceof Error ? e.message : String(e)).text); }
  };
  // A queued line stays first in the outbox until the Mac took it or refused it: a send cut by a drop (or the app being closed)
  // is still there to send next time, in its place, never moved behind later lines and never lost.
  useEffect(() => {
    if (!online || queued.length === 0 || flushing.current) return;
    const sessionId = id;
    const next = phoneOutbox.replay(sessionId)[0];
    if (next === undefined) return;
    flushing.current = true;
    setSending(true);
    setError(null);
    const cut = maybeSent.current?.text === next ? maybeSent.current : null;
    // A line whose send was cut: look at the chat first. Delivered = done. Cannot look = still unknown, so it stays queued (a second copy is worse than a short wait).
    const delivered: Promise<'yes' | 'no' | 'unknown'> = cut ? loadChat(conn, sessionId).then(() => (alreadyDelivered(useApp.getState().chats[sessionId]?.messages ?? [], next, cut.at) ? 'yes' : 'no'), () => 'unknown') : Promise.resolve('no');
    void delivered.then((done) => (done === 'yes' ? Promise.resolve(null) : done === 'unknown' ? Promise.resolve('offline') : conn.call('session.send', { id: sessionId, input: { text: next, clientId: phoneSendIds.idFor(sessionId, next) } }).then(
      () => { phoneOutbox.clearFailed(sessionId); return null; },
      (e: unknown) => (e instanceof Error ? e.message : String(e)),
    )
    )).then((raw) => {
      if (raw !== null && isReachabilityError(raw)) return; // still offline: it stays first and the next reconnect sends it
      phoneSendIds.done(sessionId, next);
      if (phoneOutbox.replay(sessionId)[0] === next) phoneOutbox.shift(sessionId);
      maybeSent.current = null;
      if (raw !== null) { setError(raw); phoneOutbox.markFailed(sessionId); }
      setQueued(phoneOutbox.replay(sessionId));
    }).finally(() => { flushing.current = false; setSending(false); });
    // the queue length, the chat and being online are the triggers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online, queued.length, id, reconnects]);
  // A failed run: the plain sentence is on the failed step above; here are the two ways on.
  const failed = session?.status === 'error' && !working;
  const retry = () => {
    const last = [...messages].reverse().find((x) => x.role === 'user' && !x.queued);
    const lastText = last?.parts.map((p) => (p.type === 'text' ? p.text : '')).join('\n').trim();
    if (lastText) void submit(lastText);
  };
  const askFix = () => { void submit(C.askFixText); };
  // IDX-1247: voice notes. Apple's speech on this iPhone first; the Mac turns the recording into text when the iPhone could not.
  const speech = useMemo(() => loadSpeech(), []);
  const macVoice = useMacVoice(() => conn.call('voice.status', {}));
  const voice = useVoiceNote({
    speech,
    call: (m, p, opts) => conn.call(m, p, opts),
    macReady: async () => {
      const r = await conn.call('voice.status', {});
      return r.ready ? { ready: true } : { ready: false, message: voiceStatusWords(r.reason) };
    },
    onText: (said) => {
      if (sendStraightAway() && !text.trim() && !offline && !sending) { void submit(said).then((ok) => { if (!ok) setText(said); }); return; }
      setText((cur) => joinVoiceText(cur, said));
    },
  });
  const stop = () => { void conn.call('session.interrupt', { id }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))); };
  // IDX-1689: change the model of a started chat. The Mac judges the pick (this chat's own list, never billed); its refusal is shown as written.
  const modelPick = modelPickOf(session, appProfiles, modelRows, macCompat !== null && has(macCompat, 'chat.model'));
  const setModel = async (model: string) => {
    setSheetError(null);
    try {
      upsertSession(await conn.call('session.setModel', { id, model }));
    } catch (e) {
      setSheetError(e instanceof Error && e.message ? e.message : PHONE_NATIVE.chat.modelPick.failed);
    }
  };
  const setMode = async (mode: PermissionModeId, confirmBypass: boolean) => {
    setSheetError(null);
    try {
      upsertSession(await conn.call('session.setMode', { id, mode, ...(confirmBypass ? bypassFlag(mode) : {}) }));
      void loadSafety(conn);
    } catch (e) {
      // IDX-1185: the host's refusal (for example "Change to Bypass on the Mac") is the message. A failure with no words stays generic.
      setSheetError(e instanceof Error && e.message ? e.message : C.settingsFailed);
    }
  };

  const mode = PERMISSION_MODES.find((m) => m.id === (session?.permissionMode ?? PHONE_REMOTE.defaultMode)) ?? PERMISSION_MODES.find((m) => m.id === PHONE_REMOTE.defaultMode);
  // A mode this app does not know (a newer Mac) still gets a word on the chip, never an empty capsule.
  const modeLabel = mode?.label ?? CN.modeFallback;
  const sendEnabled = (!!text.trim() || attach.ids.length > 0) && !sending && !attach.busy;
  // The thread: queued messages are drawn in the footer, the live step too, so neither is a list row.
  const listItems = useMemo(() => items.filter((item) => item.kind !== 'working' && !(item.kind === 'user' && item.queued && !item.paused)), [items]);
  // Only the newest answer carries the changes line of the last turn (the card below says it once); older turns keep their plain note.
  const lastAgentKey = useMemo(() => [...listItems].reverse().find((item) => item.kind === 'agent')?.key ?? null, [listItems]);
  // The files card under the thread opens with its own head row unless the newest answer already says what changed in its work line.
  const lastChanged = useMemo(() => { const last = listItems.find((item) => item.key === lastAgentKey); return last?.kind === 'agent' && last.pieces.some((p) => p.kind === 'note' && p.text.startsWith(CHANGED_WORD)); }, [listItems, lastAgentKey]);
  // Rows already in the chat when it opens (and history loaded above them) mount at rest; only rows that arrive while it is open fade in.
  const atOpen = useRef<Set<string> | null>(null);
  if (atOpen.current === null && listItems.length > 0) atOpen.current = new Set(listItems.map((x) => x.key));
  const renderRow = (item: ThreadItem) => <ThreadRow item={item} fresh={atOpen.current !== null && !atOpen.current.has(item.key)} />;
  const renderItem = ({ item }: { item: ThreadItem }) => {
    if (item.kind !== 'user' || !item.paused) return renderRow(item);
    const pictures = (item.pictures?.length ?? 0) + (item.files?.length ?? 0) > 0;
    return (
      <View testID={`paused-${item.key}`}>
        {renderRow(item)}
        <T style={[TYPE.meta, { color: c['ink-3'] }]}>{item.paused.resumeAt !== undefined ? SENDING.paused.sendsAt(limitWhenLabel(item.paused.resumeAt)) : SENDING.paused.label}</T>
        {pictures ? <T style={[TYPE.meta, { color: c['ink-3'] }]}>{SENDING.paused.picturesOnMac}</T> : null}
        <View style={st.queueActions}>
          {pictures ? null : <TextButton inline label={SENDING.paused.resume} disabled={dropping || !online} onPress={() => { void resumePaused([item.key]); }} testID={`paused-resume-${item.key}`} />}
          {!pictures && pausedRows.length > 1 && pausedRows.at(-1)?.key === item.key ? <TextButton inline label={SENDING.paused.resumeAll} disabled={dropping || !online} onPress={() => { void resumePaused(pausedRows.map((r) => r.key)); }} testID="paused-resume-all" /> : null}
          {pictures ? null : <TextButton inline label={SENDING.paused.edit} disabled={dropping || !online} onPress={() => { void dropQueued(item.key).then((ok) => { if (ok) setText((cur) => (cur.trim() ? `${cur.trimEnd()}\n${item.text}` : item.text)); }); }} testID={`paused-edit-${item.key}`} />}
          <TextButton inline label={SENDING.paused.remove} disabled={dropping || !online} onPress={() => { void dropQueued(item.key); }} testID={`paused-remove-${item.key}`} />
        </View>
      </View>
    );
  };
  const summaryId = result?.summaryId && result.files.diff ? result.summaryId : null;
  const card = result ? phoneCard(result) : null;
  const changesLine = summaryId && card ? { text: `${card.head} \u00b7 +${card.add} \u2212${card.del}`, onPress: () => go({ name: 'changes', id, summaryId }) } : undefined;
  // ONE line above the text: the voice problem first, then a failed send, then offline.
  const notice = voice.st.phase === 'error' || (voice.st.phase === 'idle' && voice.st.wrote) ? <VoiceNotice v={voice} />
    : error ? <RpcNote raw={error} />
    : offline ? <T style={[TYPE.meta, { color: c['ink-2'] }]} testID="offline-reason">{queued.length > 0 ? CN.queued(queued.length) : CN.offline}</T>
    : null;

  return (
    <Screen testID="screen-chat" edges={['top', 'left', 'right']}>
      <View>
        {/* IDX-1113 look pass, ticket 1375: Back (to the Inbox) at the left, the title with the project under it, and at the right one glass capsule: the agent's mark and the ⋯ that opens "This chat". */}
        <NavBar title={landscapeAsking ? '' : session?.title || GLOSSARY.newChat} titleLines={2} subtitle={landscapeAsking ? undefined : working ? liveSub : project?.name || undefined} onBack={back} backLabel={A.back} scrolled={scrolled}
          right={landscapeAsking ? undefined : <Press onPress={() => setMenu('menu')} testID="chat-menu-open" label={PHONE_WEB.copy.chatMenu.open} hitSlop={0} style={[st.capsule, { backgroundColor: c.fill }]}>
            {session?.kind && isBrandIcon(session.kind) ? <BrandMark id={session.kind} size={16} /> : null}
            <Icon name="more" color={c['foreground-strong']} size={SPACE.lg + SPACE.xs} />
          </Press>} />
        <ConnectionLine />
      </View>
      <PictureCtx.Provider value={pictureCtx}>
      <ChatLookupCtx.Provider value={chatLookup}>
      <AgentWho.Provider value={{ kind: session?.kind, who, model: session?.model ? label.full : undefined }}>
      <KeyboardAvoidingView style={s.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={s.fill}>
        <View style={[s.fill, { overflow: 'hidden' }]}>
          <FlatList ref={list} style={s.fill} data={listItems} keyExtractor={(item) => item.key} renderItem={renderItem}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void loadChat(conn, id).finally(() => setRefreshing(false)); }} tintColor={c['ink-2']} />}
            ListFooterComponent={<View style={st.footer} onLayout={(e) => { box.current.footerH = e.nativeEvent.layout.height; }}>{working ? <LiveLine messages={messages} cards={cardList} /> : null}{items.some((item) => item.kind === 'user' && item.queued && !item.paused) || queued.length > 0 ? <T style={[TYPE.meta, { color: c['ink-3'] }]}>{PHONE_WEB.copy.willSend}</T> : null}{items.filter((item) => item.kind === 'user' && item.queued && !item.paused).map((item) => <View key={item.key} testID={`queued-${item.key}`}><ThreadRow item={item} /><View style={st.queueActions}><TextButton inline label={PHONE_WEB.copy.editQueued} disabled={dropping || !online} onPress={() => { void dropQueued(item.key).then((ok) => { if (ok && item.kind === 'user') setText((cur) => (cur.trim() ? `${cur.trimEnd()}\n${item.text}` : item.text)); }); }} testID={`queue-edit-${item.key}`} /><TextButton inline label={PHONE_WEB.copy.removeQueued} disabled={dropping || !online} onPress={() => { void dropQueued(item.key); }} testID={`queue-remove-${item.key}`} /></View></View>)}{queued.map((q, i) => <View key={`${i}:${q}`} style={st.userWrap} testID="queued-bubble"><T style={[TYPE.meta, { color: c['ink-3'] }]}>Queued</T><Bubble testID="queued-bubble-text"><Prose text={q} color={c['foreground-strong']} /></Bubble></View>)}{failed ? <RunFailed onRetry={retry} onAskFix={askFix} /> : null}{first ? null : <ShipCard id={id} conn={conn} working={!!working} result={result} noHead={lastChanged} />}{first && !pinned ? <View ref={cardRef} style={st.flowCard} testID="flow-approval" onLayout={(e) => { box.current.cardY = e.nativeEvent.layout.y; box.current.cardH = e.nativeEvent.layout.height; showDecision(); measureCardGap(); }}><Approval key={first.id} p={first} sessionId={id} conn={conn} more={pending.length - 1} /></View> : null}{first && !pinned ? <ShipCard id={id} conn={conn} working={!!working} result={result} compact /> : first ? null : answeredHere.current ? <NextWaiting sessionId={id} /> : null}</View>}
            contentContainerStyle={[st.thread, { paddingBottom: SPACE.xl }]} keyboardDismissMode="interactive" testID="chat-thread"
            // Small batches often (a long answer is costly to mount), and a wider window rendered ahead while idle, so scrolling meets rows already built.
            initialNumToRender={PHONE_CHAT_V2.virtualInitial} maxToRenderPerBatch={LIST_BATCH} updateCellsBatchingPeriod={LIST_BATCH_MS} windowSize={LIST_WINDOW}
            onScrollBeginDrag={() => { dragged.current = true; handling.current = true; }}
            onScrollEndDrag={() => { handling.current = false; }}
            onMomentumScrollBegin={() => { handling.current = true; }}
            onMomentumScrollEnd={() => { handling.current = false; }}
            onScroll={(e) => {
              const top = (e.nativeEvent.contentOffset?.y ?? 0) > 0;
              endGap.current = (e.nativeEvent.contentSize?.height ?? 0) - (e.nativeEvent.contentOffset?.y ?? 0) - (e.nativeEvent.layoutMeasurement?.height ?? 0);
              setScrolled((cur) => (cur === top ? cur : top));
              if (!dragged.current) return;
              const ne = e.nativeEvent;
              const contentH = ne.contentSize?.height ?? 0;
              const viewH = ne.layoutMeasurement?.height ?? 0;
              const y = ne.contentOffset?.y ?? 0;
              if (contentH <= 0) return;
              const near = sticksToEnd(pxFromEnd(contentH, viewH, y));
              stick.current = near;
              if (near) setShowJump(false);
              else setShowJump(true);
            }}
            scrollEventThrottle={32}
            // IDX-1343: the keyboard (or a taller message box) shrinks the thread's view; a thread that was at its end stays at its end, so the
            // decision card is not left under the message box (measured 297 pt under it on the simulator before this).
            // IDX-1354: with a decision waiting and the thread untouched, a new view height (the keyboard on a small phone) places the card again by the same
            // rule (all of it, or its top), instead of leaving its answers under the message box wherever the first placement put them.
            onLayout={(e) => { const h = e.nativeEvent.layout.height; const changed = box.current.viewH !== h; box.current.viewH = h; if (!changed) return; if (firstIdRef.current && !dragged.current) showDecision(); else if (stick.current) followIfStuck(); }}
            onContentSizeChange={(_w, h) => { box.current.contentH = h; followIfStuck(); }} />
          <JumpButton visible={showJump} label={C.jumpLatest} bottom={SPACE.md} onPress={() => { stick.current = true; setShowJump(false); toEnd(true); }} />
        </View>
        {pinned && first ? <ReplyPin p={first} sessionId={id} conn={conn} onReview={() => Keyboard.dismiss()} /> : null}
        <View ref={composerRef} onLayout={measureCardGap} style={{ paddingBottom: keyboardUp ? SPACE.sm : Math.max(insets.bottom, SPACE.sm) }}>
          {agentLine ? <AgentLine line={agentLine.line} state={agentLine.state} /> : <Composer compact keyboardUp={keyboardUp} onFocusChange={setTyping} autoFocus={shotFocus} value={text} onChangeText={setText} placeholder={A.messagePlaceholder}
            onSend={() => void send()} sendEnabled={sendEnabled} sendLabel={offline ? CN.offline : A.send}
            working={!!working} onStop={stop} optionsLabel={CN.options} onOptions={() => setAttachOpen(true)} attachments={<AttachStrip items={attach.items} notice={attach.notice} onRemove={attach.remove} />}
            chips={[
              // The agent is its mark (monochrome) and the model is the words, so the chip reads at a glance; VoiceOver hears both.
              { label: label.chip, ...(session?.kind ? { mark: providerMarkFor(session.kind, session.model)?.id ?? session.kind } : { label: who ? `${who} \u00b7 ${label.chip}` : label.chip }), a11y: `${C.model}: ${who ? `${who} \u00b7 ` : ''}${providerMarkFor(session?.kind, session?.model)?.label ?? label.full}`, testID: 'chip-model', onPress: () => setSettings('model') },
              { label: modeLabel, a11y: `${C.modeHeading}: ${modeLabel}`, testID: 'chip-mode', onPress: () => setSettings('mode') },
            ]}
            micSlot={macVoice === false ? undefined : <VoiceMic v={voice} />}
            voice={voice.st.phase === 'recording' || voice.st.phase === 'working' ? <VoiceRow v={voice} /> : undefined}
            notice={notice} />}
        </View>
        </View>
      </KeyboardAvoidingView>
      </AgentWho.Provider>
      </ChatLookupCtx.Provider>
      </PictureCtx.Provider>
      <ChatMenu id={id} conn={conn} session={session} messages={messages} online={online} open={menu} onOpen={setMenu} onSettings={() => setSettings('root')} onStopError={setError} />
      <AttachSheet visible={attachOpen} onClose={() => setAttachOpen(false)} reads={agentReadsImages(session?.kind)} atMax={attach.items.length >= ATTACH.max} onLibrary={() => void pickLibrary()} onCamera={() => void pickCamera()} onOptions={() => setSettings('root')} />
      <SettingsSheet visible={settings !== null} page={settings ?? 'root'} onClose={() => { setSettings(null); setSheetError(null); }} session={session} safety={safety} changes={changesLine}
        modelName={label.full} models={modelPick.kind === 'menu' ? modelPick.rows.map((r) => ({ id: r.id, label: r.label })) : []}
        /* IDX-1689: a picker only where the Mac would accept the pick (its own list, not billed, not a terminal or Antigravity chat, a Mac that has the call); otherwise the model is text. */
        {...(modelPick.kind === 'menu' ? { onModel: (m: string) => void setModel(m) } : {})}
        onMode={(m, ok) => void setMode(m, ok)} error={sheetError} />
    </Screen>
  );
}

/** Same row, same look: React skips it unless the item itself changed. The item objects are cached by the thread builder, so identity is enough; a stream is compared by its text. */
const sameRow = (a: { item: ThreadItem; fresh?: boolean }, b: { item: ThreadItem; fresh?: boolean }): boolean =>
  a.item === b.item || (a.item.kind === 'stream' && b.item.kind === 'stream' && a.item.key === b.item.key && a.item.text === b.item.text);

/** Rows mounted per batch while scrolling, the gap between batches (ms), and the list window in screens. */
const LIST_BATCH = 3;
const LIST_BATCH_MS = 32;
const LIST_WINDOW = 21;

const ThreadRow = memo(function ThreadRow({ item, fresh = false }: { item: ThreadItem; fresh?: boolean }) {
  if (PERF_ON) perfCount.rows += 1;
  // A row that arrives while the chat is open rises and fades in; rows that were there mount at rest (decided once, at mount).
  return fresh ? <EnterFade animate><ThreadRowBody item={item} /></EnterFade> : <ThreadRowBody item={item} />;
}, sameRow);

/** Who is answering in this chat: the agent's mark, its name and the model, drawn as the small label line above an answer. */
const AgentWho = createContext<{ kind?: string | undefined; who?: string | undefined; model?: string | undefined }>({});

function AnswerLabel() {
  const { c } = useTheme();
  const { kind, who, model } = useContext(AgentWho);
  if (!who) return null;
  return (
    <View style={st.who} testID="answer-label">
      {kind && isBrandIcon(kind) ? <BrandMark id={kind} size={16} /> : null}
      <T style={[TYPE.metaStrong, { color: c['ink-2'] }]} numberOfLines={1}>{who}{model ? <T style={[TYPE.meta, { color: c['ink-3'] }]}>{`  ${model}`}</T> : null}</T>
    </View>
  );
}

function ThreadRowBody({ item }: { item: ThreadItem }) {
  const { c } = useTheme();
  if (item.kind === 'user') {
    // Line comments sent from the Mac are one "Review comments (n)" bubble; the note put in front of a message after a revert is a muted line.
    return (
      <View style={st.userWrap}>
        {item.agentNote ? <AgentNote label={item.agentNote.label} note={item.agentNote.note} /> : null}
        {item.pictures ? item.pictures.map((pic) => <ThreadPicture key={pic.index} messageId={item.key} index={pic.index} name={pic.name} align="flex-end" />) : null}
        {item.text ? (
          <Bubble testID="msg-user">
            {item.comments ? <ReviewBubble comments={item.comments} text={item.text} /> : <Prose text={item.text} color={c['foreground-strong']} />}
          </Bubble>
        ) : null}
      </View>
    );
  }
  if (item.kind === 'stream') return <FadeIn style={st.agent}><AnswerLabel /><Prose text={item.text} /></FadeIn>;
  if (item.kind === 'working') return null;
  const answer = item.pieces.flatMap((p) => (p.kind === 'prose' ? [p.text] : [])).join('\n').trim();
  return (
    <ContextMenu triggerTestID="msg-agent" style={st.agent} opensOn="manual" items={answer ? [
      { id: 'copy', title: C.copyAnswer, onPress: () => void copyText(answer).catch(() => undefined) },
      { id: 'share', title: C.share, onPress: () => void Share.share({ message: answer }) },
    ] : []}>
      {(open) => <><AnswerLabel /><TurnBody pieces={item.pieces} {...(answer ? { onMenu: open } : {})} /></>}
    </ContextMenu>
  );
}

const WORKED_WORD = A.worked(0, 0).split(' ')[0]!;
const CHANGED_WORD = A.changedFiles(0).split(' ')[0]!;

/**
 * One agent turn: the text as plain prose, and ONE quiet work line for every finished step ("Worked 1m \u00b7 3 steps"), at the place of the
 * first step. A failed step stays in the text where the reader will see it. The "Changed N files" note is its own quiet line.
 */
function TurnBody({ pieces, onMenu }: { pieces: readonly RowPiece[]; /** Long-press on the answer's text opens Copy / Share. */ onMenu?: () => void }) {
  const { c } = useTheme();
  const work = pieces.flatMap((p) => (p.kind === 'card' && p.card.state === 'done' ? [p.card] : p.kind === 'fold' ? p.cards : []));
  const workedNote = pieces.find((p) => p.kind === 'note' && p.text.startsWith(WORKED_WORD));
  const changedNote = pieces.find((p) => p.kind === 'note' && p.text.startsWith(CHANGED_WORD));
  const files = changedNote?.kind === 'note' ? Number(/\d+/.exec(changedNote.text)?.[0] ?? 0) : 0;
  const firstWork = pieces.findIndex((p) => (p.kind === 'card' && p.card.state === 'done') || p.kind === 'fold');
  const key = pieces[0]?.key ?? 'turn';
  // What the turn did is ONE quiet line: the work, then the files it changed ("Worked 1m \u00b7 3 steps \u00b7 2 files changed").
  const head = workedNote?.kind === 'note' ? workedNote.text : work.length > 0 ? foldLabel(work, true) : null;
  const label = head ? (files > 0 ? `${head} \u00b7 ${C.filesChanged(files)}` : head) : files > 0 && changedNote?.kind === 'note' ? changedNote.text : null;
  const line = label ? (
    <WorkLine key={`${key}:work`} testID="tool-fold" label={label}>
      {work.length > 0 ? work.map((card) => <ToolCard key={card.id} card={card} />) : undefined}
    </WorkLine>
  ) : null;
  // The line sits at the first step; with no steps, at the end of the turn.
  return (
    <>
      {pieces.map((p, i) => {
        if (p.kind === 'prose') return <Prose key={p.key} text={p.text} {...(onMenu ? { onMenu } : {})} />;
        if (p.kind === 'card') return p.card.state === 'done' ? (i === firstWork ? line : null) : <ToolCard key={p.key} card={p.card} />;
        if (p.kind === 'fold') return i === firstWork ? line : null;
        if (p.kind === 'picture') return <ThreadPicture key={p.key} messageId={p.messageId} index={p.index} name={p.name} />;
        if (p.text.startsWith(WORKED_WORD) || p.text.startsWith(CHANGED_WORD)) return null;
        return <T key={p.key} style={[TYPE.secondary, { color: p.tone === 'error' ? c['danger-text'] : c['ink-2'] }]}>{p.text}</T>;
      })}
      {firstWork < 0 ? line : null}
    </>
  );
}

/** IDX-1256: streamed text fades in over about 200 ms instead of popping in; with Reduce Motion it simply appears. */
function FadeIn({ children, style }: { children: React.ReactNode; style?: object }) {
  const reduce = useReduceMotion();
  const o = useRef(new Animated.Value(reduce ? 1 : 0)).current;
  useEffect(() => {
    if (reduce) return;
    Animated.timing(o, { toValue: 1, duration: Math.round((MOTION.fast + MOTION.base) / 2), useNativeDriver: true }).start();
  }, [o, reduce]);
  return <Animated.View style={[style, { opacity: o }]}>{children}</Animated.View>;
}

/** The current time, refreshed each second while `on` (a running turn); frozen otherwise so an idle chat does not re-render. */
function useTicker(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [on]);
  return now;
}

function LiveLine({ messages, cards }: { messages: readonly { role: string; ts: number }[]; cards: readonly ToolCardData[] }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const { step, age } = workingParts(messages, cards, now);
  return (
    <WorkLine testID="live-line" running label={step} meta={age}>
      {cards.length > 0 ? cards.map((card, i) => {
        const running = card.state === 'running' || (card.state !== 'done' && card.state !== 'failed' && i === cards.length - 1);
        return <StepRow key={card.id} label={running ? stepTitleNow(card.name, card.input) : stepTitle(card.name, card.input)} failed={card.state === 'failed'} />;
      }) : undefined}
    </WorkLine>
  );
}

/** A failed run: one plain sentence in the danger ink, then the two ways on. */
function RunFailed({ onRetry, onAskFix }: { onRetry: () => void; onAskFix: () => void }) {
  const { c } = useTheme();
  return (
    <View style={st.failed} testID="run-failed">
      <T style={[TYPE.reading, { color: c['danger-text'] }]} accessibilityRole="alert">{C.runFailed}</T>
      <View style={st.failActions}>
        <Button variant="primary" label={C.sendAgain} onPress={onRetry} testID="error-retry" />
        <Button label={C.askFix} onPress={onAskFix} testID="error-ask-fix" />
      </View>
    </View>
  );
}

function AgentNote({ label, note }: { label: string; note: string }) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <View style={st.noteWrap} testID="agent-note">
      <Press state={{ expanded: open }} onPress={() => setOpen((o) => !o)} style={st.noteTap} testID="agent-note-toggle" hitSlop={0}>
        <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{label}</T>
      </Press>
      {open ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{note}</T> : null}
    </View>
  );
}

function ReviewBubble({ comments, text }: { comments: { label: string; items: readonly { id: string; path: string; line: number; text: string }[] }; text: string }) {
  const { c } = useTheme();
  const [full, setFull] = useState(false);
  return (
    <View style={{ gap: SPACE.xs }} testID="review-comments-bubble">
      <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{comments.label}</T>
      {comments.items.map((x) => (
        <View key={x.id} style={st.commentRow}>
          <T style={[TYPE.code, { color: c['muted-foreground'] }]}>{commentRef(x)}</T>
          <T style={[TYPE.subhead, s.shrink, { color: c['foreground-strong'] }]} numberOfLines={2}>{x.text}</T>
        </View>
      ))}
      <TextButton inline expanded={full} label={PHONE_WEB.copy.changes.showFullMessage} onPress={() => setFull((f) => !f)} testID="review-full-toggle" />
      {full ? <Prose text={text} color={c['foreground-strong']} /> : null}
    </View>
  );
}

const st = StyleSheet.create({
  who: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, marginBottom: SPACE.xs },
  capsule: { height: HIT, borderRadius: HIT / 2, flexDirection: 'row', alignItems: 'center', gap: SPACE.md, paddingHorizontal: SPACE.md + SPACE.xs / 2 },
  /** 24 pt between turns, 16 pt side margins. */
  thread: { paddingHorizontal: SPACE.lg, paddingVertical: SPACE.lg, gap: SPACE.xl },
  footer: { gap: SPACE.md },
  agent: { gap: SPACE.md },
  userWrap: { alignItems: 'flex-end', gap: SPACE.xs },
  queueActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: SPACE.lg },
  noteWrap: { maxWidth: '85%', gap: SPACE.xs, alignItems: 'flex-end' },
  noteTap: { minHeight: HIT, justifyContent: 'center' },
  commentRow: { flexDirection: 'row', gap: SPACE.sm, alignItems: 'baseline' },
  /** Full width of the thread, like every other card in it. */
  flowCard: { paddingBottom: SPACE.sm },
  failed: { gap: SPACE.md, paddingBottom: SPACE.md },
  failActions: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm },
});
