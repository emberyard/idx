import { createContext, memo, useContext, useEffect, useMemo, useState } from 'react';
import { Image, Share, StyleSheet, View } from 'react-native';
import { commentRef, rpcReason, stepTitleNow, type ChatRow, type OutgoingMessage, type ThreadItem, type ToolCardData } from '@idx/phone-core';
import { limitWhenLabel } from '@idx/protocol/config-limit-continue';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { PHONE_CHAT_V2, PHONE_REMOTE, SENDING, UNITS } from '@idx/protocol/config';
import { BrandMark, isBrandIcon } from '../BrandMark';
import { PERF_ON, perfCount } from '../perfCount';
import { HIT, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { s } from '../ui';
import { Bubble, Button, ContextMenu, EnterFade, Press, T, TextButton, WorkLine } from '../kit';
import { Prose, copyText } from '../screens/ChatParts';
import { ThreadPicture } from './ThreadPicture';
import { ToolCard } from './ToolCard';

const C = PHONE_CHAT_V2.copy;
const W = PHONE_CHAT.copy;

/** How long a running turn has gone, the same shape as the phone web line: 42s, 4m 07s, 16m, 1h 05m. */
export function elapsed(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  if (m < 10) return `${m}m ${String(sec % 60).padStart(2, '0')}s`;
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${String(m % 60).padStart(2, '0')}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

/** IDX-1185 PH-40: the live line. The running step in present tense, then how long this turn has run. */
export function workingParts(messages: readonly { role: string; ts: number }[], cards: readonly ToolCardData[], now: number): { step: string; age: string | null } {
  const since = messages.findLast((m) => m.role === 'user' && !(m as { queued?: boolean }).queued)?.ts ?? null;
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

/** Who is answering in this chat: the agent's mark, its name and the model, drawn once per turn as the small line above the answer. */
export const AgentWho = createContext<{ kind?: string | undefined; who?: string | undefined; model?: string | undefined }>({});

type UserItem = Extract<ThreadItem, { kind: 'user' }>;
/** What the buttons under a paused message do. One object that never changes, so a row is not drawn again because of it. */
export interface PausedActions { resume: (keys: readonly string[]) => void; edit: (item: UserItem) => void; remove: (key: string) => void }
export const PausedCtx = createContext<{ on: PausedActions; off: boolean; keys: readonly string[] } | null>(null);

/**
 * One row of the thread. Drawn again only when its row object changes (`chatRows` keeps the object of a row that did not). `fresh`: it arrived while the
 * chat was open, so it fades in; decided once, when the row mounts.
 */
export const ThreadRow = memo(function ThreadRow({ row, fresh = false }: { row: ChatRow; fresh?: boolean }) {
  if (PERF_ON) perfCount.rows += 1;
  return <EnterFade animate={fresh} style={gapOf(row)}><RowBody row={row} /></EnterFade>;
}, (a, b) => a.row === b.row);

/** The room above a row: most before the person's message, a clear step to the answer, one paragraph's worth between texts. */
function gapOf(row: ChatRow) {
  if (row.kind === 'user') return st.turn;
  if (row.lead) return st.lead;
  return row.kind === 'prose' || row.kind === 'picture' || row.kind === 'failed' || row.kind === 'note' ? st.text : st.line;
}

function RowBody({ row }: { row: ChatRow }) {
  if (row.kind === 'user') return row.item.paused ? <PausedRow item={row.item} /> : <UserRow item={row.item} />;
  if (!row.lead) return <AgentRow row={row} />;
  return <View style={st.answer}><AnswerLabel /><AgentRow row={row} /></View>;
}

function AgentRow({ row }: { row: Exclude<ChatRow, { kind: 'user' }> }) {
  const { c } = useTheme();
  if (row.kind === 'prose') return <AnswerText text={row.text} answer={row.answer} live={row.live} />;
  if (row.kind === 'steps') return <WorkLine testID="tool-fold" label={row.label}>{row.cards.map((card) => <ToolCard key={card.id} card={card} />)}</WorkLine>;
  if (row.kind === 'failed') return <ToolCard card={row.card} />;
  if (row.kind === 'picture') return <ThreadPicture messageId={row.messageId} index={row.index} name={row.name} />;
  if (row.kind === 'summary') return <T style={[TYPE.meta, { color: c['ink-3'] }]} testID="turn-summary">{row.text}</T>;
  return <T style={[TYPE.secondary, { color: row.tone === 'error' ? c['danger-text'] : row.tone === 'warning' ? c['attn-text'] : c['ink-2'] }]}>{row.text}</T>;
}

/** A piece of the agent's text. Long-press: Copy answer (the whole message) and Share. */
function AnswerText({ text, answer, live }: { text: string; answer: string; live: boolean }) {
  const items = useMemo(() => [
    { id: 'copy', title: C.copyAnswer, icon: 'copy' as const, onPress: () => void copyText(answer).catch(() => undefined) },
    { id: 'share', title: C.share, icon: 'share' as const, onPress: () => void Share.share({ message: answer }).catch(() => undefined) },
  ], [answer]);
  return (
    <ContextMenu triggerTestID="msg-agent" opensOn="manual" items={items}>
      {(open) => <AnswerProse text={text} live={live} open={open} />}
    </ContextMenu>
  );
}
/** `open` is a new function on every draw of the menu; the text below keeps the first one so its blocks are not drawn again. */
function AnswerProse({ text, live, open }: { text: string; live: boolean; open: () => void }) {
  const [onMenu] = useState(() => open);
  return <Prose text={text} live={live} onMenu={onMenu} />;
}

function AnswerLabel() {
  const { c } = useTheme();
  const { kind, who, model } = useContext(AgentWho);
  if (!who) return null;
  return (
    <View style={st.who} testID="answer-label">
      {kind && isBrandIcon(kind) ? <BrandMark id={kind} size={16} /> : null}
      <T style={[TYPE.metaStrong, s.shrink, { color: c['ink-2'] }]} numberOfLines={1} cutOk>{who}{model ? <T style={[TYPE.meta, { color: c['ink-3'] }]}>{`  ${model}`}</T> : null}</T>
    </View>
  );
}

export function UserRow({ item }: { item: UserItem }) {
  const { c } = useTheme();
  // Line comments sent from the Mac are one "Review comments (n)" bubble; the note put in front of a message after a revert is a muted line.
  return (
    <View style={st.user}>
      {item.agentNote ? <AgentNote label={item.agentNote.label} note={item.agentNote.note} /> : null}
      {item.pictures?.map((pic) => <ThreadPicture key={pic.index} messageId={item.key} index={pic.index} name={pic.name} align="flex-end" />)}
      {item.text ? (
        <Bubble testID="msg-user">
          {item.comments ? <ReviewBubble comments={item.comments} text={item.text} /> : <Prose text={item.text} color={c['foreground-strong']} />}
        </Bubble>
      ) : null}
      {item.files?.map((f, i) => <T key={i} style={[TYPE.meta, { color: c['ink-3'] }]}>{[f.name, f.mark].filter(Boolean).join(' \u00b7 ')}</T>)}
    </View>
  );
}

/** ticket 1878: a message the Mac kept and never read. It stays in its place with Resume, Edit and Remove. */
function PausedRow({ item }: { item: UserItem }) {
  const { c } = useTheme();
  const ctx = useContext(PausedCtx);
  const P = SENDING.paused;
  const pictures = (item.pictures?.length ?? 0) + (item.files?.length ?? 0) > 0;
  const off = !ctx || ctx.off;
  const keys = ctx?.keys ?? [];
  return (
    <View testID={`paused-${item.key}`} style={st.user}>
      <UserRow item={item} />
      <T style={[TYPE.meta, { color: c['ink-3'] }]}>{item.paused?.resumeAt !== undefined ? P.sendsAt(limitWhenLabel(item.paused.resumeAt)) : P.label}</T>
      {pictures ? <T style={[TYPE.meta, { color: c['ink-3'] }]}>{P.picturesOnMac}</T> : null}
      <View style={st.actions}>
        {pictures ? null : <TextButton inline label={P.resume} disabled={off} onPress={() => ctx?.on.resume([item.key])} testID={`paused-resume-${item.key}`} />}
        {!pictures && keys.length > 1 && keys.at(-1) === item.key ? <TextButton inline label={P.resumeAll} disabled={off} onPress={() => ctx?.on.resume(keys)} testID="paused-resume-all" /> : null}
        {pictures ? null : <TextButton inline label={P.edit} disabled={off} onPress={() => ctx?.on.edit(item)} testID={`paused-edit-${item.key}`} />}
        <TextButton inline label={P.remove} disabled={off} onPress={() => ctx?.on.remove(item.key)} testID={`paused-remove-${item.key}`} />
      </View>
    </View>
  );
}

/** Messages the Mac holds until the agent reads them: the words, and Edit and Remove under each. */
export function QueuedRows({ items, off, onEdit, onRemove }: { items: readonly UserItem[]; off: boolean; onEdit: (item: UserItem) => void; onRemove: (key: string) => void }) {
  const { c } = useTheme();
  if (items.length === 0) return null;
  return (
    <>
      {items.map((item) => (
        <View key={item.key} testID={`queued-${item.key}`} style={[st.turn, st.user]}>
          <UserRow item={item} />
          <View style={st.actions}>
            <T style={[TYPE.meta, { color: c['ink-3'] }]}>{PHONE_WEB.copy.willSend}</T>
            <TextButton inline label={PHONE_WEB.copy.editQueued} disabled={off} onPress={() => onEdit(item)} testID={`queue-edit-${item.key}`} />
            <TextButton inline label={PHONE_WEB.copy.removeQueued} disabled={off} onPress={() => onRemove(item.key)} testID={`queue-remove-${item.key}`} />
          </View>
        </View>
      ))}
    </>
  );
}

/**
 * Ticket 1899: a message on its way, in its bubble from the frame Send was pressed. Under it nothing while it goes fast; "Sending" when it takes
 * longer; its wait while the Mac is away; and a send the Mac refused with its reason, Retry and Edit. A waiting one whose try was cut (`triedAt`)
 * may be on the Mac already, so it is not offered back.
 */
export const OutgoingRow = memo(function OutgoingRow({ m, online, onRetry, onEdit, onRemove }: { m: OutgoingMessage; online: boolean; onRetry: (id: string) => void; onEdit: (id: string) => void; onRemove: (id: string) => void }) {
  const { c } = useTheme();
  const slow = useLater(m.state === 'sending' || m.state === 'queued', PHONE_CHAT.sendingAfterMs);
  return (
    <View style={[st.turn, st.user]} testID="outgoing">
      {m.pictures.length > 0 ? (
        <View style={st.sent}>{m.pictures.map((p) => <Image key={p.uri} source={{ uri: p.uri }} style={[st.sentPicture, { backgroundColor: c.fill }]} resizeMode="cover" accessibilityIgnoresInvertColors />)}</View>
      ) : null}
      {m.text ? <Bubble testID="msg-user"><Prose text={m.text} color={c['foreground-strong']} /></Bubble> : null}
      {m.state === 'failed' ? (
        <View style={st.user} testID="outgoing-failed" accessibilityRole="alert">
          <View style={st.actions}>
            <T style={[TYPE.meta, { color: c['danger-text'] }]}>{W.notSent}</T>
            <TextButton inline label={W.retry} onPress={() => onRetry(m.clientId)} testID="outgoing-retry" />
            <TextButton inline label={W.edit} onPress={() => onEdit(m.clientId)} testID="outgoing-edit" />
          </View>
          {m.error ? <T style={[TYPE.meta, st.reason, { color: c['ink-2'] }]} testID="outgoing-reason">{rpcReason(m.error).text}</T> : null}
        </View>
      ) : slow && (m.state === 'sending' || online) ? <T style={[TYPE.meta, { color: c['ink-3'] }]} testID="outgoing-sending">{W.sending}</T>
        : slow ? (
          <View style={st.actions} testID="outgoing-waiting">
            <T style={[TYPE.meta, { color: c['ink-3'] }]}>{W.waiting}</T>
            {m.triedAt === undefined ? <TextButton inline label={W.edit} onPress={() => onEdit(m.clientId)} testID="outgoing-edit" /> : null}
            {m.triedAt === undefined ? <TextButton inline label={W.remove} onPress={() => onRemove(m.clientId)} testID="outgoing-remove" /> : null}
          </View>
        ) : null}
    </View>
  );
});

/** True once `on` has held for `ms`; false again as soon as it does not. */
export function useLater(on: boolean, ms: number): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!on) { setLate(false); return undefined; }
    const t = setTimeout(() => setLate(true), ms);
    return () => clearTimeout(t);
  }, [on, ms]);
  return on && late;
}

/** The one line that says what the agent does now and for how long. It keeps its own clock, so nothing else is drawn each second. It opens to this turn's steps. */
export const LiveLine = memo(function LiveLine({ messages, cards, stopping }: { messages: readonly { role: string; ts: number }[]; cards: readonly ToolCardData[]; stopping: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), UNITS.secondMs);
    return () => clearInterval(timer);
  }, []);
  const { step, age } = workingParts(messages, cards, now);
  return (
    <View style={st.line}>
      <WorkLine testID="live-line" running label={stopping ? W.stopping : step} meta={stopping ? null : age}>
        {cards.length > 0 ? cards.map((card) => <ToolCard key={card.id} card={card} />) : undefined}
      </WorkLine>
    </View>
  );
});

/** A failed run: one plain sentence in the danger ink, then the two ways on. */
export function RunFailed({ onRetry, onAskFix, busy }: { onRetry: () => void; onAskFix: () => void; busy: boolean }) {
  const { c } = useTheme();
  return (
    <View style={[st.text, st.failed]} testID="run-failed">
      <T style={[TYPE.reading, { color: c['danger-text'] }]} accessibilityRole="alert">{C.runFailed}</T>
      <View style={st.failActions}>
        <Button variant="primary" label={C.sendAgain} onPress={onRetry} disabled={busy} testID="error-retry" />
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

function ReviewBubble({ comments, text }: { comments: NonNullable<UserItem['comments']>; text: string }) {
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
  turn: { marginTop: SPACE.xl + SPACE.xs },
  lead: { marginTop: SPACE.xl },
  text: { marginTop: SPACE.lg },
  line: { marginTop: SPACE.xs },
  answer: { gap: SPACE.sm },
  who: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  user: { alignItems: 'flex-end', gap: SPACE.xs },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', columnGap: SPACE.lg },
  reason: { maxWidth: '82%', textAlign: 'right' },
  sent: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: SPACE.xs },
  sentPicture: { width: HIT * 3, height: HIT * 3, borderRadius: RADIUS.card },
  noteWrap: { maxWidth: '85%', gap: SPACE.xs, alignItems: 'flex-end' },
  noteTap: { minHeight: HIT, justifyContent: 'center' },
  commentRow: { flexDirection: 'row', gap: SPACE.sm, alignItems: 'baseline' },
  failed: { gap: SPACE.md, paddingBottom: SPACE.md },
  failActions: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm },
});
