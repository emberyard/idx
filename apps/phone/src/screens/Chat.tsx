import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { GLOSSARY, LONG_CHAT, PHONE_REMOTE, UNITS, bypassConfirmedFor, permissionModeInfo, type PermissionModeId } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { repairReplays } from '@idx/protocol/replay-repair';
import type { Message } from '@idx/protocol/schemas';
import { isReachabilityError, queueSend } from '@idx/phone-core';
import { hrefOf, loadChat, loadResult, loadSafety, useConn } from '../app';
import { enqueue, readOutbox, writeOutbox } from '../outbox';
import { prependChat, upsertSession, usePhone } from '../store';
import { MessageView, RichText, resultsOf } from '../parts/Message';
import { useWide } from './Home';
import { PermissionCard } from '../parts/PermissionCard';
import { ResultCard, resultRepeats } from '../parts/ResultCard';
import { ResultDetail } from '../parts/ResultDetail';
import { useV2 } from '../v2';
import { BypassSheet, Header, ModeBadge, ago, statusWord, useCliName, when } from '../parts/ui';
import { Icon } from '../parts/icons';
import { Skeleton } from './Home';
import { stepTitle } from '../steps';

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

/**
 * IDX-922: the live line of a running turn: how long since you sent it and the last step it took ("Working · 2m · Edited Usage.tsx"),
 * instead of a bare grey "Working". Pure, so a test can pin it.
 */
const WorkingLine = memo(function WorkingLine({ messages }: { messages: readonly Message[] }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), UNITS.secondMs * 15);
    return () => window.clearInterval(t);
  }, []);
  return <p className="working" role="status" data-testid="working"><span className="pulse" aria-hidden />{workingLine(messages, now)}</p>;
});

export function workingLine(messages: readonly Message[], now: number): string {
  let since: number | null = null;
  let step: string | null = null;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (step === null && m.role === 'assistant') {
      for (let j = m.parts.length - 1; j >= 0 && step === null; j--) {
        const part = m.parts[j]!;
        if (part.type === 'tool_use') step = stepTitle(part.name, part.input);
      }
    }
    // A line still waiting in the queue is not the turn that is running.
    if (m.role === 'user' && m.queued) continue;
    if (m.role === 'user') { since = m.ts; break; }
  }
  return [A.working, since !== null && now - since >= UNITS.secondMs ? ago(since, now) : null, step].filter(Boolean).join(' · ');
}

/** One chat: its messages (live), what it waits on, and the message box (Stop while it works). */
export function ChatScreen({ id }: { id: string }) {
  const conn = useConn();
  const session = usePhone((s) => s.sessions[id]);
  const project = usePhone((s) => (session ? s.projects.find((p) => p.id === session.projectId) : undefined));
  const chat = usePhone((s) => s.chats[id]);
  const online = usePhone((s) => s.conn === 'online');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [queued, setQueued] = useState<readonly string[]>(() => readOutbox()[id] ?? []);
  const flushing = useRef(false);
  const [hearing, setHearing] = useState(false);
  const [atEnd, setAtEnd] = useState(true);
  const ear = useRef<SpeechRec | null>(null);
  const canDictate = typeof window !== 'undefined' && ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window);
  const [more, setMore] = useState(true);
  const [earlier, setEarlier] = useState(false);
  const [follow, setFollow] = useState(false);
  const [stopping, setStopping] = useState(false);
  const safety = usePhone((s) => s.safety);
  const [picking, setPicking] = useState(false);
  const [pickingModel, setPickingModel] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const modelList = useV2((s) => (session?.profileId ? s.models[session.profileId] : undefined));
  useEffect(() => { if (session?.profileId) void loadModels(conn, session.profileId); }, [conn, session?.profileId]);

  // IDX-679: switch this chat's mode (the same call the desktop makes). Bypass first asks, once per project, as on the desktop.
  const setMode = async (mode: string, confirmBypass = false) => {
    setPicking(false);
    setError(null);
    try {
      const next = await conn.call('session.setMode', { id, mode: mode as PermissionModeId, ...(confirmBypass ? { confirmBypass: true } : {}) });
      upsertSession(next);
      void loadSafety(conn);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const chooseMode = (mode: string) => {
    if (!online) return;
    if (mode === 'bypass' && session && !bypassConfirmedFor(safety, session.projectId)) { setPicking(false); setConfirming(true); return; }
    void setMode(mode);
  };
  const chooseModel = async (model: string) => {
    setPickingModel(false);
    setError(null);
    try {
      const next = await conn.call('session.setModel', { id, model });
      upsertSession(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const modelName = session?.model ? (modelList?.models.find((m) => m.value === session.model)?.displayName || session.model) : PHONE_REMOTE.v2.newChat.modelDefault;
  const list = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const stick = useRef(true);
  useEffect(() => {
    if (!picking && !confirming) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setPicking(false);
      setConfirming(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [picking, confirming]);
  useEffect(() => { if (follow) box.current?.focus(); }, [follow]);

  useEffect(() => {
    if (!online) return;
    void loadChat(conn, id).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [conn, id, online]);

  // IDX-674 P0: the result card follows the chat: read again whenever a turn ends (status leaves working) or the socket comes back.
  const status = session?.status;
  const result = usePhone((s) => s.results?.[id] ?? null);
  const resultFailed = usePhone((s) => s.resultFailed?.[id] ?? false);
  const [resultTry, setResultTry] = useState(0);
  const v2On = useV2((s) => s.on);
  useEffect(() => {
    if (!online || status === 'working') return;
    void loadResult(conn, id, v2On);
  }, [conn, id, online, status, v2On, resultTry]);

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
  const [tail, setTail] = useState<number>(LONG_CHAT.tailRows);
  useEffect(() => { setTail(LONG_CHAT.tailRows); }, [id]);
  const start = Math.max(0, messages.length - tail);
  const visible = start === 0 ? messages : messages.slice(start);
  let replyText = '';
  if (result) {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (!m || m.role !== 'assistant') continue;
      for (const p of m.parts) if (p.type === 'text') replyText += (replyText ? '\n' : '') + p.text;
      replyText = replyText.trim();
      break;
    }
  }
  const repeats = resultRepeats(result?.spokenSummary, replyText);
  const results = useMemo(() => resultsOf(messages), [messages]);
  const streaming = Object.values(chat?.streaming ?? {}).filter((t) => t.trim());
  let streamChars = 0;
  for (const part of streaming) streamChars += part.length;
  const pending = chat?.pending ?? [];
  const openPending = [...pending].filter((p) => !p.resolvedAs).sort((a, b) => a.ts - b.ts);
  const headPending = openPending[0];
  const restPending = openPending.slice(1);
  // A new request (or none) is the decision again. Typed text still keeps the box open.
  const pendingId = headPending?.id ?? '';
  useEffect(() => { setFollow(false); }, [pendingId]);

  useLayoutEffect(() => {
    const el = list.current;
    if (!el || !stick.current) return;
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (gap > 1) el.scrollTop = el.scrollHeight;
  }, [messages.length, streamChars, pending.length, result?.finishedAt]);

  const loadEarlier = async () => {
    const oldest = messages[0];
    if (!oldest || earlier) return;
    setEarlier(true);
    try {
      const page = await conn.call('session.messages', { id, beforeTs: oldest.ts, beforeId: oldest.id, limit: A.pageSize });
      if (page.messages.length < A.pageSize) setMore(false);
      stick.current = false;
      prependChat(id, page.messages);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setEarlier(false);
    }
  };

  const remember = (next: readonly string[]) => {
    setQueued(next);
    const all = readOutbox();
    writeOutbox({ ...all, [id]: next });
  };
  const submit = async (t: string, alreadyQueued = false): Promise<'sent' | 'queued' | 'failed'> => {
    setSending(true);
    setError(null);
    try {
      await conn.call('session.send', { id, input: { text: t } });
      stick.current = true;
      return 'sent';
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      if (alreadyQueued) return 'queued';
      if (isReachabilityError(raw)) {
        const next = queueSend(queued, t);
        if (next === queued) setError(W.composer.queueFull);
        else remember(next);
        return 'queued';
      }
      setError(raw);
      return 'failed';
    } finally {
      setSending(false);
    }
  };
  const send = async () => {
    const t = text.trim();
    if (!t || sending) return;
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
      if (how === 'sent') remember(queued.slice(1));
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
  const stop = () => {
    if (stopping) return;
    setStopping(true);
    void conn.call('session.interrupt', { id }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))).finally(() => setStopping(false));
  };

  const working = session?.status === 'working';
  const wide = useWide();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!working && !wide) return undefined;
    const t = setInterval(() => setNow(Date.now()), working ? UNITS.secondMs * 15 : 30_000);
    return () => clearInterval(t);
  }, [working]);
  const word = session ? statusWord(session.status) : null;
  const sessions = usePhone((s) => s.sessions);
  const waiting = usePhone((s) => s.waiting);
  const rail = Object.values(sessions).sort((a, b) => b.lastEventAt - a.lastEventAt).slice(0, 12);
  const desk = wide && rail.length > 1;
  return (
    <main className={`screen screen-chat${messages.length <= 4 && streaming.length === 0 ? ' chat-short' : ''}${desk ? ' is-desk' : ''}`}>
      <div className="desk-col">
      <Header back title={session?.title || GLOSSARY.newChat} subtitle={[word, session?.model, project?.name, agent].filter(Boolean).join(' · ')} />
      </div>
      {picking ? (
        <div className="sheet-back" role="presentation" onClick={() => setPicking(false)}>
          <fieldset className="sheet pick mode-pick" data-testid="mode-picker" onClick={(e) => e.stopPropagation()}>
            <legend>{A.mode}</legend>
            {PHONE_REMOTE.modes.map((m) => (
              <button key={m} type="button" className="choice" data-testid={`mode-${m}`} disabled={!online} aria-pressed={session?.permissionMode === m} onClick={() => chooseMode(m)}>
                <span>{permissionModeInfo(m).label}</span><small>{permissionModeInfo(m).description}</small>
              </button>
            ))}
          </fieldset>
        </div>
      ) : null}
      {confirming ? <BypassSheet onCancel={() => setConfirming(false)} onConfirm={() => { setConfirming(false); void setMode('bypass', true); }} /> : null}
      <div className="chat-body">
      {desk ? (
        <>
          <h2 className="desk-letter-title" dir="auto">{session?.title || GLOSSARY.newChat}</h2>
          {project?.name || agent || word ? <p className="desk-kicker">{[project?.name, agent, word].filter(Boolean).join(' · ')}</p> : null}
        </>
      ) : null}
      <div className="thread" ref={list} data-testid="thread"
        onScroll={(e) => { const el = e.currentTarget; const near = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX; stick.current = near; setAtEnd((prev) => (prev === near ? prev : near)); }}>
        {start > 0 ? <button type="button" className="btn btn-quiet load-earlier" onClick={() => setTail((t) => Math.min(messages.length, t + LONG_CHAT.tailPage))}>{LONG_CHAT.showEarlier}</button> : null}
        {chat?.loaded && more && start === 0 && messages.length >= A.pageSize ? <button type="button" className="btn btn-quiet load-earlier" onClick={() => void loadEarlier()}>{A.loadEarlier}</button> : null}
        <div className="thread-fill">
        {!chat?.loaded && messages.length === 0 ? (online ? <Skeleton rows={2} /> : queued.length > 0 ? null : <p className="empty" data-testid="chat-unknown">{W.mac.chatUnknown}</p>) : null}
        {visible.map((m) => <MessageView key={m.id} m={m} results={results} />)}
        {streaming.map((t, i) => <div key={streaming.length === 1 ? 'live' : `live-${i}`} className="msg msg-agent msg-streaming"><RichText text={t} /></div>)}
        {working && streaming.length === 0 ? <WorkingLine messages={messages} /> : null}
        {pending.map((p) => <PermissionCard key={p.id} p={p} sessionId={id} />)}
        {result && !working && pending.length === 0 ? (v2On ? <ResultDetail result={result} loading={!result.detail} repeats={repeats} /> : <ResultCard result={result} repeats={repeats} />) : null}
        </div>
      </div>
      {atEnd ? null : <button type="button" className="jump" data-testid="jump-latest" onClick={() => { stick.current = true; setAtEnd(true); list.current?.scrollTo({ top: list.current.scrollHeight }); }}>{W.jumpLatest}</button>}
      <form className="composer" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        {error ? <p className="error-text" role="alert">{error}</p> : null}
        {!online ? <p className="composer-note" role="status" data-testid="composer-offline">{queued.length > 0 ? W.composer.queued(queued.length) : W.composer.offline}</p> : queued.length > 0 ? <p className="composer-note" role="status" data-testid="composer-queued">{W.composer.queued(queued.length)}</p> : null}
        <div className="composer-row">
          {session ? (
            <button type="button" className="mode-inline" data-testid="mode-button" aria-label={`${A.changeMode}: ${permissionModeInfo((session.permissionMode ?? 'ask') as PermissionModeId).label}`} onClick={() => setPicking((v) => !v)}>
              <ModeBadge mode={session.permissionMode} projectId={session.projectId} />
              <span className="mode-word">{permissionModeInfo((session.permissionMode ?? 'ask') as PermissionModeId).label}</span>
            </button>
          ) : null}
          {canDictate ? <button type="button" className={`round-btn round-quiet dictate-btn${hearing ? ' is-hot' : ''}`} data-testid="dictate" aria-pressed={hearing} aria-label={hearing ? W.composer.dictateStop : W.composer.dictate} onClick={dictate}><Icon name="mic" /></button> : null}
          <textarea aria-label={A.messagePlaceholder} placeholder={A.messagePlaceholder} rows={1} value={text} data-testid="composer"
            onChange={(e) => setText(e.target.value)} enterKeyHint="send" />
          {working ? <button type="button" className="round-btn round-quiet" data-testid="stop" aria-label={W.composer.stop} onClick={stop}><Icon name="stop" /></button> : null}
          {text.trim() || sending ? <button type="submit" className="round-btn round-primary" data-testid="send" aria-label={W.composer.send} disabled={sending}><Icon name="up" /></button> : null}
        </div>
        )}
      </form>
      </div>
    </main>
  );
}


