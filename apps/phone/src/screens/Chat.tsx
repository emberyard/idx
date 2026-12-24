import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { RpcNote } from '../parts/RpcNote';
import { AGENT_CHOICE_LABEL, GLOSSARY, LIVE_STATUS, PHONE_REMOTE, SENDING, STOP_ERROR, UNITS, permissionModeDescription, permissionModeInfo, type PermissionModeId } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { limitWhenLabel } from '@idx/protocol/config-limit-continue';
import { repairReplays } from '@idx/protocol/replay-repair';
import type { Message } from '@idx/protocol/schemas';
import { agentLineFor, bypassAskNeeded, bypassFlag, sendMayRepeat, phoneShip, rememberBypass, queueSend, stepTitleNow, voiceStatusWords, phoneTooLong, modelPickOf } from '@idx/phone-core';
import { VOICE_NOTES, joinVoiceText } from '@idx/protocol/config-voice';
import { featureSince } from '@idx/protocol/config-compat';
import { VoiceLane, VoiceMic, canRecord, readSendStraightAway, useVoiceNote } from '../parts/VoiceNote';
import { hrefOf, loadChat, loadResult, loadSafety, useConn, useSplit } from '../app';
import { clearFailedSend, enqueue, markFailedSend, readOutbox, sendIds, writeOutbox } from '../outbox';
import { prependChat, upsertSession, usePhone } from '../store';
import { MessageView, RichText, resultsOf } from '../parts/Message';
import { PermissionCard } from '../parts/PermissionCard';
import { PrChip } from '../parts/PrChip';
import { ChatHeaderActions } from '../parts/ChatMenu';
import { ReplyPin } from '../parts/ReplyPin';
import { useKeyboardHeight } from '../keyboard';
import { TurnEndCard } from '../parts/TurnEndCard';
import { usePr } from '../ship';
import { loadModels, useV2 } from '../v2';
import { MacBanner, useMacOnly } from '../parts/MacOnly';
import { BypassOnce, BypassSheet, Header, ago, bypassNoticeDismissed, dismissBypassNotice, elapsed, ModelMark, shortModel, useCliName, when } from '../parts/ui';
import { Icon } from '../parts/icons';
import { usePhotos } from '../attach';
import { Skeleton } from './Home';
import { useLeaving } from '../leaving';
import { stepTitle } from '../steps';
import { BareButton, Button, Chip, Disclosure, EmptyState, IconButton, Input, Loader, RowButton, Sheet, SheetSub, Textarea } from '../kit';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';

const A = PHONE_REMOTE.app;
const W = PHONE_WEB.copy;
const NEAR_BOTTOM_PX = 120;

interface SpeechRec {
  lang: string;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
}

const textOfParts = (m: { parts: ReadonlyArray<{ type: string; text?: string }> }): string => m.parts.flatMap((p) => (p.type === 'text' ? [p.text ?? ''] : [])).join('\n').trim();

/** Quiet is said only after a minute without output (IDX-1185 PH-41). Before that the line is the step and the elapsed time. */
export const QUIET_AFTER_MS = 60 * UNITS.secondMs;
/** A live clock ticks every second only while it is under ten minutes (POLISH R8); after that the minute is all that changes. */
const TICK_FAST_UNTIL_MS = 10 * 60 * UNITS.secondMs;

/** The steps of the running turn (everything the agent did since the last message you sent), oldest first. */
export function turnSteps(messages: readonly Message[]): Array<{ id: string; title: string; name: string; input: unknown }> {
  const out: Array<{ id: string; title: string; name: string; input: unknown }> = [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role === 'user' && !m.queued) break;
    if (m.role !== 'assistant') continue;
    const here: Array<{ id: string; title: string; name: string; input: unknown }> = [];
    for (const x of m.parts) if (x.type === 'tool_use') here.push({ id: x.id, title: stepTitle(x.name, x.input), name: x.name, input: x.input });
    out.unshift(...here);
  }
  return out;
}

/** When the running turn began (your last message that is not just queued), or null. */
export function turnStart(messages: readonly Message[]): number | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role === 'user' && !m.queued) return m.ts;
  }
  return null;
}

/**
 * IDX-922 / IDX-1180: the live line of a running turn, the desktop's: what it is doing, how long, and how long it has been quiet only once
 * it has been ("Edited Usage.tsx · 3m 04s · quiet 40s"). One function joins the parts with " · " (no double spaces). Pure, so a test can pin it.
 */
export function workingLine(messages: readonly Message[], now: number, lastOutputAt?: number): string {
  const since = turnStart(messages);
  const steps = turnSteps(messages);
  const quiet = lastOutputAt !== undefined && now - lastOutputAt >= QUIET_AFTER_MS ? `${W.quiet} ${elapsed(now - lastOutputAt)}` : null;
  const age = since !== null && now - since >= UNITS.secondMs ? elapsed(now - since) : null;
  const head = steps.length > 0 ? `${A.working} · ${W.stepsNow(steps.length)}` : A.working;
  return [head, age, quiet].filter(Boolean).join(' · ');
}

/**
 * IDX-1180: the live line of a running turn: a loader, what it is doing, how long, and (only when it went quiet) how long it has been
 * quiet. Tap it for the steps so far; the list is on demand, not in the way.
 */
function LiveLine({ line, steps, results }: { line: string; steps: ReadonlyArray<{ id: string; title: string; name: string; input: unknown }>; results: Map<string, { isError: boolean }> }) {
  if (steps.length === 0) return <p className="working" role="status" data-testid="working"><Loader /><span className="live-text">{line}</span></p>;
  return (
    <Disclosure retain className="live" data-testid="live" summaryClassName="working" summaryTestId="working" summary={
      <>
        <Loader /><span className="live-text" role="status">{line}</span>
        <Icon name="chevron" className="chev live-chev" />
      </>
    }>
      <ol className="live-steps" data-testid="live-steps">
        {steps.map((st, i) => {
          const r = results.get(st.id);
          const running = r === undefined && i === steps.length - 1;
          const title = running ? stepTitleNow(st.name, st.input) : st.title;
          return <li key={st.id} className={r?.isError ? 'step-failed' : running ? 'step-running' : undefined}>{r?.isError ? <Icon name="x" /> : null}{title}{r?.isError ? ` · ${A.toolFailed}` : ''}</li>;
        })}
      </ol>
    </Disclosure>
  );
}

/** One chat: its messages (live), what it waits on, and the message box (Stop while it works). */
export function ChatScreen({ id }: { id: string }) {
  const conn = useConn();
  const session = usePhone((s) => s.sessions[id]);
  const project = usePhone((s) => (session ? s.projects.find((p) => p.id === session.projectId) : undefined));
  const chat = usePhone((s) => s.chats[id]);
  const online = usePhone((s) => s.conn === 'online');
  const [text, setText] = useState('');
  const [replyOpen, setReplyOpen] = useState(false);
  // IDX-1592: the on-screen keyboard is up (visible height), so the message box is one row.
  const keyboardHeight = useKeyboardHeight();
  const [sending, setSending] = useState(false);
  /** The text of a send that failed, kept so Try again resends exactly that. */
  // Ticket 1818: every refused message is kept (a queued one the Mac refuses never replaces an earlier one); Retry works on the first.
  const [failedList, setFailedList] = useState<readonly string[]>([]);
  const failedText = failedList[0] ?? null;
  const addFailed = (t: string) => setFailedList((l) => (l.includes(t) ? l : [...l, t]));
  /** The message this phone sent last (by id, from the host's answer): only it says "Sent". The Mac's clock is never compared with the phone's. */
  const [sentId, setSentId] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);
  const formRef = useRef<HTMLFormElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [queued, setQueued] = useState<readonly string[]>(() => readOutbox()[id] ?? []);
  const flushing = useRef(false);
  const [hearing, setHearing] = useState(false);
  const [atEnd, setAtEnd] = useState(true);
  const ear = useRef<SpeechRec | null>(null);
  const canDictate = typeof window !== 'undefined' && ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window);
  const [more, setMore] = useState(true);
  const safety = usePhone((s) => s.safety);
  const [picking, setPicking] = useState(() => new URLSearchParams(window.location.search).get('preview') === 'mode');
  const accountId = session?.profileId;
  // Ticket 1387: a chat whose agent is switched off on the Mac or not installed there: one plain line instead of a failed send.
  const phoneProfiles = usePhone((s) => s.profiles);
  const agentLine = useMemo(() => agentLineFor(phoneProfiles, accountId), [phoneProfiles, accountId]);
  // IDX-1592: a chat the phone's guard would refuse says so up front (banner + dimmed box) instead of failing on send.
  const macOnly = useMacOnly(session);
  useEffect(() => {
    if (!picking) return undefined;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setPicking(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [picking]);
  const [confirming, setConfirming] = useState(false);
  const projectId = session?.projectId ?? '';
  const [noticeOff, setNoticeOff] = useState(() => bypassNoticeDismissed(projectId));
  useEffect(() => { setNoticeOff(bypassNoticeDismissed(projectId)); }, [projectId]);

  // IDX-679: switch this chat's mode (the same call the desktop makes). Bypass first asks, once per project, as on the desktop.
  // IDX-1343: every Bypass call carries `confirmBypass` (the Mac checks it on each call), also in a project the Mac already confirmed.
  const setMode = async (mode: string) => {
    setPicking(false);
    setError(null);
    try {
      const next = await conn.call('session.setMode', { id, mode: mode as PermissionModeId, ...bypassFlag(mode) });
      upsertSession(next);
      void loadSafety(conn);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  // IDX-1689: the model of a started chat. The Mac judges every pick (the chat's own list, never billed); a refusal it words is shown as written.
  const [pickingModel, setPickingModel] = useState(false);
  const macModelPick = useV2((v) => v.modelPick);
  const profilesNow = usePhone((s) => s.profiles);
  const modelList = useV2((v) => (session ? v.models[session.profileId] : undefined));
  const modelPick = modelPickOf(session, profilesNow, modelList, macModelPick === true);
  useEffect(() => { if (pickingModel && session && online && modelPick.kind === 'loading' && !modelList) void loadModels(conn, session.profileId); }, [pickingModel, session, online, modelPick.kind, modelList, conn]);
  const chooseModel = async (model: string) => {
    setPickingModel(false);
    setError(null);
    try { upsertSession(await conn.call('session.setModel', { id, model })); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  const chooseMode = (mode: string) => {
    if (mode === 'bypass' && session && bypassAskNeeded(safety, session.projectId)) { setPicking(false); setConfirming(true); return; }
    void setMode(mode);
  };
  const list = useRef<HTMLDivElement>(null);
  const fillRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  // IDX-1690: the thread is never moved under the reader's finger. A finger on the thread holds every pin; a finger moving down
  // (the thread going up) stops following at once, before the scroll event, so a pin cannot fight the swipe or its glide.
  const touch = useRef<{ y: number } | null>(null);
  const pinEnd = (el: HTMLElement) => { if (stick.current && !touch.current) el.scrollTop = el.scrollHeight; };

  useEffect(() => {
    if (!online) return;
    void loadChat(conn, id).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [conn, id, online]);

  // IDX-674 P0: the result card follows the chat: read again whenever a turn ends (status leaves working) or the socket comes back.
  const status = session?.status;
  const result = usePhone((s) => s.results?.[id] ?? null);
  const v2On = useV2((s) => s.on);
  // IDX-1166: the chat's pull request (header chip, ship row): read when the chat opens and again when a turn ends; after that the Mac's `pr` event moves it.
  const prState = usePr(online ? conn : null, id, true, `${status}:${result?.finishedAt ?? 0}`);
  const ship = prState.pr ? phoneShip(prState.pr, prState.checks) : null;
  useEffect(() => {
    if (!online || status === 'working') return;
    void loadResult(conn, id, v2On);
  }, [conn, id, online, status, v2On]);

  // IDX-624 S2: a finished reply read here is read: the New reply mark goes on the phone and on the Mac (the same attention item).
  const unread = usePhone((s) => s.attention.some((a) => a.sessionId === id && a.kind === 'done'));
  useEffect(() => {
    if (!online || !unread) return undefined;
    const mark = () => { if (document.visibilityState === 'visible') void conn.call('attention.dismiss', { sessionId: id }).catch(() => undefined); };
    mark();
    document.addEventListener('visibilitychange', mark);
    return () => document.removeEventListener('visibilitychange', mark);
  }, [conn, id, online, unread]);

  const messages = repairReplays(chat?.messages ?? []).messages; // IDX-953: replayed rows shown once, as in the window
  const results = useMemo(() => resultsOf(messages), [messages]);
  const queuedNotes = messages.filter((m) => m.role === 'user' && m.queued && !m.paused);
  const pausedNotes = messages.filter((m) => m.role === 'user' && m.paused);
  const shown = messages.filter((m) => !(m.role === 'user' && m.queued && !m.paused));
  const hideTools = useMemo(() => new Set((session?.status === 'working' ? turnSteps(messages) : []).map((s) => s.id)), [messages, session?.status]);
  const streaming = Object.values(chat?.streaming ?? {}).filter((t) => t.trim());
  const pending = chat?.pending ?? [];
  // IDX-1256: an answered request fades out of the thread instead of vanishing.
  const leavingPending = useLeaving(pending, (p) => p.id, 220);
  // IDX-1592: replying in free text with the keyboard up: the request's words (and Deny / Allow) move above the message box.
  const pinned = keyboardHeight !== null && replyOpen && pending.length > 0;

  useLayoutEffect(() => {
    const el = list.current;
    if (el && anchor.current) { el.scrollTop = anchor.current.top + (el.scrollHeight - anchor.current.h); anchor.current = null; return; }
    if (el) pinEnd(el);
  }, [messages.length, streaming.join('').length, pending.length, result?.finishedAt, ship?.text, ship?.kind]);

  // A card or the result's detail that arrives after the first scroll grows the thread: while the reader is at the end, stay at the end.
  useEffect(() => {
    const el = list.current;
    const fill = fillRef.current;
    if (!el || !fill || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => pinEnd(el));
    ro.observe(fill);
    return () => ro.disconnect();
  }, [chat?.loaded]);

  // Ticket 1827: Load earlier keeps the reader where they were (the new rows go above), says when it failed, and cannot be pressed twice.
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [earlierNote, setEarlierNote] = useState<string | null>(null);
  const anchor = useRef<{ h: number; top: number } | null>(null);
  const loadEarlier = async () => {
    const oldest = messages[0];
    if (!oldest || loadingEarlier) return;
    setLoadingEarlier(true);
    setEarlierNote(null);
    try {
      const page = await conn.call('session.messages', { id, beforeTs: oldest.ts, beforeId: oldest.id, limit: A.pageSize });
      if (page.messages.length < A.pageSize) setMore(false);
      stick.current = false;
      const el = list.current;
      anchor.current = el ? { h: el.scrollHeight, top: el.scrollTop } : null;
      prependChat(id, page.messages);
      if (page.messages.length === 0) anchor.current = null;
    } catch {
      setEarlierNote(PHONE_WEB.copy.earlier.failed);
    } finally {
      setLoadingEarlier(false);
    }
  };

  const remember = (next: readonly string[]) => {
    setQueued(next);
    const all = readOutbox();
    writeOutbox({ ...all, [id]: next });
  };
  const photos = usePhotos({ call: conn.call as never, sessionId: id });
  const submit = async (t: string, alreadyQueued = false): Promise<'sent' | 'queued' | 'failed'> => {
    // IDX-1529: too long for the phone is said in words, not as the Mac's schema refusal; the text stays in the box.
    const tooLong = phoneTooLong(t);
    if (tooLong) { setError(tooLong); if (alreadyQueued) addFailed(t); return 'failed'; }
    setSending(true);
    setFailedList((l) => l.filter((x) => x !== t));
    setError(null);
    // ticket 1874: the same id for every try of this message, so the Mac takes it once even when the first answer was lost.
    const clientId = sendIds.idFor(id, t);
    try {
      const r = await conn.call('session.send', { id, input: (!alreadyQueued && photos.ids.length > 0 ? { text: t, attachments: photos.ids, clientId } : { text: t, clientId }) as { text: string; clientId: string } }) as { messageId?: string } | undefined;
      sendIds.done(id, t);
      clearFailedSend(id);
      photos.clear();
      if (r?.messageId) setSentId(r.messageId);
      stick.current = true;
      return 'sent';
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      // ticket 1915: no answer in time is not a refusal: it waits and goes again under the same id (the rule the native app uses).
      if (sendMayRepeat(e)) {
        if (alreadyQueued) return 'queued';
        const next = queueSend(queued, t);
        if (next === queued) { sendIds.done(id, t); setError(W.composer.queueFull); }
        else remember(next);
        return 'queued';
      }
      sendIds.done(id, t);
      setError(raw);
      markFailedSend(id);
      addFailed(t);
      return 'failed';
    } finally {
      setSending(false);
    }
  };
  /** Take a queued message back from the Mac. Only a confirmed take-back counts: `{cancelled:false}` means the agent already read it, so the row stays and nothing is re-sent. */
  const dropQueued = async (messageId: string): Promise<boolean> => {
    if (dropping) return false;
    setDropping(true);
    setError(null);
    try {
      const r = await conn.call('session.cancelQueued', { id, messageId }) as { cancelled?: boolean } | undefined;
      if (r?.cancelled !== true) { setError(W.alreadySent); return false; }
      return true;
    } catch {
      setError(W.queueChangeFailed);
      return false;
    } finally {
      setDropping(false);
    }
  };
  /** Edit puts the queued text in the box; a half-typed reply is kept above it, never replaced. */
  const intoBox = (t: string) => {
    setText((cur) => (cur.trim() ? `${cur.trimEnd()}\n${t}` : t));
    formRef.current?.querySelector('textarea')?.focus();
  };
  /** ticket 1878: send paused messages now, oldest first, with their own ids, so none goes twice. Stops at the first refusal. */
  const resumePaused = async (rows: typeof messages) => {
    if (dropping) return;
    setDropping(true);
    setError(null);
    try {
      for (const m of rows) {
        if (m.parts.some((p) => p.type === 'image')) return;
        const input = { text: textOfParts(m), resume: true, ...(m.clientId ? { clientId: m.clientId } : {}) };
        await conn.call('session.send', { id, input: input as { text: string } });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setDropping(false);
    }
  };
  const send = async () => {
    const t = text.trim();
    if (!t || sending || agentLine || macOnly) return;
    if (!online) {
      const next = enqueue(readOutbox(), id, t);
      if ((next[id]?.length ?? 0) === queued.length) { setError(W.composer.queueFull); return; }
      writeOutbox(next);
      setQueued(next[id] ?? []);
      setText('');
      return;
    }
    if ((await submit(t)) !== 'failed') setText('');
  };
  useEffect(() => {
    if (!online || queued.length === 0 || flushing.current) return;
    const next = queued[0]!;
    flushing.current = true;
    void submit(next, true).then((how) => {
      // Ticket 1818: a message the Mac refused leaves the queue (submit kept it as the failed send, with Retry), so it never blocks the ones behind it and is never sent twice.
      if (how !== 'sent' && how !== 'failed') return;
      // The queue may have grown while this send was in flight. Drop this text from the latest list, not the snapshot this effect closed over.
      const latest = readOutbox()[id] ?? [];
      const at = latest.indexOf(next);
      if (at < 0) return;
      // The next head goes out as soon as the shorter queue renders, so the guard is released first.
      flushing.current = false;
      remember([...latest.slice(0, at), ...latest.slice(at + 1)]);
    }).finally(() => { flushing.current = false; });
  }, [online, queued.length, id]);
  const dictate = () => {
    if (ear.current) { try { ear.current.stop(); } catch { /* already ended */ } ear.current = null; setHearing(false); return; }
    const Ctor = (window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec }).SpeechRecognition
      ?? (window as unknown as { webkitSpeechRecognition?: new () => SpeechRec }).webkitSpeechRecognition;
    if (!Ctor) return;
    const rec = new Ctor();
    ear.current = rec;
    rec.lang = document.documentElement.lang || 'en-US';
    rec.interimResults = false;
    rec.onresult = (ev) => {
      const said = ev.results[0]?.[0]?.transcript ?? '';
      if (said.trim()) setText((cur) => (cur.trim() ? `${cur.trim()} ${said.trim()}` : said.trim()));
    };
    rec.onend = () => { ear.current = null; setHearing(false); };
    rec.onerror = () => { ear.current = null; setHearing(false); };
    setHearing(true);
    try { rec.start(); } catch { ear.current = null; setHearing(false); }
  };
  // IDX-1247: the box grows with its text (up to the CSS max-height, then scrolls), so a dictated note can be read before it is sent.
  useLayoutEffect(() => {
    const el = formRef.current?.querySelector('textarea');
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);
  // IDX-1247: voice notes. The Mac turns the note into text; it lands in the box for review (or is sent, if this phone says so).
  const voiceOk = useV2((v) => v.voice);
  // No speech key on the Mac = text only: the mic is hidden (null until the Mac answers; a failed read leaves the mic as it was).
  const [macVoice, setMacVoice] = useState<boolean | null>(null);
  useEffect(() => {
    if (voiceOk !== true) return;
    let alive = true;
    conn.call('voice.status', {}).then((r) => { if (alive) setMacVoice(r.ready || r.reason !== 'noEngine'); }, () => undefined);
    return () => { alive = false; };
  }, [conn, voiceOk]);
  const voice = useVoiceNote({
    call: (m, p, opts) => conn.call(m, p, opts),
    ask: async () => {
      if (voiceOk === false) return { ready: false, message: VOICE_NOTES.copy.errors.macOld(featureSince('voice.notes')) };
      const st = await conn.call('voice.status', {});
      return st.ready ? { ready: true } : { ready: false, message: voiceStatusWords(st.reason) };
    },
    onText: (said) => {
      if (readSendStraightAway() && !text.trim() && online && !sending) { void submit(said).then((how) => { if (how === 'failed') setText(said); }); return; }
      setText((cur) => joinVoiceText(cur, said));
      formRef.current?.querySelector('textarea')?.focus();
    },
    lang: typeof navigator !== 'undefined' ? navigator.language : undefined,
  });
  const stop = () => { void conn.call('session.interrupt', { id }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))); };

  // IDX-1529: as on the iPhone (IDX-942): while the Mac is unreachable the chat is not shown as working (no Stop, no live line).
  const working = online && session?.status === 'working';
  const split = useSplit();
  const [now, setNow] = useState(() => Date.now());
  const startedAt = turnStart(messages);
  const tickMs = working ? (startedAt !== null && now - startedAt >= TICK_FAST_UNTIL_MS ? UNITS.secondMs * 15 : UNITS.secondMs) : 0;
  useEffect(() => {
    if (tickMs === 0) return undefined;
    const t = setInterval(() => setNow(Date.now()), tickMs);
    return () => clearInterval(t);
  }, [tickMs]);
  const agent = useCliName(session);
  const profiles = usePhone((s) => s.profiles);
  const lone = profiles.length === 1 ? AGENT_CHOICE_LABEL[profiles[0]!.provider as keyof typeof AGENT_CHOICE_LABEL] : undefined;
  const who = agent || lone;
  const [adding, setAdding] = useState(false);
  const insert = (t: string) => {
    setText((cur) => (cur && !/\s$/.test(cur) ? `${cur} ${t}` : `${cur}${t}`));
    requestAnimationFrame(() => formRef.current?.querySelector('textarea')?.focus());
  };
  return (
    <main className={`screen screen-chat${messages.length <= 4 && streaming.length === 0 ? ' chat-short' : ''}`}
      {...(pending.length > 0 && !replyOpen ? { 'data-asking': '' } : {})}
      {...(keyboardHeight !== null ? { 'data-keyboard': '', style: { '--idx-vv-height': `${keyboardHeight}px` } as React.CSSProperties } : {})}>
      <Header back={!split} title={session?.title || GLOSSARY.newChat} subtitle={(
        <>
          {[project?.name, who, session?.archived ? W.chatMenu.archivedTag : undefined].filter(Boolean).join(' · ')}
          {ship ? <>{(project?.name || who) ? ' · ' : null}<PrChip ship={ship} short={false} /></> : null}
        </>
      )} action={<ChatHeaderActions id={id} session={session} messages={messages} online={online} />} />
      {adding ? (
        <Sheet variant="action" group onClose={() => setAdding(false)} aria-labelledby="add-title" data-testid="add-sheet">
          <span className="pick-label" id="add-title" data-sheet-title>{W.composer.add}</span>
          <RowButton variant="selectable" className="choice-mode" data-testid="add-mention" onClick={() => { setAdding(false); insert('@'); }}>
            <span className="choice-copy"><span>{W.composer.mention}</span><small>{W.composer.mentionHint}</small></span>
          </RowButton>
          {typeof navigator !== 'undefined' && navigator.clipboard?.readText ? (
            <RowButton variant="selectable" className="choice-mode" data-testid="add-paste" onClick={() => { setAdding(false); void navigator.clipboard.readText().then((t) => { if (t.trim()) insert(t); }, () => undefined); }}>
              <span className="choice-copy"><span>{W.composer.paste}</span><small>{W.composer.pasteHint}</small></span>
            </RowButton>
          ) : null}
          <RowButton variant="selectable" className="choice-mode" data-testid="add-photo" onClick={() => { setAdding(false); formRef.current?.querySelector<HTMLInputElement>('[data-testid="photo-input"]')?.click(); }}>
            <span className="choice-copy"><span>{W.composer.photo}</span><small>{W.composer.photoHint}</small></span>
          </RowButton>
          <SheetSub>{W.composer.filesOnMac}</SheetSub>
        </Sheet>
      ) : null}
      {picking ? (
        <Sheet variant="action" group onClose={() => setPicking(false)} aria-labelledby="mode-pick-title" data-testid="mode-picker">
          <span className="pick-label" id="mode-pick-title" data-sheet-title>{A.mode}</span>
          {PHONE_REMOTE.modes.map((m) => {
            const info = permissionModeInfo(m);
            const on = session?.permissionMode === m;
            return (
              <RowButton key={m} variant="selectable" className="choice-mode" data-testid={`mode-${m}`} aria-pressed={on} onClick={() => chooseMode(m)}>
                <span className="choice-copy">
                  <span>{info.label}</span>
                  <small>{permissionModeDescription(m, 'claude', safety.bypassHeld)}</small>
                </span>
                {on ? <Icon name="check" className="choice-tick" /> : null}
              </RowButton>
            );
          })}
        </Sheet>
      ) : null}
      {pickingModel && modelPick.kind !== 'text' ? (
        <Sheet variant="action" group onClose={() => setPickingModel(false)} aria-labelledby="model-pick-title" data-testid="model-picker">
          <span className="pick-label" id="model-pick-title" data-sheet-title>{PHONE_NATIVE.chat.modelPick.title}</span>
          {modelPick.kind === 'loading' ? <p role="status" data-testid="model-loading">{PHONE_NATIVE.chat.modelPick.loading}</p> : modelPick.rows.map((r) => (
            <RowButton key={r.id} variant="selectable" className="choice-mode" data-testid={`model-${r.id}`} aria-pressed={r.selected} onClick={() => { void chooseModel(r.id); }}>
              <span className="choice-copy"><span>{r.label}</span></span>
              {r.selected ? <Icon name="check" className="choice-tick" /> : null}
            </RowButton>
          ))}
        </Sheet>
      ) : null}
      {confirming ? <BypassSheet onCancel={() => setConfirming(false)} onConfirm={() => { setConfirming(false); rememberBypass(session?.projectId); void setMode('bypass'); }} /> : null}
      <div className="chat-body">
      <div className="thread" ref={list} data-testid="thread"
        onTouchStart={(e) => { touch.current = { y: e.touches[0]?.clientY ?? 0 }; }}
        onTouchMove={(e) => { const y = e.touches[0]?.clientY ?? 0; if (touch.current && y > touch.current.y + 2) stick.current = false; }}
        onTouchEnd={() => { touch.current = null; }}
        onTouchCancel={() => { touch.current = null; }}
        onScroll={(e) => { const el = e.currentTarget; el.toggleAttribute('data-scrolled', el.scrollTop > 0); const near = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX; stick.current = near; setAtEnd((prev) => (prev === near ? prev : near)); }}>
        {chat?.loaded && more && messages.length >= A.pageSize ? <><Button variant="quiet" className="load-earlier" data-testid="load-earlier" disabled={loadingEarlier} onClick={() => void loadEarlier()}>{loadingEarlier ? PHONE_WEB.copy.earlier.loading : A.loadEarlier}</Button>{earlierNote ? <p className="error-text" role="alert" data-testid="earlier-note">{earlierNote}</p> : null}</> : null}
        <div className="thread-fill" ref={fillRef}>
        {!chat?.loaded && messages.length === 0 ? (online ? <Skeleton rows={2} /> : queued.length > 0 ? null : <EmptyState data-testid="chat-unknown">{W.mac.chatUnknown}</EmptyState>) : null}
        {shown.map((m) => (m.paused ? (
          <div key={m.id} className="will-send-item" data-testid="paused-message">
            <MessageView m={m} results={results} sessionId={id} />
            <p className="msg-meta msg-meta-end" title={m.paused.reason}>{m.paused.resumeAt !== undefined ? SENDING.paused.sendsAt(limitWhenLabel(m.paused.resumeAt)) : SENDING.paused.label}</p>
            {m.parts.some((p) => p.type === 'image') ? <p className="msg-meta msg-meta-end">{SENDING.paused.picturesOnMac}</p> : null}
            <div className="will-send-actions">
              {m.parts.some((p) => p.type === 'image') ? null : (
                <>
                  <Button variant="quiet" small data-testid="paused-resume" disabled={dropping || !online} onClick={() => { void resumePaused([m]); }}>{SENDING.paused.resume}</Button>
                  {pausedNotes.length > 1 && m === pausedNotes.at(-1) ? <Button variant="quiet" small data-testid="paused-resume-all" disabled={dropping || !online} onClick={() => { void resumePaused(pausedNotes); }}>{SENDING.paused.resumeAll}</Button> : null}
                  <Button variant="quiet" small data-testid="paused-edit" disabled={dropping || !online} onClick={() => { const t = textOfParts(m); void dropQueued(m.id).then((ok) => { if (ok) intoBox(t); }); }}>{SENDING.paused.edit}</Button>
                </>
              )}
              <Button variant="quiet" small data-testid="paused-remove" disabled={dropping || !online} onClick={() => { void dropQueued(m.id); }}>{SENDING.paused.remove}</Button>
            </div>
          </div>
        ) : <MessageView key={m.id} m={m} results={results} hideTools={hideTools} sessionId={id} {...(m.role === 'user' && m.id === sentId ? { delivery: W.sent } : {})} />))}
        {streaming.map((t, i) => <div key={i} className="msg msg-agent msg-streaming"><RichText text={t} /></div>)}
        {working ? <LiveLine line={workingLine(messages, now, Math.max(session?.lastEventAt ?? 0, messages[messages.length - 1]?.ts ?? 0))} steps={turnSteps(messages)} results={results} /> : null}
        {session?.status === 'error' && !working ? (
          <div className="run-after" data-testid="run-after-error">
            <p role="status">{messages.some((m) => m.parts.some((p) => p.type === 'task' && p.status === 'running')) ? LIVE_STATUS.copy.stillWorking : LIVE_STATUS.copy.stoppedWaiting}</p>
            <div className="run-after-actions">
              <Button variant="primary" data-testid="error-retry" disabled={sending} onClick={() => {
                // Ticket 1818: the same send path as the box (busy state, offline queue, error words). Pictures are Mac file paths a phone may not send: the text goes again.
                const last = [...messages].reverse().find((m) => m.role === 'user' && !m.queued);
                const text = last?.parts.map((p) => (p.type === 'text' ? p.text : '')).join('\n').trim();
                if (text) void submit(text);
              }}>{STOP_ERROR.retry}</Button>
              <Button data-testid="error-ask-fix" disabled={sending} onClick={() => { void submit(W.runError.askFixText); }}>{PHONE_WORDS.buttons.askFix}</Button>
            </div>
          </div>
        ) : null}
        {sending ? <p className="msg-meta msg-meta-end" data-testid="send-state">{W.sending}</p> : failedText !== null ? (
          <p className="msg-meta msg-meta-end" data-testid="send-state" role="status">{W.sendFailed} · <Button variant="quiet" small data-testid="send-retry" onClick={() => { const t = failedText; void submit(t).then((how) => { if (how !== 'failed') setText((cur) => (cur.trim() === t ? '' : cur)); }); }}>{W.retrySend}</Button></p>
        ) : null}
        {queuedNotes.length > 0 || queued.length > 0 ? (
          <div className="will-send" data-testid="will-send-next">
            <p className="will-send-label">{W.willSend}</p>
            {queuedNotes.map((m) => (
              <div key={m.id} className="will-send-item">
                <MessageView m={m} results={results} sessionId={id} />
                <div className="will-send-actions">
                  <Button variant="quiet" small data-testid="queue-edit" disabled={dropping} onClick={() => { const t = textOfParts(m); void dropQueued(m.id).then((ok) => { if (ok) intoBox(t); }); }}>{W.editQueued}</Button>
                  <Button variant="quiet" small data-testid="queue-remove" disabled={dropping} onClick={() => { void dropQueued(m.id); }}>{W.removeQueued}</Button>
                </div>
              </div>
            ))}
            {queued.map((t, i) => (
              <div key={`out-${i}`} className="will-send-item">
                <div className="msg msg-user" data-testid="msg-user"><RichText text={t} /></div>
                <div className="will-send-actions">
                  <Button variant="quiet" small data-testid="queue-edit" disabled={dropping} onClick={() => { intoBox(t); sendIds.done(id, t); remember(queued.filter((_, j) => j !== i)); }}>{W.editQueued}</Button>
                  <Button variant="quiet" small data-testid="queue-remove" disabled={dropping} onClick={() => { sendIds.done(id, t); remember(queued.filter((_, j) => j !== i)); }}>{W.removeQueued}</Button>
                </div>
              </div>
            ))}
          </div>
        ) : null}
        {result && !working && pending.length === 0 ? <TurnEndCard result={result} sessionId={id} working={false} /> : null}
        {leavingPending.length > 0 && !pinned ? <div className="dock-card dock-flow" data-testid="approval-dock">{leavingPending.map(({ item: p, leaving }) => (leaving ? <div key={`gone-${p.id}`} className="leaving-wrap" data-leaving aria-hidden inert><PermissionCard p={p} sessionId={id} /></div> : <PermissionCard key={p.id} p={p} sessionId={id} />))}</div> : null}
        </div>
      </div>
      {atEnd ? null : <BareButton className="jump" data-testid="jump-latest" onClick={() => { stick.current = true; setAtEnd(true); list.current?.scrollTo({ top: list.current.scrollHeight }); }}>{W.jumpLatest}</BareButton>}
      {pinned && pending[0] ? <ReplyPin p={pending[0]} sessionId={id} /> : null}
      {pending.length > 0 && !replyOpen ? <BareButton className="reply-instead" data-testid="reply-instead" onClick={() => setReplyOpen(true)}>{W.composer.replyInstead}</BareButton> : null}
      {session?.permissionMode === 'bypass' && !noticeOff ? <BypassOnce held={safety.bypassHeld} onDismiss={() => { dismissBypassNotice(projectId); setNoticeOff(true); }} /> : null}
      {agentLine ? <p className="agent-line" role="status" data-agent-line={agentLine.state}>{agentLine.line}</p> : null}
      {macOnly && !(pending.length > 0 && !replyOpen) ? <MacBanner why={macOnly} /> : null}
      <form className={`composer${macOnly ? ' composer-dim' : ''}`} ref={formRef} hidden={(pending.length > 0 && !replyOpen) || agentLine !== null} inert={macOnly ? true : undefined} data-mac-only={macOnly?.kind} onSubmit={(e) => { e.preventDefault(); void send(); }}>
        {error ? <RpcNote raw={error} testID="chat-error" /> : null}
        {!online ? <p className="composer-note" role="status" data-testid="composer-offline">{queued.length > 0 ? W.composer.queued(queued.length) : W.composer.offline}</p> : queued.length > 0 ? <p className="composer-note" role="status" data-testid="composer-queued">{W.composer.queued(queued.length)}</p> : null}
        {/* IDX-1256: one raised box. The field on top; the bar under it: + (add) at the left, what the chat runs on, then the mic and Send.
            Recording a voice note is a state of this box: the lane covers it (Cancel at the left, timer and level, Done where Send is). */}
        <div className="composer-box" data-testid="composer-box">
          <VoiceLane v={voice} />
          <Input type="file" accept={PHONE_REMOTE.attachments.types.join(',')} multiple hidden style={{ display: 'none' }} data-testid="photo-input" aria-label={W.composer.photo}
            onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ''; void photos.add(f); }} />
          {photos.items.length > 0 || photos.notice ? (
            <div className="photo-strip" data-testid="photo-strip">
              {photos.items.map((p, i) => (
                <span key={p.key} className="photo-chip" data-testid="photo-chip" data-status={p.status}>
                  {p.url ? <img src={p.url} alt={W.composer.photoLabel(i + 1)} /> : <span className="photo-wait" role="status">{W.composer.photoSending}</span>}
                  <IconButton round="quiet" className="photo-x" data-testid="photo-remove" aria-label={W.composer.photoRemove} onClick={() => photos.remove(p.key)}><Icon name="x" /></IconButton>
                </span>
              ))}
              {photos.failed || photos.notice ? <p className="composer-note" role="alert" data-testid="photo-error">{photos.failed ?? photos.notice}</p> : null}
            </div>
          ) : null}
          <Textarea bare aria-label={A.messagePlaceholder} placeholder={A.messagePlaceholder} rows={1} value={text} disabled={macOnly !== null} data-testid="composer"
            onChange={(e) => setText(e.target.value)} enterKeyHint="send" />
          <div className="composer-bar">
            <IconButton round="quiet" className="composer-add" data-testid="composer-add" aria-label={W.composer.add} aria-expanded={adding} onClick={() => setAdding(true)}><Icon name="plus" /></IconButton>
            {session ? (
              <span className="composer-runs">
                {/* IDX-1689: the model of a started chat. A chat the Mac would refuse (terminal, billed account, Antigravity, an older Mac) shows it as text. */}
                {macModelPick === true && modelPick.kind !== 'text' ? (
                  <Chip inline variant="value" data-testid="model-button" aria-expanded={pickingModel} aria-label={`${PHONE_NATIVE.chat.modelPick.title}: ${shortModel(session.model) ?? PHONE_NATIVE.chat.modelFallback}`} disabled={!online} onClick={() => setPickingModel((v) => !v)}>
                    <ModelMark session={session} />
                    <span>{shortModel(session.model) ?? PHONE_NATIVE.chat.modelFallback}</span>
                  </Chip>
                ) : (
                  <span className="mode-inline" data-kit="chip" data-variant="value" data-testid="model-button" title={modelPick.kind === 'text' ? modelPick.reason : undefined} aria-label={`${PHONE_REMOTE.v2.newChat.model}: ${shortModel(session.model) ?? PHONE_NATIVE.chat.modelFallback}`}>
                    <ModelMark session={session} />
                    {shortModel(session.model) ?? PHONE_NATIVE.chat.modelFallback}
                  </span>
                )}
                <Chip inline variant="value" data-testid="mode-button" aria-expanded={picking} aria-label={`${A.changeMode}: ${permissionModeInfo((session.permissionMode ?? 'ask') as PermissionModeId).label}`} onClick={() => setPicking((v) => !v)}>
                  <span>{permissionModeInfo((session.permissionMode ?? 'ask') as PermissionModeId).label}</span>
                </Chip>
              </span>
            ) : <span className="composer-runs" />}
            {/* The mic slot: a voice note (IDX-1247) where the browser can record, else dictation; left of Send. */}
            <span className="composer-mic" data-slot="mic">
              {macVoice === false ? null : canRecord() && voiceOk !== false ? <VoiceMic v={voice} /> : canDictate ? <IconButton round="quiet" className={`dictate-btn${hearing ? ' is-hot' : ''}`} data-testid="dictate" aria-pressed={hearing} aria-label={hearing ? W.composer.dictateStop : W.composer.dictate} onClick={dictate}><Icon name="mic" /></IconButton> : null}
            </span>
            {/* Ticket 1692: empty box while working = Stop; typed text = Send, and Stop stays beside it as its own button (the Mac reads the message in the same turn). */}
            {working && text.trim()
              ? <IconButton type="button" round="quiet" className="composer-stop-mini" data-testid="stop" aria-label={PHONE_WORDS.buttons.stop} onClick={stop}><span className="stop-glyph" aria-hidden /></IconButton>
              : null}
            {working && !text.trim()
              ? <Button type="button" className="composer-stop" data-testid="stop" aria-label={PHONE_WORDS.buttons.stop} onClick={stop}><span className="stop-glyph" aria-hidden />{PHONE_WORDS.buttons.stop}</Button>
              : <IconButton type="submit" round="primary" className="composer-send" data-testid="send" aria-label={PHONE_WORDS.buttons.send} disabled={sending || photos.busy || !text.trim() || macOnly !== null}><Icon name="up" /></IconButton>}
          </div>
        </div>
      </form>
      </div>
    </main>
  );
}
