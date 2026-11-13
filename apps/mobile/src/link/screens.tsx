import { useState } from 'react';
import { View } from 'react-native';
import { Button, T } from '../kit';
import { SPACE, TYPE, useTheme } from '../theme';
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
