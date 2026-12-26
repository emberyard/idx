import { Children, cloneElement, isValidElement, useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import {
  allowStep,
  allowWordFor,
  alwaysAllowOffered,
  alwaysWords,
  answerQuestion,
  APPROVAL_TEST_IDS,
  denyNoteMessage,
  losesLine,
  outcomeTitle,
  questionsOf,
  requestDetail,
  stackAnswers,
  titleOverLoss,
  unbrokenWords,
  type Connection,
} from '@idx/phone-core';
import { create } from 'zustand';
import { APPROVAL_CARD, APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import { alwaysScope } from '@idx/protocol/command-steps';
import { judgeContextOf, requestTier, shellCommandOf, type RequestTier } from '@idx/protocol/approval-tier';
import { heldShellSteps } from '@idx/protocol/bypass-policy';
import { PHONE_GRID, RISK_RULE, RISK_STRIPE } from '@idx/tokens';
import { GLOSSARY, PERMISSION_ANSWER, PHONE_CHAT_V2, PHONE_REMOTE, WORDS } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import type { Permission } from '@idx/protocol/schemas';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { allowSentHaptic, denyHaptic } from '../haptic';
import { openAnswer } from '../answer';
import { asked } from '../net';
import { bindAllowSender, pendingAllows, PendingAllowToast, sendAnswer, sendArmedAllow, useAnswering } from '../safeAllow';
import { copyText } from '../screens/ChatParts';
import { useShotSheet } from '../shotFixture';
import { useBoxFocus, useSteady } from './boxFocus';
import { useStillReading } from './stillReading';
import { useApp } from '../store';
import { CHROME_SCALE, HAIRLINE, HIT, MAX_SCALE, RADIUS, SPACE, TYPE, useTheme, type Palette } from '../theme';
import { s } from '../ui';
import { drawnCommand } from '../workList';
import { Button, Chevron, CliMark, cliName, Icon, Input, Press, Sheet, StripeCard, T, TextButton } from '../kit';
import { addToDraft, draftOf, setDraft, useDraftsUnder } from '../drafts';

const A = PHONE_REMOTE.app;
const C = PHONE_CHAT_V2.copy;
const P = PHONE_NATIVE.approval;
const B = PHONE_WORDS.buttons;
const Q = WORDS.question;

/** What a card asks for: a tool request at a risk tier, or a question / plan / form, which waits on you (amber). */
export type CardKind = RequestTier | 'question' | 'plan';

/** The ink of the risk words and the stripe, from the shared risk table: Low is quiet ink (never green), Medium and asks amber, High red. */
export function kindInk(c: Palette, kind: CardKind): { text: string; stripe: string } {
  if (kind === 'question' || kind === 'plan') return { text: c['attn-text'], stripe: c[RISK_STRIPE.ask] };
  return { text: c[RISK_RULE[kind].ink], stripe: c[RISK_STRIPE[kind]] };
}

/** The risk tier of a tool request, from the same rating the desktop card uses (the Mac's level is a floor; the command can raise it). */
export function tierOf(p: Permission): RequestTier {
  return requestTier(p);
}

/** The words for a kind: "Low risk", "Medium risk", "High risk", "Question", "Plan". */
export function kindWord(kind: CardKind): string {
  return kind === 'question' || kind === 'plan' ? PHONE_WORDS.risk[kind] : APPROVAL_FLOW.copy.risk[kind];
}

/** The risk in words at the top of a card, in the risk ink. Never colour alone: the word says it. */
export function RiskLabel({ kind, testID = 'risk-pill', agent }: { kind: CardKind; testID?: string; /** Who asks (the chat's kind): its mark and name after the word. */ agent?: string | undefined }) {
  const { c } = useTheme();
  const word = kindWord(kind);
  const who = agent ? cliName(agent) : undefined;
  return (
    <View style={st.kicker} accessible accessibilityLabel={who ? `${word}, ${who}` : word} testID={testID}>
      <T style={[TYPE.metaStrong, st.shrink, { color: kindInk(c, kind).text }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE}>{word}</T>
      {agent ? (
        <View style={st.who} testID={`${testID}-agent`}>
          <CliMark kind={agent} />
          <T style={[TYPE.meta, { color: c['ink-2'] }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE}>{who}</T>
        </View>
      ) : null}
    </View>
  );
}

/** The mark of the agent and "chat · project · agent": which chat asks. */
export function Place({ id, title, place, testID = `row-place-${id}` }: { id: string; title: string; place: string | undefined; testID?: string }) {
  const { c } = useTheme();
  const kind = useApp((x) => x.sessions[id]?.kind) ?? 'claude';
  return (
    <View style={st.place}>
      <CliMark kind={kind} />
      <T style={[TYPE.meta, st.shrink, { color: c['ink-3'] }]} testID={testID}>{WORDS.request.place([title, place, cliName(kind)])}</T>
    </View>
  );
}

/**
 * The card's one plain title, the same words as the desktop card: what a shell command does ("Run tests", "Delete build folders"),
 * "Answer a question", "Review the plan", or the request's own title.
 */
export function cardTitle(p: Permission): string {
  if (p.isQuestion) return APPROVAL_CARD.copy.titles.question(Math.max(1, questionsOf(p.input).length));
  if (p.tool === 'ExitPlanMode') return APPROVAL_CARD.copy.titles.plan;
  const command = shellCommandOf(p);
  const held = command && p.held ? heldShellSteps(command, { cwd: '/', home: '/' }).map((h) => h.text) : [];
  return command ? outcomeTitle(command, judgeContextOf(p), held) : p.title ?? p.displayName ?? p.tool;
}

/** The project a chat's request runs in; undefined for a chat with none, or one the phone does not know. */
export function usePlace(sessionId: string): string | undefined {
  return useApp((x) => { const p = x.projects.find((y) => y.id === x.sessions[sessionId]?.projectId); return p && !p.quick ? p.name : undefined; });
}

/** What a request asks for, whole: its command, path or address, else the agent's words for it, else its title. */
export const askedFor = (p: Permission, title: string): string => requestDetail(p.input) ?? p.description ?? title;

/** The exact command in a box of its own: whole, wrapped, each step of a chain on its own line. Read out and copied as the command itself. */
export function CommandWell({ p, text, testID = 'command' }: { p: Permission; text: string; testID?: string }) {
  const { c } = useTheme();
  return (
    <View style={[st.well, { backgroundColor: c.well }]} testID={testID}>
      <T style={[TYPE.code, { color: c['well-foreground'] }]} accessibilityLabel={text} testID={`${testID}-text`}>{unbrokenWords(shellCommandOf(p) === text ? drawnCommand(text) : text)}</T>
    </View>
  );
}

/** Copy, as a quiet icon at the right end of a line. */
export function CopyIcon({ text, testID = 'command-copy' }: { text: string; testID?: string }) {
  const { c } = useTheme();
  return <Press label={C.copyCode} onPress={() => void copyText(text).catch(() => undefined)} testID={testID} hitSlop={0} style={st.copy}><Icon name="copy" color={c['ink-3']} size={SPACE.lg + SPACE.xs / 2} /></Press>;
}

/** The request, as the Mac has it at the moment of sending, still asks for what the person was shown when they answered. */
export const stillAsks = (shown: Permission) => (now: Permission): boolean => asked(now) === asked(shown) && (!now.held || !!shown.held);

// ---- Always allow -----------------------------------------------------------------------------------------------------------------

/** Ticket 2039: what Always allow covers and for how long, in words, with everything it would save. It grants nothing. */
export function AlwaysBody({ p, sessionId }: { p: Permission; sessionId: string }) {
  const { c } = useTheme();
  const cli = useApp((x) => x.sessions[sessionId]?.kind) ?? 'claude';
  const title = useApp((x) => x.sessions[sessionId]?.title);
  const place = usePlace(sessionId);
  const said = alwaysWords(alwaysScope(cli, p), cliName(cli));
  return (
    <>
      <View style={st.edge}><Place id={sessionId} title={title || GLOSSARY.newChat} place={place} testID="always-place" /></View>
      {said.covers ? <T style={[TYPE.rowTitle, st.edge, { color: c.foreground }]} testID="always-covers">{said.covers}</T> : null}
      <View style={[st.well, { backgroundColor: c.well }]} testID="always-list">
        {(said.list.length > 0 ? said.list : [askedFor(p, cardTitle(p))]).map((x) => <T key={x} style={[TYPE.code, { color: c['well-foreground'] }]} accessibilityLabel={x}>{unbrokenWords(x)}</T>)}
      </View>
      <T style={[TYPE.secondary, st.edge, { color: c['ink-2'] }]} testID="always-lasts">{said.lasts}</T>
    </>
  );
}

/** Cancel, or the grant itself. */
export function AlwaysButtons({ off, onCancel, onGrant }: { off: boolean; onCancel: () => void; onGrant: () => void }) {
  return (
    <AnswerRow labels={[WORDS.always.cancel, WORDS.always.grant]}>
      <Button label={WORDS.always.cancel} onPress={onCancel} testID="always-cancel" />
      <Button label={WORDS.always.grant} disabled={off} onPress={onGrant} testID="always-grant" />
    </AnswerRow>
  );
}

/** "Always allow…": opens the step that says what it covers. */
export function AlwaysRow({ off, onOpen }: { off: boolean; onOpen: () => void }) {
  const { c } = useTheme();
  return (
    <Press label={WORDS.always.open} hint={WORDS.always.openHelp} onPress={onOpen} disabled={off} testID={APPROVAL_TEST_IDS.always} hitSlop={0} style={st.always}>
      <T style={[TYPE.secondary, st.shrink, { color: off ? c['ink-2'] : c.link }]}>{WORDS.always.open}</T>
      <Chevron color={c['ink-3']} dir="right" size={SPACE.md + SPACE.xs / 2} />
    </Press>
  );
}

// ---- Questions --------------------------------------------------------------------------------------------------------------------

interface QuestionState { picked: Record<string, string[]>; /** IDX-1817 N13: the question being answered (0-based); the number of questions is the review step. */ step: number }
/** Ticket 1961: picks, by request and what it asks. They outlive the card and the sheet, like the Deny note. */
const useQuestions = create<Partial<Record<string, QuestionState>>>(() => ({}));
useApp.subscribe((s, prev) => { if (s.conn === 'unpaired' && prev.conn !== 'unpaired') useQuestions.setState({}, true); });
const FRESH: QuestionState = { picked: {}, step: 0 };
/** His own words for one question: saved with the drafts, so a restart keeps them. */
const otherKey = (id: string | undefined, question: string): string => `answer:${id} ${question}`;
export const questionKey = (p: Permission): string => `${p.id} ${asked(p)}`;
export const setQuestion = (key: string, next: (cur: QuestionState) => Partial<QuestionState>): void =>
  useQuestions.setState((all) => { const base = all[key] ?? FRESH; return { [key]: { ...base, ...next(base) } }; });

/** What typed words do to the question in front: the word on the button, and the act. Null = they are not its answer. */
export interface TypedAnswer { label: string; run: (text: string) => void }
/**
 * Ticket 2039: the message box is where another answer is typed. For the last or only question its words are the answer; before that they are kept
 * as this question's answer and the next one comes. With one option already picked where only one counts, or on the review step, the words are a
 * message of their own.
 */
export function useTypedAnswer(p: Permission | undefined, send: (answers: Record<string, string | string[]>) => void): TypedAnswer | null {
  const key = p ? questionKey(p) : '';
  const mine = useQuestions((x) => x[key]) ?? FRESH;
  const qs = p?.isQuestion ? questionsOf(p.input) : [];
  const cur = qs[mine.step];
  if (!p || !cur) return null;
  const picked = mine.picked[cur.question] ?? [];
  if (!cur.multiSelect && picked.length > 0) return null;
  const own = draftOf(otherKey(p.id, cur.question)).trim();
  const words = (text: string): string => (own ? `${own}\n${text}` : text);
  if (qs.length === 1) {
    return { label: WORDS.box.sendAnswer, run: (text) => {
      const built = answerQuestion([{ question: cur.question, multi: cur.multiSelect, picked, other: words(text) }]);
      if (built.ok) { setDraft(otherKey(p.id, cur.question), ''); send(built.answers); }
    } };
  }
  return { label: mine.step === qs.length - 1 ? P.questionReview : P.questionNext, run: (text) => {
    setDraft(otherKey(p.id, cur.question), words(text));
    setQuestion(key, (x) => ({ step: x.step + 1 }));
  } };
}

/**
 * The questions of a request, one at a time, then a review step when there are several. A tap on an option only picks it (a second tap takes it back);
 * the button sends. In the chat another answer is typed in the message box; away from it (`whole`, the Answer sheet) the question has a field of its own.
 * The state belongs to one request: another one starts empty. The card and the Answer sheet share it.
 */
export function useQuestion(p: Permission | undefined, o: { off: boolean; whole?: boolean; /** The words in the message box answer the question in front: its Send is the one button, and it takes the picks along. */ boxed?: boolean; onSend: (answers: Record<string, string | string[]>) => void; onSkip: () => void }): { ask: string; meta: string | null; body: ReactNode; actions: ReactNode } {
  const { c } = useTheme();
  const key = p ? questionKey(p) : '';
  const mine = useQuestions((x) => x[key]) ?? FRESH;
  const drafts = useDraftsUnder(`answer:${p?.id} `);
  const own = (question: string): string => drafts[otherKey(p?.id, question)] ?? '';
  const set = (next: (cur: QuestionState) => Partial<QuestionState>) => setQuestion(key, next);
  const qs = p?.isQuestion ? questionsOf(p.input) : [];
  const n = qs.length;
  if (n === 0) return { ask: '', meta: null, body: null, actions: null };
  const { off } = o;
  const choiceOf = (q: (typeof qs)[number]) => ({ question: q.question, multi: q.multiSelect, picked: mine.picked[q.question] ?? [], other: own(q.question) });
  const answered = (q: (typeof qs)[number]) => answerQuestion([choiceOf(q)]).ok;
  const send = () => { const built = answerQuestion(qs.map(choiceOf)); if (built.ok) o.onSend(built.answers); };
  const toggle = (question: string, label: string, multi: boolean) => set((cur) => {
    const was = cur.picked[question] ?? [];
    if (was.includes(label)) return { picked: { ...cur.picked, [question]: was.filter((x) => x !== label) } };
    // One answer only: the last thing he did counts, an option or his own words, never both on the screen.
    if (!multi) setDraft(otherKey(p?.id, question), '');
    return { picked: { ...cur.picked, [question]: multi ? [...was, label] : [label] } };
  });
  const answerText = (q: (typeof qs)[number]) => {
    const r = answerQuestion([choiceOf(q)]);
    if (!r.ok) return P.questionNoAnswer;
    const v = r.answers[q.question];
    return Array.isArray(v) ? v.join(', ') : String(v);
  };
  const step = Math.min(mine.step, n);
  const cur = qs[Math.min(step, n - 1)]!;
  const last = step === n - 1;
  /** The quiet ways out at the left, the one filled button at the right. */
  const row = (left: ReactNode, right: ReactNode): ReactNode => <View style={st.answers} testID="answer-row"><View style={st.quiets}>{left}</View>{right}</View>;
  const skip = <TextButton plain label={Q.dontAnswer} disabled={off} onPress={o.onSkip} testID={APPROVAL_TEST_IDS.questionSkip} />;
  const back = <TextButton plain label={P.questionBack} disabled={off} onPress={() => set((x) => ({ step: Math.max(0, x.step - 1) }))} testID="question-back" />;
  if (n > 1 && step >= n) {
    return {
      ask: P.questionReviewTitle, meta: null,
      body: (
        <View style={st.gap} testID="question-review">
          {qs.map((q, i) => (
            <Press key={q.question} onPress={() => set(() => ({ step: i }))} disabled={off} testID={`review-${i}`} hitSlop={0} style={[st.option, { backgroundColor: c.fill, borderColor: 'transparent' }]}>
              <View style={s.grow}>
                <T style={[TYPE.meta, { color: c['ink-2'] }]}>{q.question}</T>
                <T style={[TYPE.rowTitle, { color: c['foreground-strong'] }]}>{answerText(q)}</T>
              </View>
            </Press>
          ))}
        </View>
      ),
      actions: row(<>{back}{skip}</>, <Button variant="primary" label={P.questionSendAll} disabled={off || !qs.every(answered)} onPress={send} testID={APPROVAL_TEST_IDS.questionSend} style={st.go} />),
    };
  }
  const mark = (on: boolean) => (
    <View style={[st.mark, cur.multiSelect ? st.square : null, { borderColor: on ? c.accent : c['ink-3'], backgroundColor: on && cur.multiSelect ? c.accent : 'transparent' }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {on && !cur.multiSelect ? <View style={[st.dot, { backgroundColor: c.accent }]} /> : null}
    </View>
  );
  const optionStyle = (on: boolean) => [st.option, { backgroundColor: on ? c['accent-tint'] : c.fill, borderColor: on ? c.accent : 'transparent', opacity: off ? 0.38 : 1 }];
  const mineSaid = own(cur.question).trim();
  return {
    ask: cur.question,
    meta: n > 1 || cur.multiSelect ? Q.pick(step + 1, n, cur.multiSelect) : null,
    body: (
      <View key={cur.question} style={st.gap}>
        {cur.options.map((x, i) => {
          const on = (mine.picked[cur.question] ?? []).includes(x.label);
          return (
            <Press key={x.label} disabled={off} onPress={() => toggle(cur.question, x.label, cur.multiSelect)} testID={`answer-${i}`} hitSlop={0}
              state={{ selected: on }} role={cur.multiSelect ? 'checkbox' : 'radio'} style={optionStyle(on)}>
              <View style={s.grow}>
                <T style={[TYPE.rowTitle, { color: c['foreground-strong'] }]}>{x.label}</T>
                {x.description ? <T style={[TYPE.meta, { color: c['ink-2'] }]}>{x.description}</T> : null}
              </View>
              {mark(on)}
            </Press>
          );
        })}
        {o.whole ? (
          <Input value={own(cur.question)} onChangeText={(t) => { setDraft(otherKey(p?.id, cur.question), t); if (!cur.multiSelect && t.trim()) set((x) => ({ picked: { ...x.picked, [cur.question]: [] } })); }} placeholder={A.otherAnswer}
            accessibilityLabel={A.otherAnswer} testID={APPROVAL_TEST_IDS.questionOther} />
        ) : mineSaid ? (
          // His own words for this question, typed in the box or in the sheet. A tap puts them back in the box.
          <Press disabled={off} onPress={() => { setDraft(otherKey(p?.id, cur.question), ''); if (p) addToDraft(p.sessionId, mineSaid); }} testID="answer-own" hitSlop={0} hint={PHONE_CHAT.copy.edit} state={{ selected: true }} role={cur.multiSelect ? 'checkbox' : 'radio'} style={optionStyle(true)}>
            <T style={[TYPE.rowTitle, s.grow, { color: c['foreground-strong'] }]}>{mineSaid}</T>
            {mark(true)}
          </Press>
        ) : null}
      </View>
    ),
    actions: n === 1
      ? row(skip, o.boxed ? null : <Button variant="primary" label={B.sendAnswer} disabled={off || !answered(cur)} onPress={send} testID={APPROVAL_TEST_IDS.questionSend} style={st.go} />)
      : row(<>{step > 0 ? back : null}{skip}</>, o.boxed ? null : <Button variant="primary" label={last ? P.questionReview : P.questionNext} disabled={off || !answered(cur)} onPress={() => set((x) => ({ step: x.step + 1 }))} testID="question-next" style={st.go} />),
  };
}

// ---- The card ---------------------------------------------------------------------------------------------------------------------

/**
 * How much of a request its card shows, the first of these that fits: `full`; `strip`, the smaller one with the whole command (over the keyboard, or
 * where the full one takes too much of the screen); `cut`, a plan's first lines; `bare`, no command or plan at all, so no Allow either.
 */
type Form = 'full' | 'strip' | 'cut' | 'bare';
type Part = 'head' | 'middle' | 'foot';
interface Sizes { key: string; by: Partial<Record<Form, Partial<Record<Part, number>>>> }

/** What a request answers with when the message box is empty. */
const NO_WORDS = denyNoteMessage('');

/**
 * One request waiting on you, just above the message box, which is the only place to type (ticket 2039). Its risk and Copy, what it does, what it
 * loses, the whole command, and the answer. Allow is here only while the whole command is measured to be on the screen (`allowStep`): Low waits on
 * an Undo line, Medium is one tap (over the keyboard: Review first). Where it does not fit, and for serious and held requests, the button says Review and opens the whole request.
 * "Always allow…" opens a step that says what it covers. A plan has Approve only while all of it is on the screen. A form is answered on the Mac.
 * With the Mac unreachable every answer is off and says why. Nothing answers by itself, and the card never takes the keyboard.
 */
export function Approval({ p, sessionId, conn, more, room, typing }: { p: Permission; sessionId: string; conn: Connection; more?: number; /** The height between the chat's header and its message box; null = not known yet, and nothing can be allowed until it is. Absent: as much as it needs. */ room?: number | null; /** He writes in the message box. */ typing?: boolean }) {
  const { c } = useTheme();
  const online = useApp((x) => x.conn === 'online');
  const busy = useAnswering(sessionId);
  const { fontScale, width } = useWindowDimensions();
  const [always, setAlways] = useState<string | null>(() => (useShotSheet.getState().always ? asked(p) : null));
  useEffect(() => { bindAllowSender((item) => { sendArmedAllow(conn, item); }); }, [conn]);
  // ticket 1904: every answer goes through the app's one queue: kept while the Mac is away, never sent twice, and never given to a request that
  // took this one's place or no longer asks for what this card shows. It says how it went in the line under the buttons.
  const answer = (decision: 'allow' | 'deny' | 'always', extra: { answers?: Record<string, string | string[]>; message?: string } = {}) =>
    sendAnswer(conn, { sessionId, permissionId: p.id, decision: decision === 'deny' ? 'deny' : 'allow', always: decision === 'always', answers: extra.answers, message: extra.message }, stillAsks(p));
  const risk = tierOf(p);
  const serious = risk === 'high' || !!p.held;
  const title = cardTitle(p);
  const qs = p.isQuestion ? questionsOf(p.input) : [];
  const isPlan = p.tool === 'ExitPlanMode';
  const formOnMac = !!p.elicitation && qs.length === 0;
  const plain = qs.length === 0 && !isPlan && !formOnMac;
  const off = busy || !online;
  useStillReading(conn, sessionId, online && !!p.isQuestion);
  const question = useQuestion(p, { off, boxed: useBoxFocus((x) => x.answers === sessionId), onSend: (answers) => answer('allow', { answers }), onSkip: () => { denyHaptic(); answer('deny', { message: NO_WORDS }); } });
  const kind: CardKind = p.isQuestion || formOnMac ? 'question' : isPlan ? 'plan' : serious ? 'high' : risk;
  const detail = plain ? askedFor(p, title) : null;
  const loses = plain ? losesLine(p, serious ? 'high' : risk) : null;
  const plan = isPlan && typeof (p.input as { plan?: unknown } | null)?.plan === 'string' ? (p.input as { plan: string }).plan : '';

  // ---- Which form fits ---------------------------------------------------------------------------------------------------------------
  const forms: readonly Form[] = isPlan ? (plan ? ['full', 'cut', 'bare'] : ['bare']) : !plain ? ['full'] : serious ? (typing ? ['bare'] : ['full', 'bare']) : typing ? (risk === 'low' ? ['strip', 'bare'] : ['bare']) : ['full', 'strip', 'bare']; // while he types only a low risk (with its Undo) is allowed here; a medium one asks for Review first
  const key = [p.id, asked(p), title, loses ?? '', width, fontScale, typing ? 1 : 0, online ? 1 : 0, more ?? 0].join('\n');
  const [kept, setSizes] = useState<Sizes>({ key, by: {} });
  const sizes = kept.key === key ? kept : { key, by: {} };
  // While he types, the card may stand right under the header; else the end of the conversation stays in view above it.
  const R = PHONE_CHAT.request;
  const limit = room === undefined || room === null ? Infinity : typing && !isPlan ? room : Math.floor(qs.length > 0 ? room * R.questionShare : fontScale > PHONE_CHAT.wrapFromScale ? Math.min(room * R.largeShare, room - R.largeLeave) : Math.min(room * R.share, room - R.leave));
  const frame = (f: Form): number => (f === 'strip' || f === 'bare' ? st.small.paddingTop + st.small.paddingBottom + st.small.gap * 2 : st.big.paddingTop + st.big.paddingBottom + st.big.gap * 2);
  const heightOf = (f: Form): number | null => { const x = sizes.by[f]; return x?.head === undefined || x.middle === undefined || x.foot === undefined ? null : x.head + x.middle + x.foot + frame(f); };
  const form = forms.find((f) => { const h = heightOf(f); return h === null || h <= limit; }) ?? forms.at(-1)!;
  const height = heightOf(form);
  /** All of the command, or of the plan, is on the screen: measured, not guessed. */
  const whole = (form === 'full' || form === 'strip') && (room === undefined || (room !== null && height !== null && height <= limit));
  const note = (part: Part) => (h: number): void => setSizes((cur) => {
    const base = cur.key === key ? cur : { key, by: {} };
    return base.by[form]?.[part] === h ? cur : { key, by: { ...base.by, [form]: { ...base.by[form], [part]: h } } };
  });
  const had = sizes.by[form];
  const middleMax = room === undefined || room === null ? undefined : Math.max(HIT, limit - (had?.head ?? HIT) - (had?.foot ?? HIT) - frame(form));
  const small = form === 'strip' || form === 'bare';

  // ---- Its parts ---------------------------------------------------------------------------------------------------------------------
  // Not measured yet (for a moment, when it is first drawn): Allow keeps its place, and a press opens the whole request instead.
  const step = allowStep(serious ? 'high' : risk, form !== 'bare');
  const offerAlways = plain && !typing && step !== 'review' && alwaysAllowOffered(p, risk);
  const review = (): void => openAnswer(sessionId);
  const deny = (): void => { denyHaptic(); pendingAllows.undo(p.id); answer('deny'); };
  // Beside a keyboard the card comes up, or changes, right where he types: for a moment nothing is allowed by a tap.
  const steady = useSteady(`${questionKey(p)} ${typing ? 1 : 0}`, !!typing);
  const press = (): void => {
    if (step === 'review' || !whole) { review(); return; }
    if (!steady()) return;
    if (step === 'undo') { pendingAllows.pressAllow(p.id, sessionId); return; }
    allowSentHaptic();
    answer('allow');
  };
  const quiet = [small ? TYPE.meta : TYPE.secondary, { color: c['ink-2'] }];
  const head = (
    <View style={[st.head, small ? st.headSmall : null, detail && form !== 'bare' ? st.headCopy : null]}>
      <RiskLabel kind={kind} />
      {detail && form !== 'bare' ? <CopyIcon text={detail} /> : null}
    </View>
  );
  const ask = <T style={[small ? TYPE.section : TYPE.cardTitle, { color: c['foreground-strong'] }]} accessibilityRole="header" testID={qs.length > 0 ? 'question-text' : 'request-title'}>{qs.length > 0 ? question.ask : loses ? titleOverLoss(p, title) : title}</T>;
  let middle: ReactNode;
  let foot: ReactNode = null;
  const tall = small ? st.reach : st.tall;
  if (formOnMac) {
    middle = <>{ask}<T style={quiet} testID="form-on-mac">{P.formOnMac}</T></>;
  } else if (qs.length > 0) {
    middle = <>{ask}{question.meta ? <T style={quiet} testID="question-step">{question.meta}</T> : null}{question.body}</>;
    foot = question.actions;
  } else if (isPlan) {
    middle = <>{ask}{plan && form !== 'bare' ? <PlanText text={plan} cut={form === 'cut'} onRead={review} /> : null}</>;
    foot = (
      <AnswerRow labels={[WORDS.plan.keep, WORDS.plan.approve]}>
        <Button label={WORDS.plan.keep} disabled={off} onPress={() => answer('deny', { message: PERMISSION_ANSWER.keepPlanning })} testID="keep-planning" style={tall} />
        {form === 'full' ? <Button variant="primary" label={WORDS.plan.approve} disabled={off} onPress={() => { if (!whole) { review(); return; } if (!steady()) return; allowSentHaptic(); answer('allow'); }} testID="approve-plan" style={tall} />
          : <Button variant="primary" label={WORDS.plan.read} onPress={review} testID="plan-read" style={tall} />}
      </AnswerRow>
    );
  } else {
    const word = step === 'review' ? B.review : allowWordFor(title);
    middle = (
      <>
        {ask}
        {loses ? <T style={quiet} testID="risk-reason">{loses}</T> : null}
        {form === 'bare' ? null : <CommandWell p={p} text={detail!} />}
      </>
    );
    foot = (
      <>
        <AnswerRow labels={[B.deny, word]}>
          <Button label={B.deny} disabled={off} onPress={deny} testID={APPROVAL_TEST_IDS.deny} accessibilityLabel={`${B.deny}: ${title}`} style={tall} />
          <Button variant={step === 'review' ? 'secondary' : 'primary'} label={word} disabled={off} onPress={press} testID={APPROVAL_TEST_IDS.allow} accessibilityLabel={`${word}: ${title}`} style={tall} />
        </AnswerRow>
        {offerAlways ? <View style={st.last}><AlwaysRow off={off} onOpen={() => { if (whole) setAlways(asked(p)); }} /></View> : null}
      </>
    );
  }
  return (
    <StripeCard stripe={kind === 'low' ? c.border : kindInk(c, kind).stripe} testID="permission" style={small ? st.small : st.big}>
      {/* Drawn anew for each form: a part that kept its size would say nothing, and the form would never count as measured. */}
      <View key={`head ${form} ${key}`} testID="permission-head" onLayout={(e) => note('head')(e.nativeEvent.layout.height)}>{head}</View>
      <ScrollView key={`middle ${form} ${key}`} style={{ flexGrow: 0, maxHeight: middleMax }} onContentSizeChange={(_w, h) => note('middle')(h)} alwaysBounceVertical={false} keyboardShouldPersistTaps="handled" contentContainerStyle={small ? st.gapSmall : st.gap} nestedScrollEnabled testID="permission-scroll">{middle}</ScrollView>
      <View key={`foot ${form} ${key}`} testID="permission-foot" onLayout={(e) => note('foot')(e.nativeEvent.layout.height)} style={st.gap}>
        {foot}
        {online || formOnMac ? null : <T style={quiet} testID="answer-later">{P.answerLater}</T>}
        {more ? <T style={[TYPE.meta, { color: c['ink-3'] }]} testID="approval-more">{C.more(more)}</T> : null}
      </View>
      <PendingAllowToast />
      {/* It closes by itself when the request asks for something else than what it was opened on. */}
      <Sheet visible={offerAlways && always === asked(p)} hug onClose={() => setAlways(null)} title={WORDS.always.title} testID="always-sheet"
        footer={<AlwaysButtons off={off} onCancel={() => setAlways(null)} onGrant={() => { setAlways(null); allowSentHaptic(); pendingAllows.undo(p.id); answer('always'); }} />}>
        <AlwaysBody p={p} sessionId={sessionId} />
      </Sheet>
    </StripeCard>
  );
}

/** A plan in its box: all of it, or its first lines and a way to the rest. */
function PlanText({ text, cut, onRead }: { text: string; cut: boolean; onRead: () => void }) {
  const { c } = useTheme();
  const [lines, setLines] = useState<number | null>(null);
  const rest = lines === null ? null : lines - PHONE_CHAT.request.planLines;
  const style = [TYPE.secondary, st.planText, { color: c.foreground }];
  return (
    <>
      <View style={[st.well, { backgroundColor: c.well }]} testID="plan-text">
        <T style={style} selectable numberOfLines={cut ? PHONE_CHAT.request.planLines : undefined} cutOk={cut}>{text}</T>
        {/* The same words with no limit, only to say how many lines are left. */}
        {cut ? <T style={[style, st.measure]} cutOk accessibilityElementsHidden importantForAccessibility="no-hide-descendants" onTextLayout={(e) => setLines(e.nativeEvent.lines.length)}>{text}</T> : null}
      </View>
      {cut ? (
        <Press label={rest && rest > 0 ? WORDS.plan.moreLines(rest) : WORDS.plan.read} onPress={onRead} testID="plan-more" hitSlop={0} style={[st.door, { backgroundColor: c.fill }]}>
          <T style={[TYPE.secondary, st.shrink, { color: c.foreground }]}>{rest && rest > 0 ? WORDS.plan.moreLines(rest) : WORDS.plan.read}</T>
          <Chevron color={c['ink-3']} dir="right" size={SPACE.lg} />
        </Press>
      ) : null}
    </>
  );
}

/**
 * IDX-1592 (as the web phone app): an answer pair keeps its whole labels. Side by side while both words fit on one line at this text size;
 * otherwise one under the other, each as wide as the card. Decided from the row's measured width and the person's text scale
 * (phone-core `stackAnswers`), so a long word or a large text size never wraps a label or cuts it.
 */
export function AnswerRow({ labels, children }: { labels: readonly string[]; children: ReactNode }) {
  const [width, setWidth] = useState(0);
  const { fontScale } = useWindowDimensions();
  // Side by side each takes half, so both halves must hold the longer word.
  const longest = labels.reduce((a, b) => (b.length > a.length ? b : a), '');
  const stacked = stackAnswers({ width, labels: labels.map(() => longest), fontScale: Math.min(fontScale, MAX_SCALE), gap: SPACE.md, pad: SPACE.md });
  return (
    <View style={[st.actions, stacked ? st.stacked : null]} testID="answer-row" accessibilityHint={stacked ? 'stacked' : undefined} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {Children.map(children, (child) => (isValidElement(child) ? cloneElement(child as ReactElement<{ style?: unknown }>, { style: [st.tall, (child.props as { style?: unknown }).style, stacked ? null : st.half] }) : child))}
    </View>
  );
}

const st = {
  ...StyleSheet.create({
    shrink: { flexShrink: 1 },
    who: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs },
    kicker: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: SPACE.xs + SPACE.xs / 2, alignSelf: 'center' },
    place: { flexDirection: 'row', alignItems: 'flex-start', gap: SPACE.xs + SPACE.xs / 2 },
    /** In a sheet: words stand on the screen's text edge. */
    edge: { marginLeft: PHONE_GRID.text - PHONE_GRID.edge, marginRight: PHONE_GRID.text - PHONE_GRID.edge },
    /** The risk's line; with Copy at its end it is a little taller, and Copy's 44 pt reach past it. */
    head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: SPACE.xl + SPACE.xs, marginBottom: SPACE.xs / 2 - SPACE.sm },
    headSmall: { marginBottom: -(SPACE.xs + SPACE.xs / 2) },
    headCopy: { minHeight: SPACE.xxl },
    copy: { width: HIT, height: HIT, marginVertical: -(SPACE.xs + SPACE.xs / 2), marginRight: -(SPACE.sm + SPACE.xs / 2), alignItems: 'center', justifyContent: 'center' },
    well: { minHeight: SPACE.xxl + SPACE.sm, borderRadius: RADIUS.well, paddingHorizontal: SPACE.md, paddingVertical: SPACE.sm, overflow: 'hidden' },
    planText: { lineHeight: TYPE.rowTitle.lineHeight! },
    measure: { position: 'absolute', left: SPACE.md, right: SPACE.md, opacity: 0 },
    door: { minHeight: PHONE_GRID.buttonTall, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: SPACE.sm, borderRadius: RADIUS.control, paddingHorizontal: SPACE.md, paddingVertical: SPACE.sm },
    actions: { flexDirection: 'row', gap: SPACE.md },
    stacked: { flexDirection: 'column' },
    half: { flexGrow: 1, flexShrink: 1, flexBasis: 0 },
    tall: { minHeight: PHONE_GRID.buttonTall },
    reach: { minHeight: HIT },
    /** A question's row: the quiet ways out, then the one button. */
    answers: { minHeight: PHONE_GRID.buttonTall, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: SPACE.sm },
    quiets: { flexShrink: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: SPACE.sm },
    go: { minHeight: PHONE_GRID.buttonTall, minWidth: HIT * 4 - SPACE.lg },
    gap: { gap: SPACE.sm },
    gapSmall: { gap: SPACE.xs + SPACE.xs / 2 },
    /** Last on the card, its 44 pt reach into the card's foot. */
    last: { marginBottom: -SPACE.sm },
    always: { minHeight: HIT, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: SPACE.sm },
    /** An answer is a 52 pt row with its mark (a circle, or a square for many) at the right; selected = accent ring and tint. */
    option: { minHeight: HIT + SPACE.sm, flexDirection: 'row', alignItems: 'center', gap: SPACE.md, paddingHorizontal: SPACE.md, paddingVertical: SPACE.xs, borderRadius: RADIUS.well, borderWidth: HAIRLINE },
    mark: { width: SPACE.lg + SPACE.xs, height: SPACE.lg + SPACE.xs, borderRadius: RADIUS.pill, borderWidth: HAIRLINE * 1.8, alignItems: 'center', justifyContent: 'center' },
    square: { borderRadius: SPACE.xs + SPACE.xs / 2 },
    dot: { width: SPACE.sm + SPACE.xs / 2, height: SPACE.sm + SPACE.xs / 2, borderRadius: RADIUS.pill },
  }),
  /** The card's own room, read by the fit too. */
  big: { paddingTop: SPACE.sm, paddingBottom: SPACE.md, gap: SPACE.sm },
  small: { paddingTop: SPACE.xs, paddingBottom: SPACE.sm + SPACE.xs / 2, gap: SPACE.xs + SPACE.xs / 2 },
};
