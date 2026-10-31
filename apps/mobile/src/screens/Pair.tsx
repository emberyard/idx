import { useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { pairTargetFromTyped, parsePairingUrl, type PairError, type PairTarget } from '@idx/phone-core';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { addHost, type PairedHost } from '../hosts';
import { pair } from '../net';
import { useApp } from '../store';
import { HAIRLINE, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { Bar, Btn, Screen, s } from '../ui';

const N = PHONE_REMOTE.native.copy;
const P = PHONE_REMOTE.pairPage;
const ERRORS: Record<PairError, string> = { wrong: P.wrong, expired: P.expired, limited: P.limited, full: P.full, failed: P.failed, outdated: N.pairOutdated };

/** Pairing: scan the QR from Settings ▸ Phone on the Mac (or type the address and code). The token goes to the Keychain. */
export function PairScreen() {
  const { c } = useTheme();
  const [permission, requestPermission] = useCameraPermissions();
  const [scanning, setScanning] = useState(false);
  const [typing, setTyping] = useState(false);
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const handled = useRef(false);

  const run = async (t: PairTarget) => {
    setBusy(true);
    setError(null);
    const r = await pair(t, P.defaultName);
    if (!r.ok) {
      setError(ERRORS[r.error]);
      setBusy(false);
      handled.current = false;
      return;
    }
    let hosts: PairedHost[];
    try {
      hosts = await addHost(r.host);
    } catch (e) {
      // The Keychain refused the token: say so (never a spinner that never ends). The Mac already counts this phone; pairing again replaces it.
      setError(`${N.keychainFailed} (${e instanceof Error ? e.message : String(e)})`);
      setBusy(false);
      handled.current = false;
      return;
    }
    useApp.setState({ hosts, conn: 'connecting' });
  };

  const onScan = (data: string) => {
    if (handled.current || busy) return;
    const t = parsePairingUrl(data);
    if (!t) { setError(N.notAPairingCode); return; }
    handled.current = true;
    setScanning(false);
    void run(t);
  };

  const startScan = async () => {
    setError(null);
    const p = permission?.granted ? permission : await requestPermission();
    if (!p.granted) { setError(N.cameraDenied); setTyping(true); return; }
    handled.current = false;
    setScanning(true);
  };

  const submitTyped = () => {
    const t = pairTargetFromTyped(address, code);
    if (!t) { setError(address.trim() ? P.wrong : N.badAddress); return; }
    void run(t);
  };

  const field = [st.field, TYPE.body, { color: c.foreground, backgroundColor: c.card, borderColor: c['field-border'] }];
  return (
    <Screen testID="screen-pair">
      <Bar title={N.pairTitle} />
      <ScrollView contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
        <Text style={[TYPE.body, { color: c.foreground }]}>{N.pairIntro}</Text>
        {scanning ? (
          <View style={[st.camera, { borderColor: c.border }]}>
            <CameraView style={s.fill} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={(r) => onScan(r.data)} testID="pair-camera" />
          </View>
        ) : null}
        {scanning ? <Text style={[TYPE.small, { color: c['muted-foreground'] }]}>{N.scanHelp}</Text> : null}
        {!scanning ? <Btn kind="primary" label={N.scan} onPress={() => void startScan()} disabled={busy} testID="pair-scan" /> : <Btn label={N.cancel} onPress={() => setScanning(false)} testID="pair-scan-cancel" />}
        {!typing ? <Btn kind="quiet" label={N.typeInstead} onPress={() => setTyping(true)} testID="pair-type" /> : (
          <View style={st.form}>
            <Text style={[TYPE.small, { color: c['muted-foreground'] }]}>{N.addressLabel}</Text>
            <TextInput style={field} value={address} onChangeText={setAddress} placeholder={N.addressPlaceholder} placeholderTextColor={c['subtle-foreground']}
              autoCapitalize="none" autoCorrect={false} keyboardType="url" testID="pair-address" accessibilityLabel={N.addressLabel} />
            <Text style={[TYPE.small, { color: c['muted-foreground'] }]}>{P.codeLabel}</Text>
            <TextInput style={field} value={code} onChangeText={setCode} autoCapitalize="characters" autoCorrect={false} testID="pair-code" accessibilityLabel={P.codeLabel}
              returnKeyType="go" onSubmitEditing={() => { if (!busy && address.trim() && code.trim()) submitTyped(); }} />
            <Btn kind="primary" label={busy ? N.pairing : N.pair} onPress={submitTyped} disabled={busy || !address.trim() || !code.trim()} testID="pair-submit" />
          </View>
        )}
        {busy && !typing ? <Text style={[TYPE.small, { color: c['muted-foreground'] }]} testID="pair-busy">{N.pairing}</Text> : null}
        {error ? <Text style={[TYPE.small, { color: c.error }]} accessibilityRole="alert" testID="pair-error">{error}</Text> : null}
      </ScrollView>
    </Screen>
  );
}

const st = StyleSheet.create({
  camera: { aspectRatio: 1, borderRadius: RADIUS.card, overflow: 'hidden', borderWidth: HAIRLINE },
  form: { gap: SPACE.sm },
  field: { borderWidth: HAIRLINE, borderRadius: RADIUS.control, paddingHorizontal: SPACE.md, paddingVertical: SPACE.sm },
});
