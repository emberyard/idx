import { useEffect, useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import type { Connection } from '@idx/phone-core';
import type { StepUpDecision } from '@idx/link';
import { PHONE_COMPAT, featureSince } from '@idx/protocol/config-compat';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { CommandWell } from '../chat/Approval';
import { Button, CliMark, Input, Press, RiskChip, T } from '../kit';
import { Chevron } from '../kit/base';
import { back, useApp } from '../store';
import { HAIRLINE, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { s } from '../ui';
import { fetchStepUp, macKnowsLink, sendGuestApproval, UPDATE_MAC, type StepUpIssued } from './ask';
import { approvalEnclave } from './enclave';
import { approveGuest } from './guest';
import { confirmStepUp, type ShownChallenge } from './stepup';

const DECISION_WORD: Record<StepUpDecision, string> = {
  allow: 'Allow once',
  always: 'Always allow',
  bypass: 'Turn on Bypass',
};

function clockLeft(seconds: number): string {
  const s = Math.max(0, seconds);
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

/** Title, one muted sentence, the content, then one primary and one quiet secondary. */
function LinkBody({ testID, title, why, children, primary, secondary }: {
  testID: string;
  title: string;
  why: string;
  children?: ReactNode;
  primary?: ReactNode;
  secondary?: ReactNode;
}) {
  const { c } = useTheme();
  return (
    <View testID={testID} style={st.page}>
      <View style={st.copy}>
        <T style={[TYPE.title, { color: c['foreground-strong'] }]} accessibilityRole="header">{title}</T>
        <T style={[TYPE.body, { color: c['muted-foreground'] }]}>{why}</T>
      </View>
      {children}
      {primary || secondary ? (
        <View style={st.actions}>
          {secondary}
          {primary}
        </View>
      ) : null}
    </View>
  );
}

/** Four words from the handshake hash. The Mac shows the same four. */
export function WordsScreen({ words, waiting, onCancel }: { words: readonly [string, string, string, string]; waiting: boolean; onCancel?: () => void }) {
  const { c } = useTheme();
  return (
    <LinkBody
      testID="link-words"
      title="Pair this iPhone"
      why={waiting ? 'Check these match the words on your Mac' : 'These words match the sheet on your Mac.'}
      secondary={onCancel ? <Button variant="quiet" label="Cancel" onPress={onCancel} testID="link-words-cancel" /> : undefined}
    >
      <View style={st.words} testID="link-word-list">
        {words.map((word, i) => (
          <T key={`${i}-${word}`} style={[TYPE.title, st.word, { color: c['foreground-strong'] }]}>{word}</T>
        ))}
      </View>
    </LinkBody>
  );
}

/** Face ID gate after the app has been in the background. Unlock signs locally and sends nothing. */
export function AppLockScreen({ onUnlock }: { onUnlock: () => void }) {
  const { c } = useTheme();
  const [note, setNote] = useState('');
  const unlock = async () => {
    const sig = await approvalEnclave().sign(new TextEncoder().encode('idx-unlock-v1'));
    if (sig === 'cancelled') {
      setNote('Face ID was cancelled. Nothing was sent.');
      return;
    }
    sig.fill(0);
    onUnlock();
  };
  return (
    <View style={st.fill}>
      <LinkBody testID="app-lock" title="IDX is locked" why="Use Face ID to open it. Unlocking stays on this iPhone."
        primary={<Button label="Unlock" variant="primary" onPress={() => void unlock()} testID="app-lock-unlock" style={st.grow} />}>
        {note ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} testID="app-lock-note">{note}</T> : null}
      </LinkBody>
    </View>
  );
}

/** Approve a borrowed browser. Face ID first. A cancel sends nothing. */
export function GuestApprove({ url, send, onDone }: {
  url: string;
  send: (body: { guestPub: string; name: string; signature: string }) => void;
  onDone: (result: 'sent' | 'cancelled' | 'refused') => void;
}) {
  const { c } = useTheme();
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    const result = await approveGuest({ url, enclave: approvalEnclave(), send });
    setBusy(false);
    onDone(result);
  };
  return (
    <LinkBody
      testID="guest-approve"
      title="Approve a guest"
      why="This browser can look for 12 hours. It cannot allow anything."
      secondary={<Button variant="quiet" label="Cancel" onPress={() => onDone('cancelled')} testID="guest-cancel" />}
      primary={<Button label={busy ? 'Waiting' : 'Confirm with Face ID'} variant="primary" disabled={busy} onPress={() => void go()} testID="guest-confirm" style={st.grow} />}
    >
      <View style={[st.well, { backgroundColor: c.well, borderColor: c['well-border'] }]}>
        <T style={[TYPE.code, { color: c['well-foreground'] }]} selectable testID="guest-url">{url}</T>
      </View>
    </LinkBody>
  );
}

/** The Mac does not know Use anywhere. Words only: no spinner. */
export function UpdateMacLine() {
  const { c } = useTheme();
  const since = featureSince('link.relay');
  return (
    <LinkBody
      testID="link-update"
      title={UPDATE_MAC}
      why="This iPhone is asking for something this Mac does not know yet."
      secondary={<Button variant="quiet" label="Back" onPress={() => back()} testID="link-update-back" />}
    >
      <T style={[TYPE.body, { color: c.foreground }]} testID="link-update-body">{PHONE_COMPAT.copy.macPairing.body(since)}</T>
    </LinkBody>
  );
}

/**
 * Real route. Asks the Mac for `link.stepUp`, then Face ID. An older Mac gets the update line and nothing is sent.
 */
export function StepUpRoute({ conn, sessionId, permissionId, decision }: {
  conn: Connection;
  sessionId: string;
  permissionId: string;
  decision: StepUpDecision;
}) {
  const compat = useApp((s) => s.compat);
  const host = useApp((s) => s.hosts?.[0] ?? null);
  const [issued, setIssued] = useState<StepUpIssued | 'update' | null>(null);
  useEffect(() => {
    if (!macKnowsLink(compat)) {
      if (compat) setIssued('update');
      return;
    }
    let live = true;
    void fetchStepUp(conn, { sessionId, permissionId, decision }).then(
      (row) => { if (live) setIssued(row); },
      () => { if (live) setIssued('update'); },
    );
    return () => { live = false; };
  }, [compat, conn, sessionId, permissionId, decision]);
  if (!macKnowsLink(compat) && compat) return <UpdateMacLine />;
  if (issued === 'update') return <UpdateMacLine />;
  if (!issued || !host?.relay) return <View testID="step-up-wait" />;
  const session = useApp.getState().sessions[sessionId];
  const project = useApp.getState().projects.find((p) => p.id === session?.projectId)?.name;
  const shown: ShownChallenge = {
    messageB64: issued.message,
    actionText: issued.actionText,
    decision: issued.decision,
    macId: host.relay.macId,
    deviceId: host.deviceId,
    permissionId,
    expiresAt: issued.expiresAt,
    title: issued.actionText.split('\n')[0] || PHONE_WORDS.risk.serious,
    ...(project ? { project } : {}),
    ...(session?.kind ? { cli: session.kind } : {}),
  };
  return (
    <StepUpConfirm
      shown={shown}
      nowSec={Math.floor(Date.now() / 1000)}
      send={(body) => {
        if (body.decision === 'bypass') {
          void conn.call('session.setMode', { id: sessionId, mode: 'bypass', bypassStepUp: body.stepUp });
          return;
        }
        void conn.call('session.answerPermission', { id: sessionId, permissionId: body.permissionId, decision: body.decision, stepUp: body.stepUp });
      }}
      onDone={() => back()}
    />
  );
}

/**
 * Real route. Scanned guest URL, then Face ID, then `link.approveGuest`. An older Mac gets the update line.
 */
export function GuestRoute({ conn, url }: { conn: Connection; url: string }) {
  const compat = useApp((s) => s.compat);
  const [note, setNote] = useState('');
  const [scanned, setScanned] = useState(url);
  const [draft, setDraft] = useState('');
  if (compat && !macKnowsLink(compat)) return <UpdateMacLine />;
  if (!scanned) {
    return (
      <View testID="guest-scan" style={{ gap: SPACE.md, padding: SPACE.lg }}>
        <T style={[TYPE.title]} accessibilityRole="header">Approve a guest</T>
        <Input value={draft} onChangeText={(text) => { setDraft(text); if (text.startsWith('idx://guest?')) setScanned(text.trim()); }} placeholder="idx://guest?…" accessibilityLabel="Guest code" testID="guest-url" />
      </View>
    );
  }
  return (
    <View>
      <GuestApprove
        url={scanned}
        send={(body) => {
          void sendGuestApproval(conn, body).then((result) => {
            if (result === 'update') setNote(UPDATE_MAC);
            else back();
          }, () => setNote(UPDATE_MAC));
        }}
        onDone={(result) => { if (result === 'cancelled' || result === 'refused') setNote(result === 'cancelled' ? 'Face ID was cancelled. Nothing was sent.' : ''); }}
      />
      {note === UPDATE_MAC ? <UpdateMacLine /> : note ? <T testID="guest-note">{note}</T> : null}
    </View>
  );
}

/** High-risk, Always allow, or Bypass. Cancelled Face ID sends nothing. */
export function StepUpConfirm({ shown, nowSec, send, onDone, live = true }: {
  shown: ShownChallenge;
  nowSec: number;
  send: (body: { decision: ShownChallenge['decision']; stepUp: string; permissionId: string }) => void;
  onDone: (result: 'sent' | 'cancelled' | 'refused') => void;
  /** Pictures pass false so the countdown stays on the second they set. */
  live?: boolean;
}) {
  const { c } = useTheme();
  const [now, setNow] = useState(nowSec);
  const [note, setNote] = useState('');
  useEffect(() => { setNow(nowSec); }, [nowSec]);
  useEffect(() => {
    if (!live) return undefined;
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, [live]);
  const left = shown.expiresAt - now;
  const expired = left <= 0;
  const go = async () => {
    if (expired) return;
    const result = await confirmStepUp({ shown, enclave: approvalEnclave(), send, nowSec: now });
    if (result === 'cancelled') setNote('Face ID was cancelled. Nothing was sent.');
    else onDone(result);
  };
  return (
    <View testID="step-up" style={st.fill}>
      <View style={[st.bar, { borderBottomColor: c.separator }]}>
        <Press onPress={() => onDone('cancelled')} testID="step-up-back" label="Cancel" style={s.back}>
          <Chevron color={c.foreground} dir="left" size={SPACE.lg + SPACE.xs} />
        </Press>
        <View style={st.barTitle}>
          {shown.project ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} numberOfLines={1}>{shown.project}</T> : null}
          {shown.cli ? <CliMark kind={shown.cli} /> : null}
        </View>
      </View>
      <ScrollView contentContainerStyle={st.step} testID="step-up-scroll">
        <RiskChip level="serious" text={PHONE_WORDS.risk.serious} />
        <T style={[TYPE.headline, { color: c['foreground-strong'] }]} accessibilityRole="header">{shown.title || PHONE_WORDS.risk.serious}</T>
        <T style={[TYPE.body, { color: c['muted-foreground'] }]}>You are confirming {DECISION_WORD[shown.decision]}.</T>
        <CommandWell text={shown.actionText} full testID="step-up-command" />
        {expired
          ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} testID="step-up-expired">This request expired on the Mac.</T>
          : <T style={[TYPE.footnote, TYPE.num, { color: c['muted-foreground'] }]} testID="step-up-expiry">Expires in {clockLeft(left)}</T>}
      </ScrollView>
      <View style={st.dock}>
        <Button variant="quiet" label={PHONE_WORDS.buttons.deny} onPress={() => onDone('cancelled')} testID="step-up-deny" />
        <Button label="Confirm with Face ID" variant="primary" disabled={expired} onPress={() => void go()} testID="step-up-confirm" style={st.grow} />
      </View>
      {note ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} testID="step-up-note">{note}</T> : null}
    </View>
  );
}

const st = StyleSheet.create({
  fill: { flex: 1 },
  grow: { flexGrow: 1 },
  page: { flex: 1, padding: SPACE.lg, gap: SPACE.lg, justifyContent: 'flex-start' },
  copy: { gap: SPACE.sm },
  actions: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md, marginTop: 'auto' },
  dock: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md, padding: SPACE.lg },
  words: { flexDirection: 'row', justifyContent: 'space-between', gap: SPACE.sm },
  word: { flex: 1, textAlign: 'center' },
  well: { borderRadius: RADIUS.code, borderWidth: HAIRLINE, padding: SPACE.md },
  bar: { flexDirection: 'row', alignItems: 'center', minHeight: SPACE.xxl, borderBottomWidth: HAIRLINE, gap: SPACE.sm },
  barTitle: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  step: { padding: SPACE.lg, gap: SPACE.md },
});
