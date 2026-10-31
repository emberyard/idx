import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { needsHold, questionsOf, requestDetail, riskOf, type Connection, type Risk } from '@idx/phone-core';
import { PERMISSION_ANSWER, PHONE_CHAT_V2, PHONE_REMOTE } from '@idx/protocol/config';
import type { Permission, PermissionDecision } from '@idx/protocol/schemas';
import { CodeBlock } from '../screens/ChatParts';
import { BIG, HAIRLINE, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme } from '../theme';
import { Btn, T, s } from '../ui';

const A = PHONE_REMOTE.app;
const C = PHONE_CHAT_V2.copy;

/** The small risk label on an approval: words, never colour alone. */
export function RiskPill({ risk, question }: { risk: Risk; question?: boolean }) {
  const { c } = useTheme();
  const text = question ? C.labelQuestion : risk === 'high' ? C.labelHigh : risk === 'medium' ? C.labelMedium : C.labelLow;
  const look = question ? { bg: c.muted, fg: c['muted-foreground'] } : risk === 'high' ? { bg: c['error-surface'], fg: c['error-foreground'] } : risk === 'medium' ? { bg: c['warning-surface'], fg: c['warning-foreground'] } : { bg: c['info-surface'], fg: c['info-foreground'] };
  return (
    <View style={[st.pill, { backgroundColor: look.bg }]} testID="risk-pill" accessibilityLabel={text}>
      <T style={[TYPE.footnote, SEMIBOLD, { color: look.fg }]}>{text}</T>
    </View>
  );
}

/**
 * Press and hold to allow (high risk). Only a full hold of `PHONE_CHAT_V2.holdMs` confirms; a tap, or letting go early, does
 * nothing and the fill drains back. VoiceOver gets one named action instead of a gesture it cannot hold.
 */
export function HoldButton({ label, onConfirm, disabled, testID }: { label: string; onConfirm: () => void; disabled?: boolean; testID: string }) {
  const { c } = useTheme();
  const fill = useRef(new Animated.Value(0)).current;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [holding, setHolding] = useState(false);
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
    Animated.timing(fill, { toValue: 0, duration: 150, useNativeDriver: false }).start();
  };
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const begin = () => {
    if (disabled || timer.current) return;
    setHolding(true);
    Animated.timing(fill, { toValue: 1, duration: PHONE_CHAT_V2.holdMs, easing: Easing.linear, useNativeDriver: false }).start();
    timer.current = setTimeout(() => { timer.current = null; setHolding(false); fill.setValue(0); onConfirm(); }, PHONE_CHAT_V2.holdMs);
  };
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityHint={C.holdHint} accessibilityState={{ disabled: !!disabled }}
      accessibilityActions={[{ name: 'activate', label }]} onAccessibilityAction={(e) => { if (e.nativeEvent.actionName === 'activate' && !disabled) onConfirm(); }}
      disabled={disabled} onPressIn={begin} onPressOut={stop} testID={testID}
      style={[st.hold, { backgroundColor: c['error-surface'], borderColor: c.error, opacity: disabled ? 0.4 : 1 }]}>
      <Animated.View style={[st.holdFill, { backgroundColor: c.error, width: fill.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }) }]} pointerEvents="none" />
      <T style={[TYPE.headline, { color: c['error-foreground'] }]} numberOfLines={1}>{holding ? C.holding : label}</T>
    </Pressable>
  );
}

/**
 * One request waiting on you, pinned above the message box (low and medium) or in the sheet (high). Low and medium: Allow once /
 * Deny, one tap. High: Deny and Hold to allow. Questions and plans answer as before; a form is answered on the Mac. There is no
 * "always allow" here at any level. Nothing answers by itself.
 */
export function Approval({ p, sessionId, conn, more, sheet }: { p: Permission; sessionId: string; conn: Connection; more?: number; sheet?: boolean }) {
  const { c } = useTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const answer = async (decision: PermissionDecision, extra: { answers?: Record<string, string>; message?: string } = {}) => {
    setBusy(true);
    setError(null);
    try {
      await conn.call('session.answerPermission', { id: sessionId, permissionId: p.id, decision, ...extra });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  const risk = riskOf(p);
  const hold = needsHold(p);
  const title = p.title ?? p.displayName ?? p.tool;
  const qs = p.isQuestion ? questionsOf(p.input) : [];
  const single = qs.length === 1 && !qs[0]!.multiSelect ? qs[0]! : null;
  const isPlan = p.tool === 'ExitPlanMode';
  const formOnMac = !!p.elicitation || (qs.length > 0 && !single);
  const box = [st.card, { backgroundColor: c.card, borderColor: hold ? c.error : c['warning-border'] }, sheet ? st.flat : null];
  const muted = [TYPE.subhead, { color: c['muted-foreground'] }];
  const head = (
    <View style={st.headRow}>
      <T style={[TYPE.headline, s.shrink, { color: c['foreground-strong'] }]} numberOfLines={2}>{single ? single.question : title}</T>
      <RiskPill risk={risk} question={!!single || formOnMac} />
    </View>
  );
  const err = error ? <T style={[TYPE.footnote, { color: c['error-foreground'] }]} accessibilityRole="alert">{error}</T> : null;
  const moreLine = more ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} testID="approval-more">{C.more(more)}</T> : null;

  let body;
  if (formOnMac) {
    body = <T style={muted}>{A.formOnMac}</T>;
  } else if (single) {
    body = (
      <>
        {single.options.map((o, i) => <Btn big key={o.label} label={o.label} disabled={busy} onPress={() => void answer('allow', { answers: { [single.question]: o.label } })} testID={`answer-${i}`} />)}
        {err}
        <Btn kind="plain" label={A.deny} disabled={busy} onPress={() => void answer('deny')} testID="deny" />
      </>
    );
  } else if (isPlan) {
    const plan = typeof (p.input as { plan?: unknown } | null)?.plan === 'string' ? (p.input as { plan: string }).plan : '';
    body = (
      <>
        {plan ? <ScrollView style={[st.plan, { backgroundColor: c.background }]} nestedScrollEnabled><T style={[TYPE.subhead, { color: c.foreground }]} selectable>{plan}</T></ScrollView> : null}
        {err}
        <View style={st.actions}>
          <Btn big kind="primary" label={A.approvePlan} disabled={busy} onPress={() => void answer('allow')} testID="approve-plan" style={s.grow} />
          <Btn big label={A.keepPlanning} disabled={busy} onPress={() => void answer('deny', { message: PERMISSION_ANSWER.keepPlanning })} testID="keep-planning" style={s.grow} />
        </View>
      </>
    );
  } else {
    const detail = p.description ?? requestDetail(p.input);
    body = (
      <>
        {detail ? <CodeBlock text={detail} /> : null}
        {p.risk ? <T style={[TYPE.subhead, hold ? SEMIBOLD : null, { color: hold ? c.foreground : c['muted-foreground'] }]} testID="risk-reason">{p.risk.reason}</T> : null}
        {err}
        <View style={st.actions}>
          <Btn big label={C.deny} disabled={busy} onPress={() => void answer('deny')} testID="deny" style={s.grow} />
          {hold
            ? <HoldButton label={C.holdToAllow} disabled={busy} onConfirm={() => void answer('allow')} testID="allow-hold" />
            : <Btn big kind="primary" label={C.allowOnce} disabled={busy} onPress={() => void answer('allow')} testID="allow" style={s.grow} />}
        </View>
        {hold ? <T style={[TYPE.footnote, st.center, { color: c['muted-foreground'] }]}>{C.highNote}</T> : null}
      </>
    );
  }
  return (
    <View style={box} testID="permission">
      {head}
      {body}
      {moreLine}
    </View>
  );
}

/** The pinned stand-in for a high-risk request: the title and risk, and one button that opens its sheet. */
export function PinnedHigh({ p, onReview, more }: { p: Permission; onReview: () => void; more?: number }) {
  const { c } = useTheme();
  return (
    <View style={[st.card, { backgroundColor: c.card, borderColor: c.error }]} testID="permission-pinned-high">
      <View style={st.headRow}>
        <T style={[TYPE.headline, s.shrink, { color: c['foreground-strong'] }]} numberOfLines={2}>{p.title ?? p.displayName ?? p.tool}</T>
        <RiskPill risk="high" />
      </View>
      <Btn big kind="primary" label={A.answerRequest} onPress={onReview} testID="review-approval" />
      {more ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} testID="approval-more">{C.more(more)}</T> : null}
    </View>
  );
}

const st = StyleSheet.create({
  card: { padding: SPACE.lg, gap: SPACE.md, borderRadius: RADIUS.card, borderWidth: HAIRLINE * 3 },
  flat: { borderWidth: 0, padding: 0 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, justifyContent: 'space-between' },
  pill: { paddingHorizontal: SPACE.sm + SPACE.xs / 2, paddingVertical: SPACE.xs / 2, borderRadius: RADIUS.pill },
  actions: { flexDirection: 'row', gap: SPACE.md },
  center: { textAlign: 'center' },
  plan: { maxHeight: TYPE.subhead.lineHeight! * 8, padding: SPACE.md, borderRadius: RADIUS.control, flexGrow: 0 },
  hold: { flex: 1, minHeight: BIG, borderRadius: RADIUS.button, borderWidth: HAIRLINE * 2, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', paddingHorizontal: SPACE.lg },
  holdFill: { position: 'absolute', left: 0, top: 0, bottom: 0, opacity: 0.3 },
});
