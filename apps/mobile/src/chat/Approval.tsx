import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { allowPath, questionsOf, requestDetail, riskOf, type Connection, type Risk } from '@idx/phone-core';
import { PERMISSION_ANSWER, PHONE_CHAT_V2, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import type { Permission, PermissionDecision } from '@idx/protocol/schemas';
import { tapHaptic } from '../haptic';
import { UndoToast, useArmedAction } from '../safeAllow';
import { CodeBlock } from '../screens/ChatParts';
import { HAIRLINE, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme } from '../theme';
import { Btn, T, s } from '../ui';
import { Sheet } from './Sheet';

const A = PHONE_REMOTE.app;
const C = PHONE_CHAT_V2.copy;

/** The small risk label on an approval: words, never colour alone. */
export function RiskPill({ risk, question }: { risk: Risk; question?: boolean }) {
  const { c } = useTheme();
  const text = question ? C.labelQuestion : risk === 'high' ? C.labelHigh : risk === 'medium' ? C.labelMedium : C.labelLow;
  const amber = risk === 'high' ? { bg: c['attn-needs'], fg: c['attn-needs-foreground'] } : { bg: c['warning-surface'], fg: c['warning-foreground'] };
  const look = question ? { bg: c.muted, fg: c['muted-foreground'] } : risk === 'low' ? { bg: c['info-surface'], fg: c['info-foreground'] } : amber;
  return (
    <View style={[st.pill, { backgroundColor: look.bg }]} testID="risk-pill" accessibilityLabel={text}>
      <T style={[TYPE.footnote, SEMIBOLD, { color: look.fg }]}>{text}</T>
    </View>
  );
}

/**
 * One request waiting on you, pinned above the message box. Allow then Deny, same words as the inbox.
 * Low risk: Allow waits on an Undo toast. Medium and high: a confirm sheet shows the exact command, then Allow sends.
 * Questions and plans answer as before; a form is answered on the Mac. There is no "always allow" here. Nothing answers by itself.
 */
export function Approval({ p, sessionId, conn, more, sheet }: { p: Permission; sessionId: string; conn: Connection; more?: number; sheet?: boolean }) {
  const { c } = useTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const armed = useArmedAction(PHONE_CHAT_V2.undoMs);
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
  const title = p.title ?? p.displayName ?? p.tool;
  const qs = p.isQuestion ? questionsOf(p.input) : [];
  const single = qs.length === 1 && !qs[0]!.multiSelect ? qs[0]! : null;
  const isPlan = p.tool === 'ExitPlanMode';
  const formOnMac = !!p.elicitation || (qs.length > 0 && !single);
  const box = [st.card, { backgroundColor: c.card, borderColor: risk === 'high' ? c['attn-needs'] : c['warning-border'] }, sheet ? st.flat : null];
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
    const command = detail ?? title;
    const sendAllow = () => { tapHaptic(); setConfirm(false); void answer('allow'); };
    body = (
      <>
        {detail ? <CodeBlock text={detail} /> : null}
        {p.risk ? <T style={[TYPE.subhead, risk === 'high' ? SEMIBOLD : null, { color: risk === 'high' ? c.foreground : c['muted-foreground'] }]} testID="risk-reason">{p.risk.reason}</T> : null}
        {err}
        <View style={st.actions}>
          <Btn big kind="primary" label={C.allow} disabled={busy} onPress={() => { if (allowPath(p) === 'undo') armed.arm(PHONE_V2.copy.undoAllow, () => void answer('allow')); else setConfirm(true); }} testID="allow" style={s.grow} />
          <Btn big label={C.deny} disabled={busy} onPress={() => { armed.cancel(); void answer('deny'); }} testID="deny" style={s.grow} />
        </View>
        <UndoToast note={armed.note} onUndo={armed.cancel} testID="allow-undo" />
        {risk === 'high' ? <T style={[TYPE.footnote, st.center, { color: c['muted-foreground'] }]}>{C.highNote}</T> : null}
        <Sheet visible={confirm} onClose={() => setConfirm(false)} testID="allow-confirm">
          <T style={[TYPE.headline, { color: c['foreground-strong'] }]}>{C.confirmTitle}</T>
          <T style={[TYPE.subhead, { color: c.foreground }]} selectable testID="allow-confirm-command">{command}</T>
          <Btn big kind="primary" label={C.allow} disabled={busy} onPress={sendAllow} testID="allow-confirm-send" />
          <Btn big label={C.confirmCancel} onPress={() => setConfirm(false)} testID="allow-confirm-cancel" />
        </Sheet>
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

const st = StyleSheet.create({
  card: { padding: SPACE.lg, gap: SPACE.md, borderRadius: RADIUS.card, borderWidth: HAIRLINE * 3 },
  flat: { borderWidth: 0, padding: 0 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, justifyContent: 'space-between' },
  pill: { paddingHorizontal: SPACE.sm + SPACE.xs / 2, paddingVertical: SPACE.xs / 2, borderRadius: RADIUS.pill },
  actions: { flexDirection: 'row', gap: SPACE.md },
  center: { textAlign: 'center' },
  plan: { maxHeight: TYPE.subhead.lineHeight! * 8, padding: SPACE.md, borderRadius: RADIUS.control, flexGrow: 0 },
});
