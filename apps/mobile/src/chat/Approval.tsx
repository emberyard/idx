import { Children, cloneElement, isValidElement, useEffect, useRef, useState, type ReactElement, type ReactNode, type ComponentRef } from 'react';
import { reportMeasure } from '../truncation';
import { Keyboard, ScrollView, StyleSheet, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import {
  allowStep,
  allowWordFor,
  outcomeTitle,
  saysScope,
  alwaysAllowOffered,
  answerQuestion,
  APPROVAL_TEST_IDS,
  approvalButtons,
  commandClippedOnCard,
  denyNoteMessage,
  fitsInView,
  INBOX_COMMAND_LINES,
  questionsOf,
  requestDetail,
  stackAnswers,
  unbrokenWords,
  wrappedCommandLines,
  type Connection,
} from '@idx/phone-core';
import { create } from 'zustand';
import { useShotSheet } from '../shotFixture';
import { APPROVAL_CARD, APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import { alwaysLabel, alwaysScope } from '@idx/protocol/command-steps';
import { judgeContextOf, requestTier, shellCommandOf, type RequestTier } from '@idx/protocol/approval-tier';
import { heldShellSteps } from '@idx/protocol/bypass-policy';
import { RISK_RULE, RISK_STRIPE } from '@idx/tokens';
import { PERMISSION_ANSWER, PHONE_CHAT_V2, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import type { Permission } from '@idx/protocol/schemas';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import { allowSentHaptic, denyHaptic } from '../haptic';
import { hasAnswerSheet, openAnswer } from '../answer';
import { asked } from '../net';
import { bindAllowSender, isAnswering, onAnswerSettled, pendingAllows, PendingAllowToast, sendAnswer, sendArmedAllow } from '../safeAllow';
import { copyText } from '../screens/ChatParts';
import { useStillReading } from './stillReading';
import { useApp } from '../store';
import { BIG, CHROME_SCALE, HAIRLINE, HIT, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme, type Palette } from '../theme';
import { s } from '../ui';
import { Button, CliMark, cliName, CodeWell, Icon, Input, Press, StripeCard, T, TextButton, type IconName } from '../kit';
import { setDraft, useDrafts } from '../drafts';
import { Sheet } from '../kit';

const A = PHONE_REMOTE.app;
const C = PHONE_CHAT_V2.copy;
const P = PHONE_NATIVE.approval;
/** A command longer than this many lines folds behind "Show the whole command" on the card (the sheets always show all of it). */
export const COMMAND_FOLD_LINES = 6;
/** One or two lines more are simply shown: the word that opens them would take as much room. */
const COMMAND_WHOLE_LINES = COMMAND_FOLD_LINES + 2;
/** About this many characters fit one line of the code well on the smallest iPhone. */
const LINE_CHARS = 38;

/** How many lines a command takes on a small iPhone, wrapped. */
export function commandLines(text: string): number {
  return wrappedCommandLines(text, LINE_CHARS);
}

export { commandClippedOnCard, INBOX_COMMAND_LINES };

/** The card draws only the start of this command, behind Show the whole command. */
const commandFolds = (text: string): boolean => commandLines(text) > COMMAND_WHOLE_LINES;

/** What a card asks for: a tool request at a risk tier, or a question / plan / form, which waits on you (amber). */
export type CardKind = RequestTier | 'question' | 'plan';

/** The shape that goes with the words (the desktop's shield, triangle, octagon; a question mark and a list for the asks). */
const KIND_ICON: Readonly<Record<CardKind, IconName>> = { low: 'shield', medium: 'warn', high: 'octagon', question: 'question', plan: 'plan' };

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

/** The risk in words at the top of a card: the shape and the word in the risk ink, on no chip. Never colour alone. */
export function RiskLabel({ kind, testID = 'risk-pill', agent }: { kind: CardKind; testID?: string; /** Who asks (the chat's kind): its mark and name after the word. */ agent?: string | undefined }) {
  const { c } = useTheme();
  const ink = kindInk(c, kind).text;
  const word = kindWord(kind);
  const who = agent ? cliName(agent) : undefined;
  return (
    <View style={st.kicker} accessible accessibilityLabel={who ? `${word}, ${who}` : word} testID={testID}>
      <Icon name={KIND_ICON[kind]} color={ink} size={TYPE.footnote.fontSize!} />
      <T style={[TYPE.metaStrong, st.shrink, { color: ink }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE}>{word}</T>
      {agent ? (
        <View style={st.who} testID={`${testID}-agent`}>
          <CliMark kind={agent} />
          <T style={[TYPE.meta, { color: c['ink-2'] }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE}>{who}</T>
        </View>
      ) : null}
    </View>
  );
}

/** Older name, kept for the Inbox sheet: a risk tier, or a question or plan. */
export function RiskPill({ risk, question, plan }: { risk: RequestTier; question?: boolean; plan?: boolean }) {
  return <RiskLabel kind={question ? 'question' : plan ? 'plan' : risk} />;
}

/**
 * The card's one plain title, the same words as the desktop card: what a shell command does ("Run tests", "Delete build folders"),
 * "Answer a question", "Review the plan", or the request's own title.
 */
export function cardTitle(p: Permission, place?: string | undefined): string {
  if (p.isQuestion) return APPROVAL_CARD.copy.titles.question(Math.max(1, questionsOf(p.input).length));
  if (p.tool === 'ExitPlanMode') return APPROVAL_CARD.copy.titles.plan;
  const command = shellCommandOf(p);
  const held = command && p.held ? heldShellSteps(command, { cwd: '/', home: '/' }).map((h) => h.text) : [];
  return command ? outcomeTitle(command, place, judgeContextOf(p), held) : p.title ?? p.displayName ?? p.tool;
}

/** The project a chat's request runs in; undefined for a chat with none, or one the phone does not know. */
export function usePlace(sessionId: string): string | undefined {
  return useApp((x) => { const p = x.projects.find((y) => y.id === x.sessions[sessionId]?.projectId); return p && !p.quick ? p.name : undefined; });
}

/** The words of "Always allow" for this request and this chat's agent, as the Mac's card says them: what it covers, and for how long. */
export function useAlways(sessionId: string, p: Permission | undefined): { label: string; hint: string } | null {
  const cli = useApp((x) => x.sessions[sessionId]?.kind ?? 'claude');
  if (!p) return null;
  const scope = alwaysScope(cli, p);
  return { label: alwaysLabel(scope), hint: scope.hint };
}

/**
 * The exact command, wrapped (never "scroll sideways"): every character is readable without a gesture. On a card a long one folds
 * after `COMMAND_FOLD_LINES` with the count of what is hidden; in a sheet it is always whole. Copy sits in the header.
 */
export function CommandWell({ text, full, testID = 'command' }: { text: string; full?: boolean; testID?: string }) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const lines = commandLines(text);
  const folds = !full && commandFolds(text);
  const shown = !folds || open;
  const moreLabel = open ? P.showLess : `${P.showAll} · ${PHONE_NATIVE.needs.moreLines(lines - COMMAND_FOLD_LINES)}`;
  // Phone v2: the command sits in the kit well (no header row); copy is a quiet icon in its corner; a long one folds with a fade.
  return (
    <CodeWell text={unbrokenWords(text, LINE_CHARS)} spoken={text} testID={testID} onCopy={() => void copyText(text).catch(() => undefined)} copyLabel={C.copyCode} lines={shown ? undefined : COMMAND_FOLD_LINES}
      footer={
        <>
          {!shown ? (
            <View pointerEvents="none" style={st.fade} testID={`${testID}-fade`}>
              <View style={[st.fadeBand, { backgroundColor: c.well, opacity: 0.2 }]} />
              <View style={[st.fadeBand, { backgroundColor: c.well, opacity: 0.55 }]} />
              <View style={[st.fadeBand, { backgroundColor: c.well, opacity: 0.9 }]} />
            </View>
          ) : null}
          {folds ? <TextButton inline align="flex-start" expanded={open} label={moreLabel} onPress={() => setOpen((o) => !o)} testID={`${testID}-more`} /> : null}
        </>
      } />
  );
}

/** The request, as the Mac has it at the moment of sending, still asks for what the person was shown when they answered. */
export const stillAsks = (shown: Permission) => (now: Permission): boolean => asked(now) === asked(shown) && (!now.held || !!shown.held);

interface QuestionState { picked: Record<string, string[]>; more: boolean; /** IDX-1817 N13: the question being answered (0-based); the number of questions is the review step. */ step: number }
/** Ticket 1961: picks, by request and what it asks. They outlive the card and the sheet, like the Deny note. */
const useQuestions = create<Partial<Record<string, QuestionState>>>(() => ({}));
useApp.subscribe((s, prev) => { if (s.conn === 'unpaired' && prev.conn !== 'unpaired') useQuestions.setState({}, true); });
const FRESH: QuestionState = { picked: {}, more: false, step: 0 };
/** His own words for one question: saved with the drafts, so a restart keeps them. */
const otherKey = (id: string | undefined, question: string): string => `answer:${id} ${question}`;

/**
 * The questions of a request, one at a time, then a review step when there are several. A tap on an option only picks it; the button sends.
 * `whole`: every option is listed at once and the buttons are the sheet's big ones. The state belongs to one request: another one starts empty.
 * The card and the Answer sheet share it.
 */
export function useQuestion(p: Permission | undefined, o: { off: boolean; whole?: boolean; onSend: (answers: Record<string, string | string[]>) => void; onSkip: () => void }): { body: ReactNode; actions: ReactNode } {
  const { c } = useTheme();
  const key = p ? `${p.id} ${asked(p)}` : '';
  const mine = useQuestions((x) => x[key]) ?? FRESH;
  const drafts = useDrafts();
  const own = (question: string): string => drafts[otherKey(p?.id, question)] ?? '';
  const set = (next: (cur: QuestionState) => Partial<QuestionState>) => useQuestions.setState((all) => { const base = all[key] ?? FRESH; return { [key]: { ...base, ...next(base) } }; });
  const qs = p?.isQuestion ? questionsOf(p.input) : [];
  const n = qs.length;
  if (n === 0) return { body: null, actions: null };
  const { off } = o;
  const size = o.whole ? 'big' as const : 'regular' as const;
  const choiceOf = (q: (typeof qs)[number]) => ({ question: q.question, multi: q.multiSelect, picked: mine.picked[q.question] ?? [], other: own(q.question) });
  const answered = (q: (typeof qs)[number]) => answerQuestion([choiceOf(q)]).ok;
  const send = () => { const built = answerQuestion(qs.map(choiceOf)); if (built.ok) o.onSend(built.answers); };
  const toggle = (question: string, label: string, multi: boolean) => set((cur) => {
    const was = cur.picked[question] ?? [];
    // One answer only: the last thing he did counts, an option or his own words, never both on the screen.
    if (!multi) { setDraft(otherKey(p?.id, question), ''); return { picked: { ...cur.picked, [question]: [label] } }; }
    return { picked: { ...cur.picked, [question]: was.includes(label) ? was.filter((x) => x !== label) : [...was, label] } };
  });
  const answerText = (q: (typeof qs)[number]) => {
    const r = answerQuestion([choiceOf(q)]);
    if (!r.ok) return P.questionNoAnswer;
    const v = r.answers[q.question];
    return Array.isArray(v) ? v.join(', ') : String(v);
  };
  const step = Math.min(mine.step, n);
  const cur = qs[Math.min(step, n - 1)]!;
  const last = n === 1 || step === n - 1;
  const skip = <Button size={size} variant="secondary" label={PHONE_WORK.copy.answer.decline} disabled={off} onPress={o.onSkip} testID={APPROVAL_TEST_IDS.questionSkip} />;
  const back = <Button size={size} variant="secondary" label={P.questionBack} disabled={off} onPress={() => set((x) => ({ step: Math.max(0, x.step - 1) }))} testID="question-back" />;
  if (n > 1 && step >= n) {
    return {
      body: (
        <>
          <T style={[TYPE.cardTitle, { color: c['foreground-strong'] }]} accessibilityRole="header" testID="question-review">{P.questionReviewTitle}</T>
          {qs.map((q, i) => (
            <Press key={q.question} onPress={() => set(() => ({ step: i }))} disabled={off} testID={`review-${i}`} hitSlop={0} style={[st.option, { backgroundColor: c.fill, borderColor: 'transparent' }]}>
              <View style={s.grow}>
                <T style={[TYPE.secondary, { color: c['ink-2'] }]}>{q.question}</T>
                <T style={[TYPE.rowTitle, SEMIBOLD, { color: c['foreground-strong'] }]}>{answerText(q)}</T>
              </View>
            </Press>
          ))}
        </>
      ),
      actions: (
        <AnswerRow labels={[P.questionBack, P.questionSendAll]}>
          {back}
          <Button size={size} variant="primary" label={P.questionSendAll} disabled={off || !qs.every(answered)} onPress={send} testID={APPROVAL_TEST_IDS.questionSend} />
        </AnswerRow>
      ),
    };
  }
  const all = !!o.whole || mine.more || cur.options.length <= 2;
  return {
    body: (
      <View key={cur.question} style={st.scrollInner}>
        {n > 1 ? <T style={[TYPE.meta, { color: c['ink-3'] }]} testID="question-step">{P.questionStep(step + 1, n)}</T> : null}
        {n > 1 ? <T style={[TYPE.secondary, SEMIBOLD, { color: c.foreground }]}>{cur.question}</T> : null}
        {(all ? cur.options : cur.options.slice(0, 2)).map((x, i) => {
          const on = (mine.picked[cur.question] ?? []).includes(x.label);
          return (
            <Press key={x.label} disabled={off} onPress={() => toggle(cur.question, x.label, cur.multiSelect)} testID={`answer-${i}`} hitSlop={0}
              state={{ selected: on }} role={cur.multiSelect ? 'checkbox' : 'radio'}
              style={[st.option, { backgroundColor: on ? c['accent-tint'] : c.fill, borderColor: on ? c.accent : 'transparent', opacity: off ? 0.38 : 1 }]}>
              <View style={[cur.multiSelect ? st.box : st.radio, { borderColor: on ? c.accent : c['ink-3'], backgroundColor: on && cur.multiSelect ? c.accent : 'transparent' }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                {on && !cur.multiSelect ? <View style={[st.radioDot, { backgroundColor: c.accent }]} /> : null}
              </View>
              <View style={s.grow}>
                <T style={[TYPE.rowTitle, on ? SEMIBOLD : null, { color: c['foreground-strong'] }]}>{x.label}</T>
                {x.description ? <T style={[TYPE.secondary, { color: c['ink-2'] }]}>{x.description}</T> : null}
              </View>
            </Press>
          );
        })}
        {all ? null : <Button variant="quiet" label={P.moreOptions} onPress={() => set(() => ({ more: true }))} testID="more-options" />}
        <Input value={own(cur.question)} onChangeText={(t) => { setDraft(otherKey(p?.id, cur.question), t); if (!cur.multiSelect && t.trim()) set((x) => ({ picked: { ...x.picked, [cur.question]: [] } })); }} placeholder={A.otherAnswer}
          accessibilityLabel={A.otherAnswer} testID={APPROVAL_TEST_IDS.questionOther} />
      </View>
    ),
    actions: n === 1 ? (
      <AnswerRow labels={[PHONE_WORK.copy.answer.decline, PHONE_WORDS.buttons.sendAnswer]}>
        {skip}
        <Button size={size} variant="primary" label={PHONE_WORDS.buttons.sendAnswer} disabled={off || !answered(cur)} onPress={send} testID={APPROVAL_TEST_IDS.questionSend} />
      </AnswerRow>
    ) : (
      <AnswerRow labels={[P.questionBack, P.questionReview]}>
        {step > 0 ? back : skip}
        <Button size={size} variant="primary" label={last ? P.questionReview : P.questionNext} disabled={off || !answered(cur)} onPress={() => set((x) => ({ step: x.step + 1 }))} testID="question-next" />
      </AnswerRow>
    ),
  };
}

/**
 * One request waiting on you, pinned above the message box. The whole command, wrapped; the Mac's reason; then the answer.
 * Allow is here only while the whole command is on the screen (`allowStep`): Low waits on an Undo line, Medium is one tap. When any
 * of it is folded or scrolled out of the card, and for serious (and held) requests, the button says Review and opens the full
 * request. Always allow is a visible one-tap button under the answers when the Mac offers it and Allow is offered. Questions and
 * plans answer as before; a form is answered on the Mac. While he types a message the card is one line (`folded`).
 * With the Mac unreachable every answer is off and says why. Nothing answers by itself.
 */
export function Approval({ p, sessionId, conn, more, sheet, openSheet: openSheetProp, cap, holdPreview: holdPreviewProp, onSheetClose, folded }: { /** He is typing in the message box: the request takes one line. */ folded?: boolean; p: Permission; sessionId: string; conn: Connection; more?: number; sheet?: boolean; /** Starts with a sheet open (the layout inventory). */ openSheet?: 'medium' | 'serious'; /** Pinned: the most the request part may take before it scrolls; the answers stay below it. */ cap?: number; /** Pictures: opens the Review sheet. Sends nothing. */ holdPreview?: number; /** IDX-1343: sheet only (the Inbox's Review): the card is not drawn, and this is called when the sheet closes. */ onSheetClose?: () => void }) {
  const { c } = useTheme();
  const online = useApp((x) => x.conn === 'online');
  const shot = useShotSheet((x) => x.sheet);
  const openSheet = openSheetProp ?? shot?.open;
  const holdPreview = holdPreviewProp ?? shot?.hold;
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<'medium' | 'serious' | null>(openSheet ?? null);
  useEffect(() => { if (confirm === null) onSheetClose?.(); }, [confirm]); // eslint-disable-line react-hooks/exhaustive-deps
  // Pictures build only: Always allow's height and its distance below the Deny / Allow row.
  const answersBox = useRef<{ y: number; height: number } | null>(null);
  const alwaysBox = useRef<{ y: number; height: number } | null>(null);
  const reportAlways = () => {
    const a = answersBox.current; const b = alwaysBox.current;
    if (!a || !b) return;
    reportMeasure('alwaysHeight', b.height);
    reportMeasure('alwaysGapBelowAnswers', b.y - (a.y + a.height));
  };
  useEffect(() => {
    bindAllowSender((item) => {
      sendArmedAllow(conn, item);
    });
  }, [conn]);
  // ticket 1904: every answer goes through the app's one queue: kept while the Mac is away, never sent twice, and never given to a request that
  // took this one's place or no longer asks for what this card shows. It says how it went in the line under the buttons.
  useEffect(() => onAnswerSettled(() => setBusy(isAnswering(sessionId))), [sessionId]);
  const answer = (decision: 'allow' | 'deny' | 'always', extra: { answers?: Record<string, string | string[]>; message?: string } = {}) => {
    setBusy(true);
    const { answers, message } = extra;
    sendAnswer(conn, { sessionId, permissionId: p.id, decision: decision === 'deny' ? 'deny' : 'allow', always: decision === 'always', answers, message }, stillAsks(p));
  };
  const scope = useAlways(sessionId, p)!;
  const risk = tierOf(p);
  const { fontScale } = useWindowDimensions();
  const oneLine = folded || (alwaysAllowOffered(p, risk) && fontScale >= PHONE_CHAT.foldAlwaysFromScale);
  const serious = risk === 'high' || !!p.held;
  const place = usePlace(sessionId);
  const title = cardTitle(p, place);
  const qs = p.isQuestion ? questionsOf(p.input) : [];
  const isPlan = p.tool === 'ExitPlanMode';
  const formOnMac = !!p.elicitation && qs.length === 0;
  const off = busy || !online;
  useStillReading(conn, sessionId, online && !!p.isQuestion);
  const question = useQuestion(p, { off, onSend: (answers) => answer('allow', { answers }), onSkip: () => { denyHaptic(); answer('deny', { message: denyNoteMessage('') }); } });
  // A 3 pt stripe on the left edge says the risk before the words do (never colour alone: the words name it too). Same table as the desktop.
  const kind: CardKind = p.isQuestion || formOnMac ? 'question' : isPlan ? 'plan' : serious ? 'high' : risk;
  const stripe = kindInk(c, kind).stripe;
  const muted = [TYPE.secondary, { color: c['ink-2'] }];
  const agent = useApp((x) => x.sessions[sessionId]?.kind);
  const head = <RiskLabel kind={kind} agent={agent} />;
  // Ticket 1970: the exact command, file or address is what is read before Allow. The agent's own words about it are only a note above it.
  const exact = requestDetail(p.input);
  const detail = exact ?? p.description;
  const said = exact && p.description && p.description !== exact && p.description !== title ? p.description : null;
  // Whether all of it is on the screen: the command is not folded, and the capped card has nothing scrolled out of it (measured).
  const [room, setRoom] = useState<{ content: number | null; view: number | null }>({ content: null, view: null });
  const whole = !(detail && commandFolds(detail)) && (cap === undefined || fitsInView(room.content, room.view));
  const step = allowStep(serious ? 'high' : risk, whole);
  const plain = qs.length === 0 && !isPlan && !formOnMac;
  // Review: the whole request, in the one place it is read and answered (ticket 1904).
  const review = () => {
    Keyboard.dismiss();
    if (hasAnswerSheet()) openAnswer(sessionId);
    else setConfirm(serious ? 'serious' : 'medium');
  };
  const deny = () => { denyHaptic(); pendingAllows.undo(p.id); answer('deny'); };
  const heading = (
    <>
      {/* The title says what would happen, so it is never cut. */}
      <T style={[TYPE.cardTitle, { color: c['foreground-strong'] }]} accessibilityRole="header">{title}</T>
      {qs.length === 1 ? <T style={[TYPE.reading, { color: c.foreground }]} testID="question-text">{qs[0]!.question}</T> : null}
    </>
  );
  const moreLine = more ? <T style={[TYPE.meta, { color: c['ink-3'] }]} testID="approval-more">{C.more(more)}</T> : null;
  // Ticket 1947: "no, do this" is written in the Answer sheet (typed or spoken), never behind a hold. An Allow still in its Undo time is taken back.
  const instead = <TextButton label={PHONE_WORK.copy.answer.instead} disabled={off} onPress={() => { pendingAllows.undo(p.id); openAnswer(sessionId, true); }} testID={APPROVAL_TEST_IDS.denyNote} />;

  let body;
  let footer: React.ReactNode = null;
  if (formOnMac) {
    body = <T style={muted} testID="form-on-mac">{P.formOnMac}</T>;
  } else if (qs.length > 0) {
    body = question.body;
    footer = question.actions;
  } else if (isPlan) {
    const plan = typeof (p.input as { plan?: unknown } | null)?.plan === 'string' ? (p.input as { plan: string }).plan : '';
    const [left, right] = approvalButtons('plan');
    const planButton = (action: typeof left.action, emphasis: typeof left.emphasis) => (
      action === 'approvePlan'
        ? <Button variant={emphasis === 'primary' ? 'primary' : 'secondary'} label={PHONE_WORDS.buttons.approvePlan} disabled={off} onPress={() => answer('allow')} testID="approve-plan" style={s.grow} />
        : <Button variant={emphasis === 'primary' ? 'primary' : 'secondary'} label={PHONE_WORDS.buttons.keepPlanning} disabled={off} onPress={() => answer('deny', { message: PERMISSION_ANSWER.keepPlanning })} testID="keep-planning" style={s.grow} />
    );
    body = plan ? <ScrollView style={[st.plan, { backgroundColor: c.well }]} nestedScrollEnabled><T style={[TYPE.secondary, { color: c.foreground }]} selectable>{plan}</T></ScrollView> : null;
    footer = (
      <>
        <AnswerRow labels={[PHONE_WORDS.buttons.approvePlan, PHONE_WORDS.buttons.keepPlanning]}>
          {planButton(left.action, left.emphasis)}
          {planButton(right.action, right.emphasis)}
        </AnswerRow>
        {instead}
      </>
    );
  } else {
    const command = detail ?? title;
    const sendAllow = () => { allowSentHaptic(); setConfirm(null); answer('allow'); };
    const reason = p.risk?.reason;
    const press = () => {
      if (step === 'review') { review(); return; }
      if (step === 'undo') { pendingAllows.pressAllow(p.id, sessionId); return; }
      sendAllow();
    };
    const offerAlways = step !== 'review' && alwaysAllowOffered(p, risk);
    const always = () => { if (!offerAlways) return; allowSentHaptic(); pendingAllows.undo(p.id); answer('always'); };
    const [left, right] = approvalButtons(serious ? 'high' : risk);
    body = (
      <>
        {reason ? <T style={muted} testID="risk-reason">{reason}</T> : null}
        {said ? <T style={muted} testID="request-note">{said}</T> : null}
        {detail ? <CommandWell text={detail} /> : null}
        {confirm === 'medium' ? (
        <Sheet visible hug onClose={() => setConfirm(null)} title={C.confirmTitle} testID={APPROVAL_TEST_IDS.confirm}
          footer={
            <>
              <Button size="big" variant="secondary" label={PHONE_WORDS.buttons.deny} disabled={off} onPress={() => { denyHaptic(); setConfirm(null); answer('deny'); }} testID={APPROVAL_TEST_IDS.confirmDeny} />
              <Button size="big" variant="primary" label={allowWordFor(title, place)} disabled={off} onPress={sendAllow} testID={APPROVAL_TEST_IDS.hold} />
              <Button size="big" variant="quiet" label={APPROVAL_FLOW.copy.decideLater} onPress={() => setConfirm(null)} testID="allow-confirm-later" />
            </>
          }>
          <RiskLabel kind={risk === 'low' ? 'low' : 'medium'} />
          <T style={[TYPE.subhead, { color: c['muted-foreground'] }]}>{title}</T>
          <CommandWell text={command} full testID="allow-confirm-command" />
          {reason ? <T style={muted}>{reason}</T> : null}
        </Sheet>
        ) : null}
        {confirm === 'serious' || holdPreview !== undefined ? (
        <Sheet visible hug onClose={() => setConfirm(null)} title={P.seriousTitle} testID="allow-serious"
          footer={
            <>
              <Button size="big" variant="secondary" label={PHONE_WORDS.buttons.deny} disabled={off} onPress={() => { denyHaptic(); setConfirm(null); answer('deny'); }} testID="allow-serious-deny" />
              <Button size="big" variant="primary" label={allowWordFor(title, place)} disabled={off} onPress={sendAllow} testID={APPROVAL_TEST_IDS.hold} />
              <Button size="big" variant="quiet" label={APPROVAL_FLOW.copy.decideLater} onPress={() => setConfirm(null)} testID="allow-serious-later" />
            </>
          }>
          <RiskLabel kind="high" />
          <T style={[TYPE.subhead, { color: c.foreground }]}>{title}</T>
          {reason ? <T style={muted}>{reason}</T> : null}
          <CommandWell text={command} full testID="allow-serious-command" />
        </Sheet>
        ) : null}
      </>
    );
    const denyButton = (
      <Button variant={left.emphasis === 'primary' ? 'primary' : 'secondary'} label={PHONE_WORDS.buttons.deny} disabled={off}
        onPress={deny} testID={APPROVAL_TEST_IDS.deny} style={st.answer} />
    );
    const allowWord = step === 'review' ? PHONE_WORDS.buttons.review : allowWordFor(title, place);
    const allowButton = <Button variant={right.emphasis === 'primary' ? 'primary' : 'secondary'} label={allowWord} disabled={off} onPress={press} testID={APPROVAL_TEST_IDS.allow} style={st.answer} {...(step === 'review' ? { accessibilityLabel: `${allowWord}: ${title}` } : {})} />;
    footer = (
      <>
        <AnswerRow labels={[PHONE_WORDS.buttons.deny, allowWord]} onLayout={(e) => { answersBox.current = e.nativeEvent.layout; reportAlways(); }}>
          {left.action === 'deny' ? denyButton : allowButton}
          {right.action === 'deny' ? denyButton : allowButton}
        </AnswerRow>
        {instead}
        {/* IDX-1343: one visible tap, 44 pt tall, set apart from Deny and Allow by its own gap so a thumb on either cannot reach it. */}
        {offerAlways ? (
          <View style={st.always} onLayout={(e) => { alwaysBox.current = e.nativeEvent.layout; reportAlways(); }}>
            <Button variant="quiet" label={scope.label} accessibilityHint={scope.hint} disabled={off} onPress={always} testID={APPROVAL_TEST_IDS.always} />
            {saysScope(scope) ? null : <T style={[TYPE.meta, st.hint, { color: c['ink-3'] }]} testID="always-hint">{scope.hint}</T>}
          </View>
        ) : null}
      </>
    );
  }
  const top = <>{head}{heading}{body}</>;
  // The keyboard shortened the card while he types in a question's own field (its last thing): that end stays on screen.
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const showField = () => { if (qs.length > 0 && Keyboard.isVisible?.()) scroller.current?.scrollToEnd({ animated: false }); };
  const sheetUp = confirm !== null || holdPreview !== undefined;
  if (oneLine && !sheetUp && !shot) {
    // ticket 2024: who and how risky, the whole title, one line of the command, then the buttons: Deny first, always, side by side or stacked.
    const what = qs[0]?.question ?? (formOnMac ? P.formOnMac : title);
    const openWord = qs.length > 0 ? PHONE_WORDS.buttons.answer : PHONE_WORDS.buttons.review;
    const command = qs.length === 0 && !isPlan && !formOnMac ? detail : null;
    return (
      <StripeCard stripe={stripe} testID="permission">
        <View style={st.foldLine} testID="request-line">
          {head}
          {/* The agent writes these words at any length: they are never cut, and past the card's room they scroll, so the buttons and the box stay on screen. */}
          <ScrollView style={{ maxHeight: cap, flexGrow: 0 }} nestedScrollEnabled keyboardShouldPersistTaps="handled" testID="request-words">
            <T style={[TYPE.secondary, SEMIBOLD, { color: c['foreground-strong'] }]} testID="request-title">{what}</T>
          </ScrollView>
          {command ? <View style={[st.foldCommand, { backgroundColor: c.well }]}><T style={[TYPE.code, { color: c['well-foreground'] }]} numberOfLines={1} cutOk testID="request-command">{command}</T></View> : null}
          {formOnMac ? null : (
            <AnswerRow labels={plain ? [PHONE_WORDS.buttons.deny, openWord] : [openWord]}>
              {plain ? <Button label={PHONE_WORDS.buttons.deny} disabled={off} onPress={deny} testID={APPROVAL_TEST_IDS.deny} accessibilityLabel={`${PHONE_WORDS.buttons.deny}: ${title}`} /> : null}
              <Button variant="primary" label={openWord} disabled={off} onPress={review} testID={APPROVAL_TEST_IDS.allow} accessibilityLabel={`${openWord}: ${title}`} />
            </AnswerRow>
          )}
        </View>
        {online || formOnMac ? null : <T style={muted} testID="answer-later">{P.answerLater}</T>}
        <PendingAllowToast />
      </StripeCard>
    );
  }
  return (
    <View style={shot || onSheetClose ? st.shotOnly : null}>
      <StripeCard stripe={sheet ? undefined : stripe} flat={!!sheet} testID="permission">
        {cap ? <ScrollView ref={scroller} onLayout={(e) => { const view = e.nativeEvent.layout.height; setRoom((r) => (r.view === view ? r : { ...r, view })); showField(); }} onContentSizeChange={(_w, content) => setRoom((r) => (r.content === content ? r : { ...r, content }))} style={{ maxHeight: cap, flexGrow: 0 }} keyboardShouldPersistTaps="handled" contentContainerStyle={st.scrollInner} nestedScrollEnabled testID="permission-scroll">{top}</ScrollView> : top}
        {sheetUp ? null : footer}
        {sheetUp || online || formOnMac ? null : <T style={muted} testID="answer-later">{P.answerLater}</T>}
        {sheetUp ? null : <PendingAllowToast />}
        {moreLine}
      </StripeCard>
    </View>
  );
}

/**
 * IDX-1592 (as the web phone app): an answer pair keeps its whole labels. Side by side while both words fit on one line at this text size;
 * otherwise one under the other, each as wide as the card. Decided from the row's measured width and the person's text scale
 * (phone-core `stackAnswers`), so a long word or a large text size never wraps a label or cuts it.
 */
export function AnswerRow({ labels, children, onLayout }: { labels: readonly string[]; children: ReactNode; onLayout?: (e: LayoutChangeEvent) => void }) {
  const [width, setWidth] = useState(0);
  const { fontScale } = useWindowDimensions();
  // Side by side each takes half, so both halves must hold the longer word.
  const longest = labels.reduce((a, b) => (b.length > a.length ? b : a), '');
  const stacked = stackAnswers({ width, labels: labels.map(() => longest), fontScale, gap: SPACE.sm, pad: SPACE.md });
  return (
    <View style={[st.actions, stacked ? st.stacked : null]} testID="answer-row" accessibilityHint={stacked ? 'stacked' : undefined} onLayout={(e) => { setWidth(e.nativeEvent.layout.width); onLayout?.(e); }}>
      {Children.map(children, (child) => (isValidElement(child) ? cloneElement(child as ReactElement<{ style?: unknown }>, { style: stacked ? st.answerFull : st.answer }) : child))}
    </View>
  );
}

/** The risk stripe on the card's left edge (DESIGN-V3: 3 px). */
const STRIPE = HAIRLINE * 3;
const st = StyleSheet.create({
  shrink: { flexShrink: 1 },
  /** The folded request, one under the other. */
  foldLine: { gap: SPACE.xs },
  foldCommand: { borderRadius: RADIUS.well, paddingHorizontal: SPACE.sm, paddingVertical: SPACE.xs },
  who: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs },
  card: { padding: SPACE.lg, gap: SPACE.md, borderRadius: RADIUS.card, borderWidth: HAIRLINE, overflow: 'hidden' },
  /** Straight, inside the rounded edge (a coloured left border would curve with the corners). */
  stripe: { position: 'absolute', left: 0, top: 0, bottom: 0, width: STRIPE },
  flat: { borderWidth: 0, padding: 0 },
  /** Pictures only: the sheet is the subject, the card behind it takes no room. */
  shotOnly: { position: 'absolute', left: 0, right: 0, opacity: 0 },
  /** The risk words at the top: shape, then word, one line. */
  kicker: { flexDirection: 'row', alignItems: 'center', gap: SPACE.xs + SPACE.xs / 2, alignSelf: 'flex-start' },
  dot: { width: SPACE.sm, height: SPACE.sm, borderRadius: SPACE.xs },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm, marginTop: SPACE.xs },
  /** Side by side until the words no longer fit, then each takes the row. The label wraps; it is never cut. */
  answer: { flexGrow: 1, flexShrink: 1, flexBasis: '48%', minWidth: '48%' },
  /** Stacked: each answer takes the whole row. */
  stacked: { flexDirection: 'column', flexWrap: 'nowrap' },
  answerFull: { alignSelf: 'stretch' },
  scrollInner: { gap: SPACE.md },
  always: { marginTop: SPACE.sm },
  hint: { textAlign: 'center' },
  plan: { maxHeight: TYPE.subhead.lineHeight! * 8, padding: SPACE.md, borderRadius: RADIUS.control, flexGrow: 0 },
  well: { borderRadius: RADIUS.control, borderWidth: HAIRLINE, paddingHorizontal: SPACE.md, paddingBottom: SPACE.sm, gap: SPACE.xs },
  wellHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: HIT - SPACE.sm, gap: SPACE.sm },
  fade: { position: 'absolute', left: 0, right: 0, bottom: 0, height: SPACE.xl },
  fadeBand: { flex: 1 },
  warn: { padding: SPACE.md, borderRadius: RADIUS.control },
  /** Phone v2: an answer is a 52 pt row with a radio (or a box for many), selected = accent ring and tint. */
  option: { minHeight: BIG + SPACE.xs / 2, flexDirection: 'row', alignItems: 'center', gap: SPACE.md, paddingHorizontal: SPACE.md, paddingVertical: SPACE.sm, borderRadius: RADIUS.control, borderWidth: HAIRLINE * 1.5 },
  radio: { width: SPACE.lg + SPACE.xs + SPACE.xs / 2, height: SPACE.lg + SPACE.xs + SPACE.xs / 2, borderRadius: RADIUS.pill, borderWidth: HAIRLINE * 1.5, alignItems: 'center', justifyContent: 'center' },
  radioDot: { width: SPACE.sm + SPACE.xs / 2, height: SPACE.sm + SPACE.xs / 2, borderRadius: RADIUS.pill },
  box: { width: SPACE.lg + SPACE.xs + SPACE.xs / 2, height: SPACE.lg + SPACE.xs + SPACE.xs / 2, borderRadius: SPACE.xs + SPACE.xs / 2, borderWidth: HAIRLINE * 1.5 },
  field: { minHeight: BIG, borderWidth: HAIRLINE, borderRadius: RADIUS.control, paddingHorizontal: SPACE.md },
});
