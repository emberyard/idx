import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { AccessibilityInfo, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { File, Paths } from 'expo-file-system';
import { rpcReason, allowStep, allowWordFor, alwaysAllowOffered, denyNoteMessage, firstPending, fitsInView, imagePreviewParams, lastSentByPerson, needsYou, overSteps, questionsOf, runDidWork, stepWords, voiceStatusWords, type Connection, type NeedsYouRow, type OutPicture } from '@idx/phone-core';
import { newClientId } from '@idx/protocol/client-id';
import { GLOSSARY, INTERRUPT, PERMISSION_ANSWER, PHONE_CHAT_V2, PHONE_REMOTE, RESTART_RESUME, WORDS } from '@idx/protocol/config';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { joinVoiceText, VOICE_NOTES } from '@idx/protocol/config-voice';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import type { Permission } from '@idx/protocol/schemas';
import { closeAnswer, setAnswerSheet, useAnswer } from '../answer';
import { allowSentHaptic, denyHaptic } from '../haptic';
import { Button, HoldButton, Icon, Press, Sheet, T, Textarea } from '../kit';
import { pulledAway, SHEET_HEAD_H, useKeyboardHeight } from '../kit/Sheet';
import { onWake } from '../live';
import { answerEnd, asked, forgetAnswerEnd, type Answer } from '../net';
import { isAnswering, onAnswerSettled, pendingAllows, sendAnswer } from '../safeAllow';
import { Prose } from '../screens/ChatParts';
import { sendMessage } from '../sender';
import { go, useApp } from '../store';
import { HAIRLINE, HIT, RADIUS, reduceMotionNow, SPACE, TYPE, useTheme } from '../theme';
import { PHONE_GRID } from '@idx/tokens';
import { failReason } from '../ui';
import { AlwaysBody, AlwaysButtons, AlwaysRow, AnswerRow, askedFor, cardTitle, CommandWell, CopyIcon, kindInk, kindWord, Place, RiskLabel, stillAsks, tierOf, usePlace, useQuestion, type CardKind } from './Approval';
import { useStillReading } from './stillReading';
import { loadSpeech, useMacVoice, useVoiceNote, useWriting } from './voice';
import { draftOf, setDraft, useDraft } from '../drafts';
import { VoiceMic, VoiceNotice, VoiceRow } from './VoiceNote';

const W = PHONE_WORK.copy.answer;
const A = PHONE_REMOTE.app;
const B = PHONE_WORDS.buttons;
const P = PHONE_NATIVE.approval;
/** The grab bar and the top of the kit's sheet and the gap above its buttons: what the body does not get of the sheet's height. */
const CHROME_H = SPACE.md * 2 + SPACE.xs + SPACE.sm + SHEET_HEAD_H;
/** This close to the end of a long command counts as read to the end. */
const END_SLACK = SPACE.xl;
/** How often the "Allowing in 5 s" line is drawn while it counts. */
const TICK_MS = 250;
/** A chat's name on the Next button. The button's spoken name has all of it. */
const NEXT_CHARS = 28;

type Said = keyof typeof W.said;
interface State {
  chatId: string;
  /** The request in front of him. It is replaced only by a tap, never because the Mac has another one now. */
  seen: Permission | null;
  /** What he answered it with. */
  given: Said | null;
  /** Try again, Ask it to fix, Continue: a chat that waits without a request. */
  acted: { say: Said; done: boolean } | null;
  problem: string | null;
  /** The request (its id and what it asks) whose whole text was on the screen, to its end. */
  whole: string | null;
  /** The request whose "Always allow…" is open: what it covers, before it can be granted. */
  always: string | null;
  /** Opened to say what to do instead (the list's long press), or words for it were kept: only then a tool request has a line for them. Else the chat's message box is the place to type. */
  noted: boolean;
}
function start(chatId: string): State {
  // An Allow of this chat that is still in its Undo time: the sheet opens on it.
  const armed = pendingAllows.list().find((r) => r.sessionId === chatId);
  const seen = armed ? known(chatId).find((p) => p.id === armed.requestId) ?? null : null;
  return { chatId, seen, given: seen ? 'allow' : null, acted: null, problem: null, whole: null, always: null, noted: useAnswer.getState().say };
}

/**
 * "Say what to do instead": the words that go with Deny (or Keep planning), by request and what it asks. They outlive the sheet, so
 * closing it, going on to another chat, or restarting the app loses nothing (they are saved with the drafts).
 */
/** Spoken words join what is typed; only a tap on Deny or Keep planning sends them. */
const hear = (key: string, said: string): void => setDraft(`note:${key}`, joinVoiceText(draftOf(`note:${key}`), said));

/** The requests of a chat this phone holds, before the Mac is asked. */
function known(chatId: string): Permission[] {
  const { chats, waiting } = useApp.getState();
  const row = waiting[chatId];
  const cards = chats[chatId]?.pending ?? [];
  return row && !cards.some((p) => p.id === row.id) ? [...cards, row] : cards;
}

const sameList = (a: readonly Permission[], b: readonly Permission[]): boolean => a.length === b.length && a.every((p, i) => p.id === b[i]!.id && asked(p) === asked(b[i]!));

/** What the Mac says waits now, for every screen that shows this chat. An unchanged list is not written, so it draws nothing. */
function keep(chatId: string, list: Permission[]): void {
  useApp.setState((s) => {
    const first = firstPending(list);
    const held = s.waiting[chatId];
    const chat = s.chats[chatId];
    const rowSame = first ? !!held && sameList([held], [first]) : !held;
    const chatSame = !chat || sameList(chat.pending, list);
    if (rowSame && chatSame) return {};
    const { [chatId]: _was, ...others } = s.waiting;
    return { waiting: first ? { ...others, [chatId]: first } : others, ...(chat && !chatSame ? { chats: { ...s.chats, [chatId]: { ...chat, pending: list } } } : {}) };
  });
}

/**
 * ticket 1904: the one place a request is answered away from its chat: a tool request, a question, a plan, a failed run. It shows all of it (the whole
 * command, every option), and it is mounted once, at the root of the app.
 *
 * What it never does: open the next request by itself, or answer a request other than the one on the screen. The request he reads is held here (`seen`); when the
 * Mac has changed it, or it was answered somewhere else, the sheet says so and waits for a tap. Every answer goes through `sendAnswer` (kept while the Mac is
 * away, never twice), a low-risk Allow through the same Undo as on the list.
 */
export function AnswerSheet({ conn }: { conn: Connection }) {
  const chatId = useAnswer((x) => x.chatId);
  useEffect(() => { setAnswerSheet(true); return () => setAnswerSheet(false); }, []);
  return chatId === null ? null : <OpenSheet chatId={chatId} conn={conn} />;
}

function OpenSheet({ chatId, conn }: { chatId: string; conn: Connection }) {
  const { c } = useTheme();
  const [held, setHeld] = useState<State>(() => start(chatId));
  let at = held;
  if (at.chatId !== chatId) { at = start(chatId); setHeld(at); }
  const set = useCallback((next: Partial<State>) => setHeld((cur) => (cur.chatId === chatId ? { ...cur, ...next } : cur)), [chatId]);

  // ---- Who waits ------------------------------------------------------------------------------------------------------------------
  const sessions = useApp((x) => x.sessions);
  const projects = useApp((x) => x.projects);
  const attention = useApp((x) => x.attention);
  const snoozes = useApp((x) => x.snoozes);
  const online = useApp((x) => x.conn === 'online');
  const session = sessions[chatId];
  const project = projects.find((p) => p.id === session?.projectId);
  const rows = useMemo(() => {
    const later = new Set(snoozes.map((z) => z.sessionId));
    return needsYou({ attention, sessions, projects, snoozes }).filter((r) => r.session.id === chatId || (!later.has(r.session.id) && (r.why === 'approval' || r.why === 'question' || r.why === 'error' || r.why === 'restart')));
  }, [attention, sessions, projects, snoozes, chatId]);
  const place = rows.findIndex((r) => r.session.id === chatId);
  const row: NeedsYouRow | undefined = rows[place];

  // ---- What it asks, as the Mac has it now ----------------------------------------------------------------------------------------
  const [live, setLive] = useState<{ chatId: string; list: Permission[] } | null>(null);
  const seq = useRef(0);
  const read = useCallback(async () => {
    const mine = ++seq.current;
    const r = await conn.call('session.messages', { id: chatId, limit: 1 }).catch(() => null);
    if (mine !== seq.current || useAnswer.getState().chatId !== chatId) return;
    // The read failed: what the phone holds is shown after all (an answer is still checked against the Mac before it goes).
    if (!r) { setLive((cur) => (cur?.chatId === chatId ? cur : { chatId, list: known(chatId) })); return; }
    const list = r.pendingPermissions.filter((p) => !p.resolvedAs);
    setLive({ chatId, list });
    keep(chatId, list);
  }, [conn, chatId]);
  const cards = useApp((x) => x.chats[chatId]?.pending);
  const waits = useApp((x) => x.waiting[chatId]);
  useEffect(() => { if (online) void read(); }, [read, online, attention, cards, waits]);
  const [, draw] = useState(0);
  useEffect(() => {
    const offs = [onAnswerSettled(() => { draw((n) => n + 1); void read(); }), onWake(() => void read())];
    return () => { for (const off of offs) off(); };
  }, [read]);

  const list = live?.chatId === chatId ? live.list : null;
  const open = (list ?? known(chatId)).filter((p) => answerEnd(p.id) !== 'taken');
  // Connected, the first request drawn is the Mac's own, never an older card this phone still holds (it may be answered long ago).
  if (!at.seen && !at.acted && (list !== null || !online)) {
    const first = firstPending(open);
    if (first) { at = { ...at, seen: first }; setHeld(at); }
  }
  const { seen } = at;
  const now = seen && list ? list.find((p) => p.id === seen.id) : seen;
  // The same request with more said about it (its risk arrived later) is shown as it is now. One that asks for something else is not.
  const same = !!seen && !!now && stillAsks(seen)(now);
  const p = same ? now : seen;
  const armed = !!seen && pendingAllows.list().some((r) => r.requestId === seen.id);
  const end = seen ? answerEnd(seen.id) : null;
  const onWay = isAnswering(chatId);
  const how = !at.given ? null : armed ? 'armed' as const : end === 'taken' ? 'taken' as const : end === 'elsewhere' ? 'elsewhere' as const : end === null && onWay ? 'way' as const : 'failed' as const;
  useEffect(() => {
    if (how !== 'armed') return undefined;
    const t = setInterval(() => draw((n) => n + 1), TICK_MS);
    return () => clearInterval(t);
  }, [how]);

  // ---- Answering ------------------------------------------------------------------------------------------------------------------
  const place2 = usePlace(chatId);
  const tier = p ? (p.held ? 'high' : tierOf(p)) : 'low';
  const isPlan = p?.tool === 'ExitPlanMode';
  const plain = !!p && !p.isQuestion && !p.elicitation && !isPlan;
  const off = !online || onWay || armed;
  const say = (word: Said, a: Omit<Answer, 'sessionId' | 'permissionId'>): void => {
    if (!p || off || at.given) return;
    forgetAnswerEnd(p.id);
    set({ given: word });
    if (a.decision === 'deny') denyHaptic(); else allowSentHaptic();
    sendAnswer(conn, { sessionId: chatId, permissionId: p.id, ...a }, stillAsks(p));
  };
  const allow = (): void => {
    if (!p || off || at.given) return;
    if (allowStep(tier, true) !== 'undo') { say('allow', { decision: 'allow' }); return; }
    // The Undo store compares the request with what this phone holds: it must hold the one on the screen.
    keep(chatId, open);
    forgetAnswerEnd(p.id);
    set({ given: 'allow' });
    pendingAllows.pressAllow(p.id, chatId);
  };
  useStillReading(conn, chatId, online && !!p?.isQuestion && !at.given);
  const question = useQuestion(p && !at.given ? p : undefined, { off, whole: true, onSend: (answers) => say('answer', { decision: 'allow', answers }), onSkip: () => say('skip', { decision: 'deny', message: denyNoteMessage('') }) });
  const noteKey = p ? `${chatId} ${p.id} ${asked(p)}` : '';
  const [note] = useDraft(`note:${noteKey}`);
  /** A note is being recorded or written down, here or since the sheet was last closed: an answer now would go without it. */
  const [recording, setSpeaking] = useState(false);
  const writing = useWriting(`instead:${noteKey}`);
  const speaking = recording || writing;
  const noting = note.trim() !== '';
  // Words kept from before are on the screen, and their line stays while they are changed: Allow waits for them.
  useEffect(() => { if (noting && !at.noted) set({ noted: true }); }, [noting, at.noted, set]);
  const instead = (): ReactNode => <Instead key={noteKey} noteKey={noteKey} conn={conn} value={note} onSpeaking={setSpeaking} />;
  const undo = (): void => { if (seen) pendingAllows.undo(seen.id); set({ given: null }); };

  const acting = useRef(false);
  // A failed run: had the agent done work? Until the Mac's page says no, Continue leads (the whole message again could repeat what it did).
  const runFailed = session?.status === 'error';
  const [didWork, setDidWork] = useState<{ chatId: string; worked: boolean } | null>(null);
  useEffect(() => {
    if (!runFailed || !online) return;
    void conn.call('session.messages', { id: chatId, limit: PHONE_REMOTE.app.pageSize })
      .then((r) => setDidWork({ chatId, worked: runDidWork(r.messages) }), () => undefined);
  }, [conn, chatId, runFailed, online]);
  const worked = didWork?.chatId !== chatId || didWork.worked;

  const act = (word: Said, run: () => Promise<string | null>): void => {
    if (acting.current || !online) return;
    acting.current = true;
    set({ acted: { say: word, done: false }, problem: null });
    void run().catch((e: unknown) => (e instanceof Error && e.message ? e.message : PHONE_CHAT_V2.copy.errorGeneric))
      .then((problem) => { acting.current = false; set(problem ? { acted: null, problem } : { acted: { say: word, done: true } }); });
  };

  // ---- Where to next ----------------------------------------------------------------------------------------------------------------
  const more = open.some((x) => x.id !== seen?.id);
  const next = rows.find((r) => r.session.id !== chatId && !isAnswering(r.session.id) && !pendingAllows.list().some((a) => a.sessionId === r.session.id));
  const toNext = (): void => {
    if (more) { setHeld({ ...start(chatId), seen: firstPending(open.filter((x) => x.id !== seen?.id)) ?? null, given: null }); return; }
    if (next) useAnswer.setState({ chatId: next.session.id });
  };
  const nextName = more ? session?.title || GLOSSARY.newChat : next ? next.session.title || GLOSSARY.newChat : null;
  // Passing one without answering: the one after this, round the list, so a second tap never comes straight back.
  const after = place < 0 ? undefined : [...rows.slice(place + 1), ...rows.slice(0, place)].find((r) => !isAnswering(r.session.id) && !pendingAllows.list().some((a) => a.sessionId === r.session.id));
  const passOn = (): void => { if (after) useAnswer.setState({ chatId: after.session.id }); };
  const openChat = (): void => {
    closeAnswer();
    const { route } = useApp.getState();
    if (route.name !== 'chat' || route.id !== chatId) go({ name: 'chat', id: chatId });
  };

  // ---- The room it has ----------------------------------------------------------------------------------------------------------------
  const win = useWindowDimensions();
  const insets = useContext(SafeAreaInsetsContext) ?? { top: 0, bottom: 0, left: 0, right: 0 };
  const kb = useKeyboardHeight();
  // Measured for what is on the sheet now: the sizes of the request before it never count for this one.
  const text = p ? `${p.id} ${asked(p)}` : null;
  const granting = plain && !at.given && at.always !== null && at.always === text;
  const page = `${chatId} ${text ?? ''} ${how ?? ''} ${granting ? 'always' : ''}`;
  const [size, setSize] = useState({ page, foot: 0, view: 0, content: 0, at: 0 });
  const measured = (next: Partial<typeof size>): void => setSize((cur) => ({ ...(cur.page === page ? cur : { page, foot: 0, view: 0, content: 0, at: 0 }), ...next }));
  const footH = useRef(0);
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const leave = useRef<(() => void) | null>(null);
  const room = Math.max(0, Math.min(Math.round(win.height * PHONE_V2.sheet.tall), win.height - kb - insets.top) - CHROME_H - footH.current - (kb > 0 ? SPACE.lg : Math.max(insets.bottom, SPACE.lg)));
  // Counted only once the buttons have their size, on a view that already fits above them.
  const atEnd = size.page === page && size.foot > 0 && size.view > 0 && size.content > 0 && size.view <= room + 1 && size.at + size.view >= size.content - END_SLACK;
  useEffect(() => { if (atEnd && text && at.whole !== text) set({ whole: text }); }, [atEnd, text, at.whole, set]);
  useEffect(() => { if (kb > 0) scroller.current?.scrollToEnd({ animated: !reduceMotionNow() }); }, [kb]);
  // Allow waits until all of it has been on the screen, whatever the risk (`allowStep`'s rule).
  // Ticket 2020: with the keyboard up, a request that no longer fits has part of it off the screen: Allow waits until the keyboard is down.
  const covered = plain && kb > 0 && size.page === page && size.view > 0 && !fitsInView(size.content, size.view);
  const unread = plain && at.whole !== text;
  // It says to scroll only where there is more to scroll to, never while the sheet is still being measured.
  const longer = unread && size.page === page && size.foot > 0 && size.view > 0 && !fitsInView(size.content, size.view);

  // ---- What it says --------------------------------------------------------------------------------------------------------------------
  const chatName = session ? session.title || GLOSSARY.newChat : '';
  const where = [chatName, project ? (project.quick ? GLOSSARY.noProject : project.name) : ''].filter(Boolean).join(' · ');
  const quiet = [TYPE.secondary, { color: c['ink-2'] }];
  const heading = (text: string): ReactNode => <T style={[TYPE.title3, { color: c['foreground-strong'] }]} accessibilityRole="header" testID="answer-title">{text}</T>;
  const from = <T style={[TYPE.meta, { color: c['ink-3'] }]} numberOfLines={2} testID="answer-chat">{where}</T>;
  // Over that very chat there is nothing to open.
  const here = useApp((x) => x.route.name === 'chat' && x.route.id === chatId);
  const openButton = here ? null : <Button size="big" variant="secondary" label={W.openChat} onPress={openChat} testID="answer-open" />;
  const pass = after && !at.given ? <Button variant="quiet" label={PHONE_WORK.copy.bar.next} accessibilityLabel={W.next(after.session.title || GLOSSARY.newChat)} onPress={passOn} testID="answer-pass" /> : null;
  const openQuiet = here ? null : <Button variant="quiet" label={W.openChat} onPress={openChat} testID="answer-open" />;
  /** The quiet row under an unanswered request: its chat, and on to the next one without an answer. */
  const quietOpen = pass && openQuiet ? <AnswerRow labels={[W.openChat, PHONE_WORK.copy.bar.next]}>{openQuiet}{pass}</AnswerRow> : openQuiet ?? pass;
  /** After an answer: on to the next one with a tap, or done. */
  const onward = (left: ReactNode, leftWord: string): ReactNode => (
    <>
      {nextName ? <Button size="big" variant="primary" label={W.next(nextName.length > NEXT_CHARS ? `${nextName.slice(0, NEXT_CHARS).trimEnd()}…` : nextName)} accessibilityLabel={W.next(nextName)} onPress={toNext} testID="answer-next" /> : null}
      <AnswerRow labels={left ? [leftWord, W.done] : [W.done]}>
        {left}
        <Button size="big" variant={nextName ? 'secondary' : 'primary'} label={W.done} onPress={() => (leave.current ?? closeAnswer)()} testID="answer-done" />
      </AnswerRow>
    </>
  );

  let kind: CardKind | 'failed' | null = null;
  let count = place >= 0 && rows.length > 1 ? W.of(place + 1, rows.length) : null;
  let body: ReactNode;
  let foot: ReactNode;
  let spoken: string | null = null;
  const said = at.acted?.done ? at.acted.say : how === 'taken' ? at.given : null;

  if (said || how === 'armed' || how === 'way') {
    count = null;
    const what = p ? questionsOf(p.input)[0]?.question ?? cardTitle(p) : '';
    const title = said ? W.said[said] : how === 'armed' ? APPROVAL_FLOW.copy.allowing(pendingAllows.secondsLeft(seen!.id)) : W.sending;
    spoken = said ? title : null;
    const back = how === 'armed' || (how === 'way' && !online);
    body = (
      <>
        <View style={st.line}>
          {said ? <Icon name="check" color={c['foreground-strong']} size={SPACE.lg + SPACE.xs} /> : null}
          <View style={st.grow}>{heading(title)}</View>
        </View>
        {how === 'way' && !online ? <T style={quiet} testID="answer-waits">{W.waits}</T> : what ? <T style={quiet} numberOfLines={3}>{what}</T> : null}
        {from}
      </>
    );
    foot = back ? onward(<Button size="big" variant="secondary" label={B.undo} onPress={undo} testID="answer-undo" />, B.undo) : onward(openButton, W.openChat);
  } else if (how === 'failed' || how === 'elsewhere' || (seen && !now)) {
    const words = how === 'failed' ? W.failed : W.elsewhere;
    count = null;
    spoken = words.title;
    body = <>{heading(words.title)}<T style={quiet} testID="answer-end">{words.body}</T>{from}</>;
    foot = how === 'failed'
      ? <AnswerRow labels={[W.openChat, W.failed.again]}>{openButton}<Button size="big" variant="primary" label={W.failed.again} onPress={() => { set({ given: null }); void read(); }} testID="answer-again" /></AnswerRow>
      : onward(openButton, W.openChat);
  } else if (seen && now && !same) {
    spoken = W.changed.title;
    body = <>{heading(W.changed.title)}<T style={quiet} testID="answer-changed">{W.changed.body}</T>{from}</>;
    foot = <AnswerRow labels={[W.openChat, W.changed.show]}>{openButton}<Button size="big" variant="primary" label={W.changed.show} onPress={() => set({ seen: now })} testID="answer-show-new" /></AnswerRow>;
  } else if (p && p.elicitation && questionsOf(p.input).length === 0) {
    kind = 'question';
    body = <>{heading(cardTitle(p))}<T style={quiet} testID="form-on-mac">{P.formOnMac}</T>{from}</>;
    foot = <>{openButton}{pass}</>;
  } else if (p && p.isQuestion) {
    kind = 'question';
    body = <>{heading(question.ask || cardTitle(p))}{from}{question.meta ? <T style={quiet} testID="question-step">{question.meta}</T> : null}{question.body}</>;
    foot = <>{question.actions}{quietOpen}</>;
  } else if (p && isPlan) {
    const plan = (p.input as { plan?: unknown } | null)?.plan;
    kind = 'plan';
    body = <>{heading(cardTitle(p))}{from}{typeof plan === 'string' && plan ? <View testID="answer-plan"><Prose text={plan} /></View> : null}</>;
    // With words written, Keep planning takes them to the agent and Approve waits: nothing moves under a finger.
    const feedback = note.trim();
    const keepWords = feedback ? `${PERMISSION_ANSWER.keepPlanning}\n${PERMISSION_ANSWER.keepPlanningFeedbackPrefix}\n${feedback}`.slice(0, PERMISSION_ANSWER.messageMaxChars) : PERMISSION_ANSWER.keepPlanning;
    foot = (
      <>
        {instead()}
        <AnswerRow labels={[B.keepPlanning, B.approvePlan]}>
          <Button variant={noting ? 'primary' : 'secondary'} label={B.keepPlanning} disabled={off || speaking} onPress={() => say('keep', { decision: 'deny', message: keepWords })} testID="keep-planning" />
          <Button variant={noting ? 'secondary' : 'primary'} label={B.approvePlan} disabled={off || speaking || noting} onPress={() => say('plan', { decision: 'allow' })} testID="approve-plan" />
        </AnswerRow>
        {quietOpen}
      </>
    );
  } else if (p) {
    kind = tier;
    count = null;
    const title = cardTitle(p);
    const command = askedFor(p, title);
    const steps = tier === 'high' ? stepWords(p) : [];
    const loses = overSteps(p, tier, steps);
    const said = loses ? <T style={[...quiet, st.edge]} testID="risk-reason">{loses}</T> : null;
    // The chat it comes from: over a list a tap on its line opens it.
    const from2 = <Place id={chatId} title={chatName} place={place2} testID="answer-chat" />;
    body = granting ? <AlwaysBody p={p} sessionId={chatId} /> : (
      <>
        {here ? <View style={st.edge}>{from2}</View> : (
          <View style={[st.edge, st.from]}>
            <Press label={`${W.openChat}: ${where}`} onPress={openChat} testID="answer-open" hitSlop={{ top: 0, bottom: HIT - TYPE.meta.lineHeight! }} style={st.grow}>{from2}</Press>
            {/* On to the next one without an answer to this one. */}
            {after && !at.given ? <Press label={W.next(after.session.title || GLOSSARY.newChat)} onPress={passOn} testID="answer-pass" hitSlop={0} style={st.pass}><T style={[TYPE.meta, { color: c.link }]}>{PHONE_WORK.copy.bar.next}</T></Press> : null}
          </View>
        )}
        {steps.length > 0 ? (
          <>
            {said}
            {/* What each step does, in words and once; the steps themselves are the lines of the command under it, whole and once. */}
            <View style={[st.steps, { backgroundColor: c.fill }]} testID="answer-steps">
              {[...new Set(steps.map((x) => x.does))].map((does, i) => (
                <T key={does} style={[TYPE.secondary, st.step, i > 0 ? { borderTopWidth: HAIRLINE, borderTopColor: c.separator } : null, { color: c.foreground }]}>{does}</T>
              ))}
            </View>
            <CommandWell p={p} text={command} testID="answer-command" />
          </>
        ) : (
          <>
            <T style={[TYPE.cardTitle, st.edge, { color: c['foreground-strong'] }]} accessibilityRole="header" testID="answer-title">{title}</T>
            {said}
            <CommandWell p={p} text={command} testID="answer-command" />
          </>
        )}
      </>
    );
    // With words written, Deny takes them to the agent and Allow waits: nothing moves under a finger.
    const shut = off || speaking || unread || covered || noting;
    const word = allowWordFor(title);
    const hint = longer && !noting ? <T style={[TYPE.meta, st.centre, { color: c['ink-2'] }]} testID="answer-read-all">{W.readAll}</T>
      : covered && !noting ? <T style={[TYPE.meta, st.centre, { color: c['ink-2'] }]} testID="answer-covered">{W.closeKeyboard}</T> : null;
    foot = granting ? <AlwaysButtons off={shut} onCancel={() => set({ always: null })} onGrant={() => say('always', { decision: 'allow', always: true })} /> : (
      <>
        {tier === 'high' ? null : hint}
        {at.noted || noting ? instead() : null}
        <AnswerRow labels={[noting ? WORDS.box.denyAndSend : B.deny, tier === 'high' ? WORDS.request.hold : word]}>
          <Button variant={noting ? 'primary' : 'secondary'} label={noting ? WORDS.box.denyAndSend : B.deny} disabled={off || speaking}
            onPress={() => say('deny', { decision: 'deny', ...(noting ? { message: denyNoteMessage(note) } : {}) })} testID="answer-deny" />
          {tier === 'high' ? <HoldButton what={title} disabled={shut} onDone={allow} testID="answer-allow" />
            : <Button variant={noting ? 'secondary' : 'primary'} label={word} accessibilityLabel={`${word}: ${title}`} disabled={shut} onPress={allow} testID="answer-allow" />}
        </AnswerRow>
        {tier === 'high' ? hint ?? <T style={[TYPE.meta, st.centre, { color: c['ink-3'] }]} testID="answer-hold-note">{WORDS.request.holdNote(PHONE_NATIVE.holdMs)}</T> : null}
        {/* Over a list the sheet is for this one request; "Always allow…" is asked for in the chat. */}
        {here && alwaysAllowOffered(p, tier) ? <View style={st.edge}><AlwaysRow off={shut} onOpen={() => set({ always: text })} /></View> : null}
      </>
    );
  } else if (session?.handoff?.terminalId && (row?.why === 'approval' || row?.why === 'question')) {
    body = <>{heading(chatName)}<T style={quiet} testID="answer-terminal">{PHONE_NATIVE.needs.terminalPrompt}</T>{from}</>;
    foot = <>{openButton}{pass}</>;
  } else if (list === null && row?.why !== 'error' && row?.why !== 'restart') {
    body = <>{heading(chatName)}{online ? <T style={quiet}>{PHONE_NATIVE.needs.checking}</T> : null}</>;
    foot = openButton;
  } else {
    // No request: a run that failed, one a restart cut off, or nothing any more.
    const busy = at.acted !== null;
    const cut = row?.why === 'restart' ? session?.restartInterrupt : undefined;
    const failed = row?.why === 'error';
    kind = failed ? 'failed' : null;
    body = (
      <>
        {heading(failed || cut ? chatName : W.nothing.title)}
        <T style={failed ? [TYPE.reading, { color: c.foreground }] : quiet} testID="answer-reason">{failed ? failReason(row.item.summary || session?.lastError) ?? PHONE_CHAT_V2.copy.runFailed : cut ? (cut.held ? RESTART_RESUME.copy.held[cut.held] : W.cutOff) : W.nothing.body}</T>
        {failed || cut ? <T style={[TYPE.meta, { color: c['ink-3'] }]}>{project && !project.quick ? project.name : GLOSSARY.noProject}</T> : from}
        {at.problem ? <T style={[TYPE.secondary, { color: c['danger-text'] }]} accessibilityRole="alert" testID="answer-problem">{rpcReason(at.problem).text}</T> : null}
      </>
    );
    const fix = <Button size="big" variant="secondary" label={W.fix} disabled={!online || busy} onPress={() => act('fix', async () => refusal(sendMessage(chatId, { text: PHONE_CHAT_V2.copy.askFixText, once: true })))} testID="answer-fix" />;
    foot = failed ? (
      <>
        {/* A failed background job is not a failed run: there is no message to send again. */}
        {runFailed && worked ? <Button size="big" variant="primary" label={PHONE_WEB.copy.needs.restartContinue} disabled={!online || busy} onPress={() => act('carryOn', async () => refusal(sendMessage(chatId, { text: INTERRUPT.continuePrompt })))} testID="answer-continue" /> : null}
        {runFailed ? <AnswerRow labels={[W.fix, W.tryAgain]}>{fix}<Button size="big" variant={worked ? 'secondary' : 'primary'} label={W.tryAgain} disabled={!online || busy} onPress={() => act('again', () => sendLastAgain(conn, chatId))} testID="answer-retry" /></AnswerRow> : fix}
        {quietOpen}
      </>
    ) : cut ? (
      <>
        <Button size="big" variant="primary" label={PHONE_WEB.copy.needs.restartContinue} disabled={!online || busy} testID="answer-continue"
          onPress={() => act('carryOn', () => conn.call('session.continueAfterRestart', { id: chatId }).then(() => null, () => PHONE_WEB.copy.needs.restartFailed))} />
        {quietOpen}
      </>
    ) : onward(openButton, W.openChat);
  }
  useEffect(() => { if (spoken) AccessibilityInfo.announceForAccessibility(spoken); }, [spoken]);

  return (
    <Sheet visible hug leave={leave} onClose={closeAnswer} testID="answer-sheet" {...(plain && kind === tier ? granting ? { title: WORDS.always.title, onBack: () => set({ always: null }) } : { title: kindWord(tier), titleInk: kindInk(c, tier).text, action: <View style={st.copy}><CopyIcon text={askedFor(p, cardTitle(p))} testID="answer-command-copy" /></View> } : { title: W.title })}
      footer={
        <View key={page} testID="answer-foot" style={st.foot} onLayout={(e) => { footH.current = e.nativeEvent.layout.height; measured({ foot: footH.current }); }}>
          {!online && !how ? <T style={[TYPE.meta, st.centre, { color: c['ink-2'] }]} testID="approval-offline">{P.offline}</T> : null}
          {foot}
        </View>
      }>
      <ScrollView ref={scroller} key={page} style={{ flexGrow: 0, maxHeight: room }} contentContainerStyle={st.body} keyboardShouldPersistTaps="handled" nestedScrollEnabled scrollEventThrottle={64} alwaysBounceVertical onScrollEndDrag={(e) => { if (pulledAway(e)) (leave.current ?? closeAnswer)(); }} testID="answer-scroll"
        onLayout={(e) => measured({ view: e.nativeEvent.layout.height })} onContentSizeChange={(_w, h) => measured({ content: h })} onScroll={(e) => measured({ at: e.nativeEvent.contentOffset.y })}>
        {(kind && kind !== tier) || count ? (
          <View style={st.line}>
            {kind === 'failed' ? (
              <View style={[st.line, st.grow, st.tight]} accessible accessibilityLabel={PHONE_WORDS.state.failed}>
                <Icon name="failed" color={c['danger-text']} size={TYPE.footnote.fontSize!} />
                <T style={[TYPE.metaStrong, { color: c['danger-text'] }]}>{PHONE_WORDS.state.failed}</T>
              </View>
            ) : <View style={st.grow}>{kind ? <RiskLabel kind={kind} agent={session?.kind} /> : null}</View>}
            {count ? <T style={[TYPE.meta, TYPE.num, { color: c['ink-3'] }]} testID="answer-count">{count}</T> : null}
          </View>
        ) : null}
        {body}
      </ScrollView>
    </Sheet>
  );
}

const refusal = (r: ReturnType<typeof sendMessage>): string | null => (r.ok ? null : r.message || PHONE_CHAT_V2.copy.errorGeneric);

/**
 * "Say what to do instead": one line under a request, typed or spoken. The words only land in the line; the answer button sends them.
 */
function Instead({ noteKey, conn, value, onSpeaking }: { noteKey: string; conn: Connection; value: string; onSpeaking: (on: boolean) => void }) {
  const { c } = useTheme();
  // Read once, when the line appears: the next request's line does not take the keyboard by itself.
  const [focus] = useState(() => useAnswer.getState().say);
  useEffect(() => { if (focus) useAnswer.setState({ say: false }); }, [focus]);
  const speech = useMemo(() => loadSpeech(), []);
  const macVoice = useMacVoice(() => conn.call('voice.status', {}));
  const voice = useVoiceNote({
    speech, keep: `instead:${noteKey}`,
    call: (m, p, opts) => conn.call(m, p, opts),
    macReady: async () => { const r = await conn.call('voice.status', {}); return r.ready ? { ready: true } : { ready: false, message: voiceStatusWords(r.reason) }; },
    // Also when the sheet was closed meanwhile: the words wait in the line, and nothing is sent.
    onText: (said) => hear(noteKey, said),
  });
  const writing = useWriting(`instead:${noteKey}`);
  const busy = voice.st.phase === 'recording' || voice.st.phase === 'working';
  useEffect(() => { onSpeaking(busy); }, [busy, onSpeaking]);
  useEffect(() => () => onSpeaking(false), [onSpeaking]);
  return (
    <View style={st.instead}>
      {voice.st.phase === 'error' || (voice.st.phase === 'idle' && voice.st.wrote) ? <VoiceNotice v={voice} /> : null}
      {writing && !busy ? <T style={[TYPE.meta, { color: c['ink-2'] }]} testID="voice-writing">{VOICE_NOTES.copy.writing}</T> : null}
      <View style={st.line}>
        {busy ? <VoiceRow v={voice} /> : (
          <Textarea autoFocus={focus} value={value} onChangeText={(v) => setDraft(`note:${noteKey}`, v)} placeholder={W.instead} accessibilityLabel={W.instead} testID="deny-note-field" style={[st.grow, st.field, { color: c.foreground }]} />
        )}
        {(macVoice === false && !speech) || (writing && !busy) ? null : <VoiceMic v={voice} />}
      </View>
    </View>
  );
}

/** The last message of the chat again, with its pictures. When one cannot be read back nothing is sent: the agent would answer to half a message. */
async function sendLastAgain(conn: Connection, id: string): Promise<string | null> {
  const { messages } = await conn.call('session.messages', { id, limit: PHONE_REMOTE.app.pageSize });
  const last = lastSentByPerson(messages);
  if (!last) return W.noLast;
  const text = last.parts.flatMap((x) => (x.type === 'text' ? [x.text] : [])).join('\n').trim();
  const pictures: OutPicture[] = [];
  try {
    for (const x of imagePreviewParams(id, last)) {
      const got = await conn.call('session.image', x);
      const file = new File(Paths.cache, `again-${newClientId()}.jpg`);
      await file.write(got.data, { encoding: 'base64' });
      pictures.push({ uri: file.uri });
    }
  } catch { return PHONE_CHAT.copy.picturesGone; }
  return refusal(sendMessage(id, { text, pictures, once: true }));
}

const st = StyleSheet.create({
  body: { gap: SPACE.md, paddingBottom: SPACE.xs },
  foot: { gap: SPACE.sm },
  line: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  tight: { gap: SPACE.xs + SPACE.xs / 2 },
  grow: { flex: 1 },
  centre: { textAlign: 'center' },
  /** Words stand on the screen's text edge. */
  edge: { marginHorizontal: PHONE_GRID.text - PHONE_GRID.edge },
  steps: { borderRadius: RADIUS.control },
  step: { paddingHorizontal: PHONE_GRID.text - PHONE_GRID.edge, paddingVertical: SPACE.sm },
  from: { flexDirection: 'row', alignItems: 'flex-start', gap: SPACE.md },
  /** A full target that reaches down past the line it stands on: over it is the sheet's close button. */
  pass: { minWidth: HIT, minHeight: HIT, marginBottom: TYPE.meta.lineHeight! - HIT, alignItems: 'flex-end' },
  /** Clear of Close: the icon's own pull to a card's edge is given back. */
  copy: { marginRight: SPACE.sm + SPACE.xs / 2 },
  instead: { gap: SPACE.xs },
  field: { minHeight: HIT, maxHeight: HIT * 3 },
});
