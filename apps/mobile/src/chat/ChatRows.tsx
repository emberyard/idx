import { memo, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Image, Share, StyleSheet, View } from 'react-native';
import { chatLimitView, clockDay, commentRef, rpcReason, stepTitleNow, type ChatRow, type OutgoingMessage, type SendDelivery, type ThreadItem, type ToolCardData } from '@idx/phone-core';
import { limitWhenLabel } from '@idx/protocol/config-limit-continue';
import { limitClock, limitClockText } from '@idx/protocol/limit-view';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import { PHONE_CONNECTION } from '@idx/protocol/config-phone-connection';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import { canTakeBackQueued, notSentWords, PHONE_CHAT_V2, PHONE_REMOTE, SENDING, sendingCopyFor, UNITS, WORDS } from '@idx/protocol/config';
import { CARD_RAIL, PHONE_GRID } from '@idx/tokens';
import { PERF_ON, perfCount } from '../perfCount';
import { HAIRLINE, HIT, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { s } from '../ui';
import { useApp } from '../store';
import { Bubble, Button, Chevron, EnterFade, Icon, MenuArea, Press, PressMenu, Rail, RailBlock, T, TextButton, WorkLine, type MenuItem, type RailColor } from '../kit';
import { Prose, ReadingCtx, copyText } from '../screens/ChatParts';
import { ThreadPicture } from './ThreadPicture';
import { standsIn } from './attach';
import { ToolCard } from './ToolCard';

const C = PHONE_CHAT_V2.copy;
/** Where the rail of a work line starts and ends inside its 44 pt. */
const RAIL_WORK = SPACE.sm + SPACE.xs / 2;
const W = PHONE_CHAT.copy;
/** A call to the Mac that ran out of time (`<method> timed out`, the wire's own words). */
const NO_ANSWER = /^[\w.]+ timed out$/;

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

/** IDX-1185 PH-40: what the bar above the message box says while the agent works: the running step in present tense, then how long this turn has run. */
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

type UserItem = Extract<ThreadItem, { kind: 'user' }>;
/** When a held message goes: the time, with its day when that is not today. */
function sendsWhen(at: number, now = Date.now()): string {
  const time = limitWhenLabel(at);
  return new Date(at).toDateString() === new Date(now).toDateString() ? time : limitClockText(at, now).replace(limitClock(at), time);
}

/** What can be done with a paused message. */
export interface PausedActions { resume: (keys: readonly string[]) => void; edit?: ((item: UserItem) => void) | undefined; remove: (key: string) => void }

/**
 * One row of the thread. Drawn again only when its row object changes (`chatRows` keeps the object of a row that did not). `fresh`: it arrived while the
 * chat was open, so it fades in; decided once, when the row mounts.
 */
export const ThreadRow = memo(function ThreadRow({ row, fresh = false }: { row: ChatRow; fresh?: boolean }) {
  if (PERF_ON) perfCount.rows += 1;
  return <EnterFade animate={fresh} style={gapOf(row)}><RowBody row={row} /></EnterFade>;
}, (a, b) => a.row === b.row);

/** The room above a row: one step between everything; a work line has its own air (44 pt around one line), so it takes some back. */
function gapOf(row: ChatRow) {
  return row.kind === 'steps' || row.kind === 'summary' ? st.quiet : st.turn;
}

/** Who answers stands in the title row, so no answer says it again. */
function RowBody({ row }: { row: ChatRow }) {
  if (row.kind === 'user') return <UserRow item={row.item} />;
  return <AgentRow row={row} />;
}

function AgentRow({ row }: { row: Exclude<ChatRow, { kind: 'user' }> }) {
  const { c } = useTheme();
  if (row.kind === 'prose') return <AnswerText text={row.text} answer={row.answer} live={row.live} />;
  if (row.kind === 'steps') return <StepsLine row={row} />;
  if (row.kind === 'failed') return <ToolCard card={row.card} />;
  if (row.kind === 'picture') return <ThreadPicture messageId={row.messageId} index={row.index} name={row.name} />;
  if (row.kind === 'summary') return <TurnSummary text={row.text} diffOf={row.diffOf} />;
  if (row.tone === 'muted') return <QuietNote text={row.text} />;
  return <T style={[TYPE.secondary, { color: row.tone === 'error' ? c['danger-text'] : c['attn-text'] }]}>{row.text}</T>;
}

function StepsLine({ row }: { row: Extract<ChatRow, { kind: 'steps' }> }) {
  const open = useContext(ReadingCtx)?.turnChanges;
  const diffOf = row.diffOf;
  return (
    <RailBlock inset={RAIL_WORK}>
      <WorkLine testID="tool-fold" label={row.label}>
        {row.cards.map((card) => <ToolCard key={card.id} card={card} />)}
        {diffOf && open ? <TextButton inline label={PHONE_CHAT.copy.seeChange} onPress={() => open(diffOf)} testID="turn-changes" /> : null}
      </WorkLine>
    </RailBlock>
  );
}

/** How long a turn took and what it changed. A tap opens those changes, for any turn the Mac kept them for. */
function TurnSummary({ text, diffOf }: { text: string; diffOf: string | undefined }) {
  const { c } = useTheme();
  const open = useContext(ReadingCtx)?.turnChanges;
  const line = <T style={[TYPE.secondary, s.shrink, { color: c['ink-3'] }]} testID="turn-summary">{text}</T>;
  return (
    <RailBlock inset={RAIL_WORK}>
      {!diffOf || !open ? <View style={st.summary}>{line}</View>
        : <Press label={text} hint={PHONE_CHAT.copy.seeChange} onPress={() => open(diffOf)} testID="turn-changes" style={st.summary}>{line}<Chevron color={c['ink-3']} dir="right" size={SPACE.md} /></Press>}
    </RailBlock>
  );
}

/** What the app noted (an answer he gave, a restart). It may hold a whole command that stands above it already: two lines, a tap shows the rest. */
function QuietNote({ text }: { text: string }) {
  const { c } = useTheme();
  const [all, setAll] = useState(false);
  return <T style={[TYPE.secondary, { color: c['ink-2'] }]} {...(all ? {} : { numberOfLines: 2 })} cutOk onPress={() => setAll((x) => !x)} suppressHighlighting testID="quiet-note">{text}</T>;
}

/** A piece of the agent's text. Long-press: Copy answer (the whole message) and Share. */
function AnswerText({ text, answer, live }: { text: string; answer: string; live: boolean }) {
  // One list for the row's life, so the blocks of the text are not drawn again while it grows; it reads the answer as it is now.
  const latest = useRef(answer);
  latest.current = answer;
  const menu = useMemo(() => [
    { id: 'copy', title: C.copyAnswer, icon: 'copy' as const, onPress: () => void copyText(latest.current).catch(() => undefined) },
    { id: 'share', title: C.share, icon: 'share' as const, onPress: () => void Share.share({ message: latest.current }).catch(() => undefined) },
  ], []);
  return <View testID="msg-agent"><Prose text={text} live={live} menu={menu} /></View>;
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

/** A card for what did not go through, or stopped: the rail says which, the words start on the text edge. */
function Held({ role, title, sub, children, testID, alert }: { role: RailColor; title: string; sub?: string | undefined; children: ReactNode; testID: string; alert?: boolean }) {
  const { c } = useTheme();
  return (
    <View style={[st.card, { backgroundColor: c.raised }]} testID={testID} {...(alert ? { accessibilityRole: 'alert' as const } : {})}>
      <Rail role={role} testID="card-rail" />
      <T style={[TYPE.cardTitle, { color: c['foreground-strong'] }]}>{title}</T>
      {sub ? <T style={[TYPE.meta, { color: c['ink-2'] }]} testID={`${testID}-why`}>{sub}</T> : null}
      {children}
    </View>
  );
}

/**
 * ticket 1878, 2038: the messages the Mac kept and never read, in one card. One reason and reset for all stands at the top; where they differ each
 * message says its own. One held for a day or more says when it was written. Each row's "..." has Resume, Edit and Remove; the button under them
 * resumes them all.
 */
export function PausedCard({ sessionId, items, messages, on, off, pictures }: { sessionId: string; items: readonly UserItem[]; messages: readonly { id: string; ts: number }[]; on: PausedActions; off: boolean; /** The Mac sends a paused message's pictures itself. */ pictures: boolean }) {
  const { c } = useTheme();
  const session = useApp((x) => x.sessions[sessionId]);
  const usage = useApp((x) => x.accountUsage);
  const first = items[0];
  if (!first) return null;
  const P = SENDING.paused;
  const reason = first.paused?.reason ?? '';
  const resumeAt = first.paused?.resumeAt;
  // The window is named only while the Mac's own reading says one is reached.
  const view = chatLimitView(session, usage, Date.now());
  const alike = items.every((x) => x.paused?.reason === first.paused?.reason && x.paused?.resumeAt === resumeAt);
  const reached = alike && reason === SENDING.returned.limit ? view?.windows.find((w) => w.state === 'reached') : undefined;
  const title = reached ? WORDS.held.pausedLimit(reached.short.toLowerCase()) : (alike ? notSentWords(reason) : undefined) ?? P.label;
  /** This one's own line: its reason where they differ, and its time once it is old. */
  const about = (x: UserItem): string => {
    const at = x.paused?.resumeAt;
    const ts = messages.find((m) => m.id === x.key)?.ts;
    // The title already says "Paused" where the reasons differ: a message with no words of its own adds none.
    return [alike ? null : notSentWords(x.paused?.reason ?? '') ?? (at !== undefined ? P.sendsAt(sendsWhen(at)) : null),
      ts !== undefined && Date.now() - ts >= P.askMs ? clockDay(ts) : null].filter(Boolean).join(' \u00b7 ');
  };
  const keys = items.map((x) => x.key);
  const has = (x: UserItem) => (x.pictures?.length ?? 0) + (x.files?.length ?? 0) > 0;
  /** Words only here; this one's pictures stay on the Mac. */
  const stuck = (x: UserItem) => has(x) && !pictures;
  const resumable = items.some((x) => !stuck(x));
  return (
    <View style={st.turn}>
      <Held role={CARD_RAIL.waits} testID="paused-card" title={title} sub={alike && resumeAt !== undefined ? WORDS.held.sendsBySelf(sendsWhen(resumeAt)) : undefined}>
        {items.map((item) => {
          const menu: MenuItem[] = [
            ...(stuck(item) ? [] : [{ id: `paused-resume-${item.key}`, title: P.resume, disabled: off, onPress: () => on.resume([item.key]) }]),
            ...(has(item) || !on.edit ? [] : [{ id: `paused-edit-${item.key}`, title: P.edit, icon: 'rename' as const, disabled: off, onPress: () => on.edit?.(item) }]),
            { id: `paused-remove-${item.key}`, title: P.remove, icon: 'close' as const, disabled: off, onPress: () => on.remove(item.key) },
          ];
          return (
            <View key={item.key} style={[st.heldRow, { borderTopColor: c.hairline }]} testID={`paused-${item.key}`}>
              <View style={s.shrink}>
                {has(item) || item.comments || item.agentNote ? <UserRow item={item} />
                  : <T style={[TYPE.body, { color: c.foreground }]}>{item.text}</T>}
                {about(item) ? <T style={[TYPE.meta, { color: c['ink-3'] }]} testID={`paused-about-${item.key}`}>{about(item)}</T> : null}
                {stuck(item) ? <T style={[TYPE.meta, { color: c['ink-3'] }]}>{P.picturesOnMac}</T> : null}
              </View>
              <PressMenu items={menu} testID={`paused-menu-${item.key}`}>
                <View style={st.more} accessible accessibilityRole="button" accessibilityLabel={[P.resume, P.edit, P.remove].join(', ')}><Icon name="more" color={c['ink-2']} size={SPACE.lg + SPACE.xs / 2} /></View>
              </PressMenu>
            </View>
          );
        })}
        {resumable ? <Button label={items.length > 1 ? P.resumeAll : P.resume} disabled={off} onPress={() => on.resume(keys)} testID={items.length > 1 ? 'paused-resume-all' : `paused-resume-${first.key}`} style={st.tall} /> : null}
      </Held>
    </View>
  );
}

/**
 * Messages the Mac holds until the agent reads them: the words, when they go, and one action (Send now, where the agent takes one). Stop and
 * send, Edit and Remove are on a long press.
 */
export function QueuedRows({ items, kind, off, onNow, onEdit, onRemove }: { items: readonly UserItem[]; /** The chat's agent. */ kind: string | undefined; off: boolean; /** While it works: this one goes in at once, or stops what runs and goes in. */ onNow?: ((item: UserItem, delivery: SendDelivery) => void) | undefined; /** Absent: there is no box to edit in. */ onEdit?: ((item: UserItem) => void) | undefined; onRemove: (key: string) => void }) {
  const { c } = useTheme();
  if (items.length === 0) return null;
  const copy = sendingCopyFor(kind);
  return (
    <>
      {items.map((item) => {
        const back = canTakeBackQueued(item.heldBy, kind);
        // Its words alone go again: a message with pictures or line comments keeps its place.
        const plain = !item.pictures && !item.files && !item.comments;
        const again = back && onNow && item.text && plain ? onNow : undefined;
        // Offered only where the Mac would take it: the other agents refuse "now".
        const now = again && copy.noNow === undefined ? again : undefined;
        const menu: MenuItem[] = !back || off ? [] : [
          ...(again ? [{ id: 'stop', title: PHONE_WORK.copy.send.stop, icon: 'stop' as const, onPress: () => again(item, 'redirect') }] : []),
          ...(onEdit && plain ? [{ id: 'edit', title: PHONE_WEB.copy.editQueued, icon: 'rename' as const, onPress: () => onEdit(item) }] : []),
          { id: 'remove', title: PHONE_WEB.copy.removeQueued, icon: 'close' as const, onPress: () => onRemove(item.key) },
        ];
        const when = !onNow ? PHONE_WEB.copy.willSend : WORDS.work.sendsNext;
        return (
          <View key={item.key} testID={`queued-${item.key}`} style={[st.turn, st.user]}>
            {menu.length === 0 ? <UserRow item={item} /> : <View style={st.held}><MenuArea items={menu} testID={`queued-menu-${item.key}`}><UserRow item={item} /></MenuArea></View>}
            <T style={[TYPE.meta, { color: c['ink-3'] }]}>{when}</T>
            {back && !off ? (
              <View style={st.actions}>
                {now ? <TextButton plain label={PHONE_WORK.copy.send.now} onPress={() => now(item, 'now')} testID={`queue-now-${item.key}`} /> : null}
                {onEdit && plain ? <TextButton plain label={PHONE_WEB.copy.editQueued} onPress={() => onEdit(item)} testID={`queue-edit-${item.key}`} /> : null}
                <TextButton plain label={PHONE_WEB.copy.removeQueued} onPress={() => onRemove(item.key)} testID={`queue-remove-${item.key}`} />
              </View>
            ) : null}
          </View>
        );
      })}
    </>
  );
}

/**
 * Ticket 1899: a message on its way, in its bubble from the frame Send was pressed. Under it nothing while it goes fast; "Sending" when it takes
 * longer; its wait while the Mac is away; and a send the Mac refused with its reason, Retry and Edit. A waiting one whose try was cut (`triedAt`)
 * may be on the Mac already: it can be removed, with that said, but not edited. A held one (ticket 1920) has Send, Edit and Remove.
 */
export const OutgoingRow = memo(function OutgoingRow({ m, online, onRetry, onEdit, onRemove }: { m: OutgoingMessage; online: boolean; onRetry: (id: string) => void; /** Absent: there is no box to edit in. */ onEdit?: ((id: string) => void) | undefined; onRemove: (id: string) => void }) {
  const { c } = useTheme();
  const slow = useLater(m.state === 'sending' || m.state === 'queued', PHONE_CHAT.sendingAfterMs);
  const ours = m.triedAt === undefined && m.takenAt === undefined;
  // "Send now" on a message that still waits on the Mac: editing this copy would have it read twice.
  const edit = standsIn(m) ? undefined : onEdit;
  const pictured = m.pictures.length > 0 ? (
    <View style={st.sent}>{m.pictures.map((p) => <Image key={p.uri} source={{ uri: p.uri }} style={[st.sentPicture, { backgroundColor: c.fill }]} resizeMode="cover" accessibilityIgnoresInvertColors />)}</View>
  ) : null;
  if (m.state === 'failed') {
    return (
      <View style={st.turn} testID="outgoing">
        <Held role={CARD_RAIL.unsent} testID="outgoing-failed" alert title={W.notSent} sub={undefined}>
          {m.error ? <T style={[TYPE.meta, { color: c['ink-2'] }]} testID="outgoing-reason">{NO_ANSWER.test(m.error) ? WORDS.held.macSilent : rpcReason(m.error).text}</T> : null}
          {pictured}
          {m.text ? <View testID="msg-user"><Prose text={m.text} color={c.foreground} /></View> : null}
          <View style={st.buttons}>
            <Button label={W.remove} onPress={() => onRemove(m.clientId)} testID="outgoing-remove" style={st.cell} />
            {edit ? <Button label={W.edit} onPress={() => edit(m.clientId)} testID="outgoing-edit" style={st.cell} /> : null}
            <Button variant="primary" label={m.held ? PHONE_CONNECTION.sending.copy.send : W.retry} onPress={() => onRetry(m.clientId)} testID="outgoing-retry" style={st.cell} />
          </View>
        </Held>
      </View>
    );
  }
  return (
    <View style={[st.turn, st.user]} testID="outgoing">
      {pictured}
      {m.text ? <Bubble testID="msg-user"><Prose text={m.text} color={c['foreground-strong']} /></Bubble> : null}
      {slow && (m.state === 'sending' || online) ? <T style={[TYPE.meta, { color: c['ink-3'] }]} testID="outgoing-sending">{W.sending}</T>
        : slow ? (
          <View style={st.actions} testID="outgoing-waiting">
            <T style={[TYPE.meta, { color: c['ink-3'] }]}>{W.waiting}</T>
            {ours && edit ? <TextButton inline label={W.edit} onPress={() => edit(m.clientId)} testID="outgoing-edit" /> : null}
            <TextButton inline label={W.remove} onPress={() => onRemove(m.clientId)} testID="outgoing-remove" />
            {ours ? null : <T style={[TYPE.meta, st.reason, { color: c['ink-3'] }]}>{PHONE_CONNECTION.sending.copy.mayBeOnMac}</T>}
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

/** A failed run: what happened and why, then the ways on. */
export function RunFailed({ why, line, onRetry, onAskFix, busy, onContinue }: { /** The plain reason, when one is known. */ why: string | null; /** The program's own line, where the reason only says that it stopped. */ line: string | null; onRetry: () => void; onAskFix: () => void; busy: boolean; /** The agent had done work: this leads, and the message again stands behind it. */ onContinue?: (() => void) | undefined }) {
  const { c } = useTheme();
  return (
    <View style={st.turn}>
      <Held role={CARD_RAIL.failed} testID="run-failed" alert title={WORDS.held.runStopped} sub={why ?? WORDS.held.noReason}>
        {line ? <T style={[TYPE.code, { color: c['danger-text'] }]} selectable testID="run-failed-line">{line}</T> : null}
        {onContinue ? <Button variant="primary" label={PHONE_WEB.copy.needs.restartContinue} onPress={onContinue} disabled={busy} testID="error-continue" style={st.tall} /> : null}
        <View style={st.buttons}>
          <Button {...(onContinue ? {} : { variant: 'primary' as const })} label={C.sendAgain} onPress={onRetry} disabled={busy} testID="error-retry" style={st.cell} />
          <Button label={C.askFix} onPress={onAskFix} testID="error-ask-fix" style={st.cell} />
        </View>
      </Held>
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
  held: { alignSelf: 'stretch' },
  summary: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', maxWidth: '100%', gap: SPACE.xs, minHeight: HIT },
  /** ticket 2038: a held card stands at the page edge, its words on the text edge, the rail in that room. */
  card: { marginLeft: PHONE_GRID.edge - PHONE_GRID.text, borderRadius: PHONE_GRID.card, overflow: 'hidden', paddingHorizontal: PHONE_GRID.text - PHONE_GRID.edge, paddingTop: PHONE_GRID.gap, paddingBottom: SPACE.md, gap: SPACE.xs },
  heldRow: { minHeight: PHONE_GRID.buttonTall, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: PHONE_GRID.gap, borderTopWidth: HAIRLINE, marginTop: SPACE.xs },
  more: { width: HIT, height: HIT, alignItems: 'center', justifyContent: 'center', marginRight: -SPACE.sm },
  buttons: { flexDirection: 'row', gap: PHONE_GRID.gap, marginTop: SPACE.xs + SPACE.xs / 2 },
  cell: { flex: 1, minHeight: PHONE_GRID.buttonTall },
  tall: { minHeight: PHONE_GRID.buttonTall, marginTop: SPACE.xs + SPACE.xs / 2 },
  turn: { marginTop: SPACE.md },
  quiet: { marginTop: SPACE.md - SPACE.xs - SPACE.xs / 2, marginBottom: -(SPACE.xs + SPACE.xs / 2) },
  user: { alignItems: 'flex-end', gap: SPACE.xs },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', columnGap: SPACE.lg },
  reason: { maxWidth: '86%', textAlign: 'right' },
  sent: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: SPACE.xs },
  sentPicture: { width: HIT * 3, height: HIT * 3, borderRadius: RADIUS.card },
  noteWrap: { maxWidth: '85%', gap: SPACE.xs, alignItems: 'flex-end' },
  noteTap: { minHeight: HIT, justifyContent: 'center' },
  commentRow: { flexDirection: 'row', gap: SPACE.sm, alignItems: 'baseline' },
});
