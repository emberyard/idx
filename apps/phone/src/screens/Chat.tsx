import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { GLOSSARY, LONG_CHAT, PHONE_REMOTE, UNITS, bypassConfirmedFor, permissionModeInfo, type PermissionModeId } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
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
    if (m.role === 'user') { since = m.ts; break; }
  }
  return [A.working, since !== null && now - since >= UNITS.secondMs ? ago(since, now) : null, step].filter(Boolean).join(' · ');
}

/** Title and mode. A token in the thread does not redraw this row. */
const ChatTop = memo(function ChatTop({ title, subtitle, mode, projectId, homeMode, onToggle }: {
  title: string;
  subtitle: string;
  mode: string | undefined;
  projectId: string;
  homeMode: string | undefined;
  onToggle: () => void;
}) {
  const label = permissionModeInfo((mode ?? 'ask') as PermissionModeId).label;
  return (
    <Header back title={title} subtitle={subtitle}
      action={
        <button type="button" className="chip-btn mode-btn" data-testid="mode-button" aria-label={`${A.changeMode}: ${label}`} onClick={onToggle}>
          <ModeBadge mode={mode} projectId={projectId} />
          {mode === homeMode || !mode ? <span>{label}</span> : null}
        </button>
      } />
  );
});

/** One chat: its messages (live), what it waits on, and the message box (Stop while it works). */
export function ChatScreen({ id }: { id: string }) {
  const conn = useConn();
  const session = usePhone((s) => s.sessions[id]);
  const project = usePhone((s) => (session ? s.projects.find((p) => p.id === session.projectId) : undefined));
  const chat = usePhone((s) => s.chats[id]);
  const online = usePhone((s) => s.conn === 'online');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(true);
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
    if (mode === 'bypass' && session && !bypassConfirmedFor(safety, session.projectId)) { setPicking(false); setConfirming(true); return; }
    void setMode(mode);
  };
  const list = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    if (!online) return;
    void loadChat(conn, id).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [conn, id, online]);

  // IDX-674 P0: the result card follows the chat: read again whenever a turn ends (status leaves working) or the socket comes back.
  const status = session?.status;
  const result = usePhone((s) => s.results?.[id] ?? null);
  const v2On = useV2((s) => s.on);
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

  const rawMessages = chat?.messages;
  const messages = useMemo(() => repairReplays(rawMessages ?? []).messages, [rawMessages]); // IDX-953: replayed rows shown once, as in the window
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

  useLayoutEffect(() => {
    const el = list.current;
    if (!el || !stick.current) return;
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (gap > 1) el.scrollTop = el.scrollHeight;
  }, [messages.length, streamChars, pending.length, result?.finishedAt]);

  const loadEarlier = async () => {
    const oldest = messages[0];
    if (!oldest) return;
    const page = await conn.call('session.messages', { id, beforeTs: oldest.ts, beforeId: oldest.id, limit: A.pageSize });
    if (page.messages.length < A.pageSize) setMore(false);
    stick.current = false;
    prependChat(id, page.messages);
  };

  const send = useCallback(async () => {
    const t = text.trim();
    if (!t) return;
    setSending(true);
    setError(null);
    try {
      await conn.call('session.send', { id, input: { text: t } });
      setText('');
      stick.current = true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setSending(false);
  }, [text, conn, id]);
  const stop = useCallback(() => { void conn.call('session.interrupt', { id }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))); }, [conn, id]);

  const working = session?.status === 'working';
  const agent = useCliName(session);
  // The thread line already says Working. The subtitle does not say it again.
  const word = session && !working ? statusWord(session.status) : null;
  const toggleMode = useCallback(() => setPicking((v) => !v), []);

  return (
    <main className="screen screen-chat">
      {session ? <ChatTop title={session.title || GLOSSARY.newChat} subtitle={[project?.name, agent, word].filter(Boolean).join(' · ')} mode={session.permissionMode} projectId={session.projectId} homeMode={startOf(safety, session.projectId)} onToggle={toggleMode} /> : <Header back title={GLOSSARY.newChat} />}
      {picking ? (
        <div className="sheet-back" role="presentation" onClick={() => setPicking(false)}>
          <fieldset className="sheet pick mode-pick" data-testid="mode-picker" onClick={(e) => e.stopPropagation()}>
            <legend>{A.mode}</legend>
            {PHONE_REMOTE.modes.map((m) => (
              <button key={m} type="button" className="choice" data-testid={`mode-${m}`} aria-pressed={session?.permissionMode === m} onClick={() => chooseMode(m)}>
                <span>{permissionModeInfo(m).label}</span><small>{permissionModeInfo(m).description}</small>
              </button>
            ))}
          </fieldset>
        </div>
      ) : null}
      {confirming ? <BypassSheet onCancel={() => setConfirming(false)} onConfirm={() => { setConfirming(false); void setMode('bypass', true); }} /> : null}
      <div className="thread" ref={list} data-testid="thread"
        onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX; }}>
        {start > 0 ? <button type="button" className="btn btn-quiet load-earlier" onClick={() => setTail((t) => Math.min(messages.length, t + LONG_CHAT.tailPage))}>{LONG_CHAT.showEarlier}</button> : null}
        {chat?.loaded && more && start === 0 && messages.length >= A.pageSize ? <button type="button" className="btn btn-quiet load-earlier" onClick={() => void loadEarlier()}>{A.loadEarlier}</button> : null}
        {!chat?.loaded && messages.length === 0 ? (online ? <Skeleton rows={2} /> : <p className="empty" data-testid="chat-unknown">{W.mac.chatUnknown}</p>) : null}
        {visible.map((m) => <MessageView key={m.id} m={m} results={results} />)}
        {streaming.map((t, i) => <div key={streaming.length === 1 ? 'live' : `live-${i}`} className="msg msg-agent msg-streaming"><RichText text={t} /></div>)}
        {working && streaming.length === 0 ? <WorkingLine messages={messages} /> : null}
        {pending.map((p) => <PermissionCard key={p.id} p={p} sessionId={id} />)}
        {result && !working && pending.length === 0 ? (v2On ? <ResultDetail result={result} loading={!result.detail} repeats={repeats} /> : <ResultCard result={result} repeats={repeats} />) : null}
      </div>
      <PhoneBox text={text} setText={setText} error={error} online={online} sending={sending} working={!!working} onSend={send} onStop={stop} />
    </main>
  );
}

/** The message box stays mounted while the thread streams. Props change only when the draft, the link, or working does. */
const PhoneBox = memo(function PhoneBox({ text, setText, error, online, sending, working, onSend, onStop }: {
  text: string;
  setText: (v: string) => void;
  error: string | null;
  online: boolean;
  sending: boolean;
  working: boolean;
  onSend: () => void;
  onStop: () => void;
}) {
  return (
    <form className="composer" onSubmit={(e) => { e.preventDefault(); void onSend(); }}>
      {error ? <p className="error-text" role="alert">{error}</p> : null}
      {!online ? <p className="composer-note" role="status" data-testid="composer-offline">{W.composer.offline}</p> : null}
      <div className="composer-row">
        <textarea aria-label={A.messagePlaceholder} placeholder={A.messagePlaceholder} rows={1} value={text} data-testid="composer"
          onChange={(e) => setText(e.target.value)} enterKeyHint="send" />
        {working ? <button type="button" className="round-btn round-quiet" data-testid="stop" aria-label={W.composer.stop} onClick={onStop}><Icon name="stop" /></button> : null}
        {!working || text.trim() ? <button type="submit" className="round-btn round-primary" data-testid="send" aria-label={W.composer.send} disabled={!online || sending || !text.trim()}><Icon name="up" /></button> : null}
      </div>
    </form>
  );
});
