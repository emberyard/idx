import { useEffect, useState } from 'react';
import { View } from 'react-native';
import type { Connection } from '@idx/phone-core';
import type { StepUpDecision } from '@idx/link';
import { Button, Input, T } from '../kit';
import { back, useApp } from '../store';
import { SPACE, TYPE, useTheme } from '../theme';
import { fetchStepUp, macKnowsLink, sendGuestApproval, UPDATE_MAC, type StepUpIssued } from './ask';
import { approvalEnclave } from './enclave';
import { approveGuest } from './guest';
import { confirmStepUp, type ShownChallenge } from './stepup';

/** Four words from the handshake hash. The Mac shows the same four. */
export function WordsScreen({ words, waiting }: { words: readonly [string, string, string, string]; waiting: boolean }) {
  const { c } = useTheme();
  return (
    <View testID="link-words" style={{ gap: SPACE.md, padding: SPACE.lg }}>
      <T style={[TYPE.title, { color: c['foreground-strong'] }]} accessibilityRole="header">Pair this iPhone</T>
      <T style={[TYPE.body, { color: c['muted-foreground'] }]}>
        {waiting ? 'Confirm these words on your Mac.' : 'These words match the sheet on your Mac.'}
      </T>
      <T style={[TYPE.headline, { color: c['foreground-strong'] }]} testID="link-word-list">{words.join(' ')}</T>
    </View>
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
    <View testID="app-lock" style={{ flex: 1, justifyContent: 'center', gap: SPACE.lg, padding: SPACE.xl }}>
      <T style={[TYPE.title, { color: c['foreground-strong'], textAlign: 'center' }]} accessibilityRole="header">IDX is locked</T>
      <T style={[TYPE.body, { color: c['muted-foreground'], textAlign: 'center' }]}>Use Face ID to open it.</T>
      <Button label="Unlock" variant="primary" onPress={() => void unlock()} testID="app-lock-unlock" />
      {note ? <T style={[TYPE.footnote, { color: c['muted-foreground'], textAlign: 'center' }]} testID="app-lock-note">{note}</T> : null}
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
    <View testID="guest-approve" style={{ gap: SPACE.md, padding: SPACE.lg }}>
      <T style={[TYPE.title, { color: c['foreground-strong'] }]} accessibilityRole="header">Approve a guest</T>
      <T style={[TYPE.body, { color: c['muted-foreground'] }]}>This browser can look for 12 hours. It cannot allow anything.</T>
      <Button label={busy ? 'Waiting' : 'Confirm with Face ID'} variant="primary" disabled={busy} onPress={() => void go()} testID="guest-confirm" />
    </View>
  );
}

/** The Mac does not know Use anywhere. Words only: no spinner. */
export function UpdateMacLine() {
  const { c } = useTheme();
  return (
    <View testID="link-update" style={{ gap: SPACE.md, padding: SPACE.lg }}>
      <T style={[TYPE.title, { color: c['foreground-strong'] }]} accessibilityRole="header">{UPDATE_MAC}</T>
    </View>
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
  const shown: ShownChallenge = {
    messageB64: issued.message,
    actionText: issued.actionText,
    decision: issued.decision,
    macId: host.relay.macId,
    deviceId: host.deviceId,
    permissionId,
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
export function StepUpConfirm({ shown, nowSec, send, onDone }: {
  shown: ShownChallenge;
  nowSec: number;
  send: (body: { decision: ShownChallenge['decision']; stepUp: string; permissionId: string }) => void;
  onDone: (result: 'sent' | 'cancelled' | 'refused') => void;
}) {
  const { c } = useTheme();
  const go = async () => {
    const result = await confirmStepUp({ shown, enclave: approvalEnclave(), send, nowSec });
    onDone(result);
  };
  return (
    <View testID="step-up" style={{ gap: SPACE.md, padding: SPACE.lg }}>
      <T style={[TYPE.headline, { color: c['foreground-strong'] }]}>{shown.actionText}</T>
      <Button label="Confirm with Face ID" variant="primary" onPress={() => void go()} testID="step-up-confirm" />
    </View>
  );
}
