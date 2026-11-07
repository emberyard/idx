import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { allowPath, questionsOf, requestDetail, riskOf, type Connection, type Risk } from '@idx/phone-core';
import { PERMISSION_ANSWER, PHONE_CHAT_V2, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import type { Permission, PermissionDecision } from '@idx/protocol/schemas';
import { tapHaptic } from '../haptic';
import { UndoToast, useArmedAction } from '../safeAllow';
import { copyText } from '../screens/ChatParts';
import { useApp } from '../store';
import { BIG, HAIRLINE, HIT, MOTION, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme } from '../theme';
import { Btn, T, Tag, s } from '../ui';
import { Sheet } from './Sheet';

const A = PHONE_REMOTE.app;
const C = PHONE_CHAT_V2.copy;
const P = PHONE_NATIVE.approval;
/** A command longer than this many lines folds behind "Show the whole command" on the card (the sheets always show all of it). */
export const COMMAND_FOLD_LINES = 6;
/** About this many characters fit one line of the code well on the smallest iPhone. */
const LINE_CHARS = 38;

/** How many lines a command takes on a small iPhone, wrapped. */
export function commandLines(text: string): number {
  return text.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / LINE_CHARS)), 0);
}

/** The small risk label: words, never colour alone. Serious is red (danger); medium is amber; low is neutral. */
export function RiskPill({ risk, question, plan }: { risk: Risk; question?: boolean; plan?: boolean }) {
  const text = question ? C.labelQuestion : plan ? PHONE_V2.copy.risk.plan : risk === 'high' ? C.labelHigh : risk === 'medium' ? C.labelMedium : C.labelLow;
  const quiet = question || plan;
  return <View accessibilityLabel={text}><Tag text={text} tone={quiet ? 'quiet' : risk === 'high' ? 'danger' : risk === 'medium' ? 'needs' : 'quiet'} testID="risk-pill" /></View>;
}

/**
 * The exact command, wrapped (never "scroll sideways"): every character is readable without a gesture. On a card a long one folds
 * after `COMMAND_FOLD_LINES` with the count of what is hidden; in a sheet it is always whole. Copy sits in the header.
 */
export function CommandWell({ text, full, testID = 'command' }: { text: string; full?: boolean; testID?: string }) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const lines = commandLines(text);
  if (!text.includes('\n') && text.length <= 120) {
    return (
      <View style={st.line} testID={testID}>
        <T style={[TYPE.code, { color: c.foreground, flex: 1 }]} selectable testID={`${testID}-text`}>{text}</T>
        <Pressable accessibilityRole="button" accessibilityLabel={C.copyCode} onPress={() => void copyText(text)} testID={`${testID}-copy`} style={st.wellAction}>
          <T style={[TYPE.footnote, SEMIBOLD, { color: c.link }]}>{C.copyCode}</T>
        </Pressable>
      </View>
    );
  }
  const folds = !full && lines > COMMAND_FOLD_LINES;
  const shown = !folds || open;
  return (
    <View style={[st.well, { backgroundColor: c.well, borderColor: c['well-border'] }]} testID={testID}>
      <View style={st.wellHead}>
        <T style={[TYPE.footnote, SEMIBOLD, { color: c['well-muted'] }]}>{P.command}</T>
        <Pressable accessibilityRole="button" accessibilityLabel={C.copyCode} onPress={() => void copyText(text)} testID={`${testID}-copy`} style={st.wellAction}>
          <T style={[TYPE.footnote, SEMIBOLD, { color: c.link }]}>{C.copyCode}</T>
        </Pressable>
      </View>
      <T style={[TYPE.code, { color: c['well-foreground'] }]} selectable numberOfLines={shown ? undefined : COMMAND_FOLD_LINES} testID={`${testID}-text`}>{text}</T>
      {folds ? (
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen((o) => !o)} testID={`${testID}-more`} style={st.wellAction}>
          <T style={[TYPE.footnote, SEMIBOLD, { color: c.link }]}>{open ? P.showLess : `${P.showAll} · ${PHONE_NATIVE.needs.moreLines(lines - COMMAND_FOLD_LINES)}`}</T>
        </Pressable>
      ) : null}
    </View>
  );
}

/**
 * Press and hold to allow a serious request: a red fill runs across the button for `MOTION.hold`; letting go early sends nothing.
 * VoiceOver users get the same action as a plain double-tap with the warning read out (holding is not possible there).
 */
export function HoldButton({ label, onDone, disabled, testID }: { label: string; onDone: () => void; disabled?: boolean; testID: string }) {
  const { c } = useTheme();
  const fill = useRef(new Animated.Value(0)).current;
  const [holding, setHolding] = useState(false);
  const run = useRef<Animated.CompositeAnimation | null>(null);
  useEffect(() => () => { run.current?.stop(); }, []);
  const start = () => {
    if (disabled) return;
    setHolding(true);
    fill.setValue(0);
    run.current = Animated.timing(fill, { toValue: 1, duration: MOTION.hold, easing: Easing.linear, useNativeDriver: false });
    run.current.start(({ finished }) => {
      setHolding(false);
      if (finished) { tapHaptic(); onDone(); }
    });
  };
  const cancel = () => {
    run.current?.stop();
    setHolding(false);
    Animated.timing(fill, { toValue: 0, duration: MOTION.fast, useNativeDriver: false }).start();
  };
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityHint={P.holdHint} accessibilityState={{ disabled: !!disabled }} disabled={disabled}
      onPressIn={start} onPressOut={cancel} onAccessibilityTap={onDone} testID={testID}
      style={[st.hold, { backgroundColor: c.error, opacity: disabled ? 0.38 : 1 }]}>
      <Animated.View style={[st.holdFill, { backgroundColor: c.scrim, width: fill.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }) }]} />
      <T style={[TYPE.headline, { color: c['error-contrast'] }]} numberOfLines={1}>{holding ? P.holding : label}</T>
    </Pressable>
  );
}

/**
 * One request waiting on you, pinned above the message box. The whole command, wrapped; the Mac's reason; then the answer.
 * Low risk: Allow waits on an Undo line. Medium: a confirm sheet repeats the whole command, then Allow sends. Serious (and
 * held, and unrated-but-dangerous): "Review" opens a tall sheet with the reason in red and a press-and-hold Allow, so the
 * serious Allow never looks or works like the everyday one. Questions and plans answer as before; a form is answered on the Mac.
 * With the Mac unreachable every answer is off and says why. There is no "always allow" here. Nothing answers by itself.
 */
export function Approval({ p, sessionId, conn, more, sheet, openSheet, cap }: { p: Permission; sessionId: string; conn: Connection; more?: number; sheet?: boolean; /** Starts with a sheet open (the layout inventory). */ openSheet?: 'medium' | 'serious'; /** Pinned: the most the request part may take before it scrolls; the answers stay below it. */ cap?: number }) {
  const { c } = useTheme();
  const online = useApp((x) => x.conn === 'online');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'medium' | 'serious' | null>(openSheet ?? null);
  const armed = useArmedAction(PHONE_CHAT_V2.undoMs);
  const answer = async (decision: PermissionDecision, extra: { answers?: Record<string, string>; message?: string } = {}) => {
    setBusy(true);
    setError(null);
    try {
      await conn.call('session.answerPermission', { id: sessionId, permissionId: p.id, decision, ...extra });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      // IDX-942: never left disabled. An answered card goes away with its permission event; if that event is lost, the card
      // is usable again instead of grey for ever (and the next request never inherits this one's busy state: see the key below).
      setBusy(false);
    }
  };
  const risk = riskOf(p);
  const serious = risk === 'high' || !!p.held;
  const title = p.title ?? p.displayName ?? p.tool;
  const qs = p.isQuestion ? questionsOf(p.input) : [];
  const single = qs.length === 1 && !qs[0]!.multiSelect ? qs[0]! : null;
  const isPlan = p.tool === 'ExitPlanMode';
  const formOnMac = !!p.elicitation || (qs.length > 0 && !single);
  const off = busy || !online;
  const edge = serious ? c.error : c['warning-border'];
  const box = [st.card, { backgroundColor: c.raised, borderColor: edge }, sheet ? st.flat : null];
  const muted = [TYPE.subhead, { color: c['muted-foreground'] }];
  const head = (
    <View style={st.headRow}>
      <View style={[st.dot, { backgroundColor: serious ? c.error : c['attn-needs'] }]} />
      <T style={[TYPE.footnote, SEMIBOLD, s.grow, { color: serious ? c['error-foreground'] : c['attn-needs-foreground'] }]}>{P.needsYou}</T>
      {serious && !single && !formOnMac && !isPlan ? null : <RiskPill risk={risk} question={!!single || formOnMac} plan={isPlan} />}
    </View>
  );
  // A title is a label, not the content: three lines at most here (the serious sheet shows it whole).
  const heading = <T style={[TYPE.headline, { color: c['foreground-strong'] }]} accessibilityRole="header" numberOfLines={single ? undefined : 3}>{single ? single.question : title}</T>;
  const err = error ? <T style={[TYPE.footnote, { color: c['error-foreground'] }]} accessibilityRole="alert">{error}</T> : null;
  const offline = online ? null : <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} testID="approval-offline">{P.offline}</T>;
  const moreLine = more ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} testID="approval-more">{C.more(more)}</T> : null;

  let body;
  /** Pinned in a chat: the answer row stays outside the scrolling part, so it is on screen at any text size. */
  let footer: React.ReactNode = null;
  if (formOnMac) {
    body = <T style={muted}>{A.formOnMac}</T>;
  } else if (single) {
    body = (
      <>
        {single.options.map((o, i) => (
          <Pressable key={o.label} accessibilityRole="button" disabled={off} onPress={() => void answer('allow', { answers: { [single.question]: o.label } })} testID={`answer-${i}`}
            style={({ pressed }) => [st.option, { backgroundColor: c.card, borderColor: c.separator, opacity: off ? 0.38 : pressed ? 0.7 : 1 }]}>
            <T style={[TYPE.body, SEMIBOLD, { color: c['foreground-strong'] }]}>{o.label}</T>
            {o.description ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{o.description}</T> : null}
          </Pressable>
        ))}
        {err}
        <Btn kind="quiet" label={A.deny} disabled={off} onPress={() => void answer('deny')} testID="deny" />
      </>
    );
  } else if (isPlan) {
    const plan = typeof (p.input as { plan?: unknown } | null)?.plan === 'string' ? (p.input as { plan: string }).plan : '';
    body = (
      <>
        {plan ? <ScrollView style={[st.plan, { backgroundColor: c.background }]} nestedScrollEnabled><T style={[TYPE.subhead, { color: c.foreground }]} selectable>{plan}</T></ScrollView> : null}
        {err}
        <View style={st.actions}>
          <Btn big kind="primary" label={A.approvePlan} disabled={off} onPress={() => void answer('allow')} testID="approve-plan" style={s.grow} />
          <Btn big label={A.keepPlanning} disabled={off} onPress={() => void answer('deny', { message: PERMISSION_ANSWER.keepPlanning })} testID="keep-planning" style={s.grow} />
        </View>
      </>
    );
  } else {
    const detail = p.description ?? requestDetail(p.input);
    const command = detail ?? title;
    const sendAllow = () => { tapHaptic(); setConfirm(null); void answer('allow'); };
    const reason = p.risk?.reason;
    const press = () => {
      if (serious) { setConfirm('serious'); return; }
      if (allowPath(p) === 'undo') armed.arm(PHONE_V2.copy.undoAllow, () => void answer('allow'));
      else setConfirm('medium');
    };
    body = (
      <>
        {serious && reason ? (
          <View style={[st.warn, { backgroundColor: c['error-surface'] }]} testID="risk-reason">
            <T style={[TYPE.subhead, SEMIBOLD, { color: c['error-foreground'] }]}>{reason}</T>
          </View>
        ) : null}
        {detail ? <CommandWell text={detail} /> : null}
        {!serious && reason ? <T style={muted} testID="risk-reason">{reason}</T> : null}
        {err}
        <Sheet visible={confirm === 'medium'} onClose={() => setConfirm(null)} testID="allow-confirm">
          <T style={[TYPE.title3, { color: c['foreground-strong'] }]}>{C.confirmTitle}</T>
          <T style={[TYPE.subhead, { color: c['muted-foreground'] }]}>{title}</T>
          <CommandWell text={command} full testID="allow-confirm-command" />
          {reason ? <T style={muted}>{reason}</T> : null}
          <Btn big kind="primary" label={C.allow} disabled={off} onPress={sendAllow} testID="allow-confirm-send" />
          <Btn big label={C.confirmCancel} onPress={() => setConfirm(null)} testID="allow-confirm-cancel" />
        </Sheet>
        <Sheet visible={confirm === 'serious'} tall onClose={() => setConfirm(null)} testID="allow-serious">
          <View style={st.headRow}>
            <View style={[st.dot, { backgroundColor: c.error }]} />
            <T style={[TYPE.footnote, SEMIBOLD, s.grow, { color: c['error-foreground'] }]}>{C.labelHigh}</T>
          </View>
          <T style={[TYPE.title3, { color: c['foreground-strong'] }]} accessibilityRole="header">{P.seriousTitle}</T>
          <T style={[TYPE.subhead, { color: c.foreground }]}>{title}</T>
          {reason ? <View style={[st.warn, { backgroundColor: c['error-surface'] }]}><T style={[TYPE.body, SEMIBOLD, { color: c['error-foreground'] }]}>{reason}</T></View> : null}
          <CommandWell text={command} full testID="allow-serious-command" />
          <HoldButton label={P.hold} disabled={off} onDone={sendAllow} testID="allow-serious-hold" />
          <T style={[TYPE.footnote, s.center, { color: c['muted-foreground'] }]}>{P.holdHint}</T>
          <Btn big label={C.deny} disabled={off} onPress={() => { setConfirm(null); void answer('deny'); }} testID="allow-serious-deny" />
          {/* Not now only closes this sheet; the request keeps waiting (Deny is the answer that says no). */}
          <Btn kind="quiet" label={C.confirmCancel} onPress={() => setConfirm(null)} testID="allow-serious-cancel" />
        </Sheet>
      </>
    );
    footer = (
      <>
        <View style={st.actions}>
          {serious
            ? <Btn big kind="primary" label={PHONE_NATIVE.needs.review} disabled={off} onPress={press} testID="allow" style={st.answer} accessibilityLabel={`${PHONE_NATIVE.needs.review}: ${title}`} />
            : <Btn big kind="primary" label={C.allow} disabled={off} onPress={press} testID="allow" style={st.answer} />}
          <Btn big label={C.deny} disabled={off} onPress={() => { armed.cancel(); void answer('deny'); }} testID="deny" style={st.answer} />
        </View>
        <UndoToast note={armed.note} onUndo={armed.cancel} testID="allow-undo" />
      </>
    );
  }
  const top = <>{head}{heading}{body}</>;
  return (
    <View style={box} testID="permission">
      {cap ? <ScrollView style={{ maxHeight: cap, flexGrow: 0 }} contentContainerStyle={st.scrollInner} nestedScrollEnabled testID="permission-scroll">{top}</ScrollView> : top}
      {footer}
      {offline}
      {moreLine}
    </View>
  );
}

const st = StyleSheet.create({
  card: { padding: SPACE.lg, gap: SPACE.md, borderRadius: RADIUS.card, borderWidth: HAIRLINE * 2 },
  flat: { borderWidth: 0, padding: 0 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  dot: { width: SPACE.sm, height: SPACE.sm, borderRadius: SPACE.xs },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.md },
  /** Side by side; each wraps to its own line once large text makes them too wide. */
  answer: { flexGrow: 1, flexBasis: SPACE.xxl * 3 },
  scrollInner: { gap: SPACE.md },
  plan: { maxHeight: TYPE.subhead.lineHeight! * 8, padding: SPACE.md, borderRadius: RADIUS.control, flexGrow: 0 },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: SPACE.sm },
  well: { borderRadius: RADIUS.control, borderWidth: HAIRLINE, paddingHorizontal: SPACE.md, paddingBottom: SPACE.sm, gap: SPACE.xs },
  wellHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: HIT - SPACE.sm },
  wellAction: { minHeight: HIT - SPACE.sm, justifyContent: 'center' },
  warn: { padding: SPACE.md, borderRadius: RADIUS.control },
  option: { minHeight: BIG, justifyContent: 'center', paddingHorizontal: SPACE.lg, paddingVertical: SPACE.sm, borderRadius: RADIUS.control, borderWidth: HAIRLINE, gap: SPACE.xs / 2 },
  hold: { minHeight: BIG, borderRadius: RADIUS.button, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  holdFill: { position: 'absolute', left: 0, top: 0, bottom: 0 },
});
