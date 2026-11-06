import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { GLOSSARY, PHONE_CHAT_V2, PHONE_REMOTE, UNITS, bypassConfirmedFor, permissionModeInfo, type PermissionModeId } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { friendlyRpc } from '@idx/phone-core';
import { repairReplays } from '@idx/protocol/replay-repair';
import type { Message } from '@idx/protocol/schemas';
import { loadChat, loadResult, loadSafety, useConn } from '../app';
import { prependChat, upsertSession, usePhone } from '../store';
import { MessageView, RichText, resultsOf } from '../parts/Message';
import { PermissionCard } from '../parts/PermissionCard';
import { ResultCard, resultRepeats } from '../parts/ResultCard';
import { ResultDetail } from '../parts/ResultDetail';
import { useV2 } from '../v2';
import { BypassSheet, Header, ModeBadge, ago, startOf, statusWord, useCliName } from '../parts/ui';
import { Icon } from '../parts/icons';
import { Skeleton } from './Home';
import { stepTitle } from '../steps';

const A = PHONE_REMOTE.app;
const W = PHONE_WEB.copy;
const NEAR_BOTTOM_PX = 120;

/**
 * IDX-922: the live line of a running turn: how long since you sent it and the last step it took ("Working · 2m · Edited Usage.tsx"),
 * instead of a bare grey "Working". Pure, so a test can pin it.
 */
export function workingLine(messages: readonly Message[], now: number): string {
  let since: number | null = null;
  let step: string | null = null;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (step === null && m.role === 'assistant') {
      const last = [...m.parts].reverse().find((x) => x.type === 'tool_use');
      if (last && last.type === 'tool_use') step = stepTitle(last.name, last.input);
    }
    // A line still waiting in the queue is not the turn that is running.
    if (m.role === 'user' && m.queued) continue;
    if (m.role === 'user') { since = m.ts; break; }
  }
  return [A.working, since !== null && now - since >= UNITS.secondMs ? ago(since, now) : null, step].filter(Boolean).join(' · ');
}

function ChatError({ raw }: { raw: string }) {
  const said = friendlyRpc(raw);
  return (
    <p className="error-text" role="alert" data-testid="chat-error">
      {said.text}
      {said.detail !== said.text ? <details><summary>{PHONE_CHAT_V2.copy.details}</summary><span data-testid="chat-error-raw">{raw}</span></details> : null}
    </p>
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
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(true);
  const [earlier, setEarlier] = useState(false);
  const [follow, setFollow] = useState(false);
  const [stopping, setStopping] = useState(false);
  const safety = usePhone((s) => s.safety);
  const [picking, setPicking] = useState(false);
  const [confirming, setConfirming] = useState(false);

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
  const lastReply = [...messages].reverse().find((m) => m.role === 'assistant');
  const replyText = lastReply?.parts.map((p) => (p.type === 'text' ? p.text : '')).join('\n') ?? '';
  const repeats = resultRepeats(result?.spokenSummary, replyText);
  const results = useMemo(() => resultsOf(messages), [messages]);
  const streaming = Object.values(chat?.streaming ?? {}).filter((t) => t.trim());
  const pending = chat?.pending ?? [];
  const openPending = [...pending].filter((p) => !p.resolvedAs).sort((a, b) => a.ts - b.ts);
  const headPending = openPending[0];
  const restPending = openPending.slice(1);
  // A new request (or none) is the decision again. Typed text still keeps the box open.
  const pendingId = headPending?.id ?? '';
  useEffect(() => { setFollow(false); }, [pendingId]);

  useLayoutEffect(() => {
    const el = list.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages.length, streaming.join('').length, pending.length, result?.finishedAt]);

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

  const send = async () => {
    const t = text.trim();
    if (!t || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setError(null);
    try {
      await conn.call('session.send', { id, input: { text: t, ...(working || headPending ? { delivery: 'queue' } : {}) } });
      setText('');
      stick.current = true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    sendingRef.current = false;
    setSending(false);
  };
  const stop = () => {
    if (stopping) return;
    setStopping(true);
    void conn.call('session.interrupt', { id }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))).finally(() => setStopping(false));
  };

  const working = session?.status === 'working';
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!working) return undefined;
    const t = setInterval(() => setNow(Date.now()), UNITS.secondMs * 5);
    return () => clearInterval(t);
  }, [working]);
  const agent = useCliName(session);
  const word = session ? statusWord(session.status) : null;

  return (
    <main className="screen screen-chat">
      <Header back title={session?.title || GLOSSARY.newChat} subtitle={[project?.name, agent, word].filter(Boolean).join(' · ')}
        action={session ? (
          <button type="button" className="chip-btn mode-btn" data-testid="mode-button" disabled={!online} aria-label={`${A.changeMode}: ${permissionModeInfo((session.permissionMode ?? 'ask') as PermissionModeId).label}`} onClick={() => setPicking((v) => !v)}>
            <ModeBadge mode={session.permissionMode} projectId={session.projectId} />
            {session.permissionMode === startOf(safety, session.projectId) || !session.permissionMode ? <span>{permissionModeInfo((session.permissionMode ?? 'ask') as PermissionModeId).label}</span> : null}
          </button>
        ) : undefined} />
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
      <div className="thread" ref={list} data-testid="thread"
        onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX; }}>
        {chat?.loaded && more && messages.length >= A.pageSize ? <button type="button" className="btn btn-quiet load-earlier" aria-busy={earlier} disabled={earlier || !online} onClick={() => void loadEarlier()}>{A.loadEarlier}</button> : null}
        {!chat?.loaded && messages.length === 0 ? (online ? <Skeleton rows={2} /> : <p className="empty" data-testid="chat-unknown">{W.mac.chatUnknown}</p>) : null}
        {messages.map((m) => <MessageView key={m.id} m={m} results={results} />)}
        {streaming.map((t, i) => <div key={i} className="msg msg-agent msg-streaming"><RichText text={t} /></div>)}
        {restPending.map((p) => <PermissionCard key={p.id} p={p} sessionId={id} />)}
        {resultFailed && !result && !working && openPending.length === 0 ? (
          <p className="error-text" role="alert" data-testid="result-failed">{PHONE_REMOTE.v2.result.detailsFailed} <button type="button" className="btn btn-small btn-quiet" data-testid="result-retry" onClick={() => setResultTry((n) => n + 1)}>{W.mac.retry}</button></p>
        ) : null}
        {result && !working && openPending.length === 0 ? (v2On ? <ResultDetail result={result} loading={!result.detail && !resultFailed} repeats={repeats} /> : <ResultCard result={result} repeats={repeats} />) : null}
      </div>
      {working ? <p className="working working-pin" role="status" data-testid="working"><span className="status-mark" aria-hidden />{workingLine(messages, now)}</p> : null}
      <form className="composer" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        {error ? <ChatError raw={error} /> : null}
        {headPending ? <div className="composer-decision" data-testid="composer-decision"><PermissionCard p={headPending} sessionId={id} dock /></div> : null}
        {restPending.length > 0 ? <p className="composer-note" data-testid="more-below">{W.composer.moreBelow(restPending.length)}</p> : null}
        {!online ? <p className="composer-note" role="status" data-testid="composer-offline">{W.composer.offline}</p> : null}
        {headPending && !follow && !text && !working && online ? (
          <button type="button" className="btn btn-quiet follow-up" data-testid="add-follow-up" onClick={() => setFollow(true)}>{W.composer.followUp}</button>
        ) : headPending && !follow && !text && !working ? null : (
        <div className="composer-row">
          <textarea ref={box} aria-label={headPending ? W.composer.afterAnswer : A.messagePlaceholder} placeholder={headPending ? W.composer.afterAnswer : A.messagePlaceholder} rows={1} value={text} data-testid="composer"
            readOnly={!online} onChange={(e) => setText(e.target.value)} enterKeyHint="send" aria-keyshortcuts="Control+Enter Meta+Enter"
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && online && !sending && text.trim()) { e.preventDefault(); void send(); } }} />
          {working ? <button type="button" className="round-btn round-quiet" data-testid="stop" aria-label={W.composer.stop} disabled={stopping} onClick={stop}><Icon name="stop" /></button> : null}
          {working && !text.trim() ? null : <button type="submit" className="round-btn round-primary" data-testid="send" aria-label={working ? W.composer.queue : W.composer.send} disabled={!online || sending || !text.trim()}><Icon name="up" /></button>}
        </div>
        )}
      </form>
    </main>
  );
}
