import { ActivityIndicator, KeyboardAvoidingView, Linking, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { pairTargetFromTyped, type PairError, type PairTarget } from '@idx/phone-core';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_COMPAT, featureSince } from '@idx/protocol/config-compat';
import { addHost, type PairedHost } from '../hosts';
import { keyboardBehavior } from '../keyboard';
import { targetFromLink } from '../links';
import { pair } from '../net';
import { useApp } from '../store';
import { HAIRLINE, MAX_SCALE, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme } from '../theme';
import { Btn, Group, Screen, T, s } from '../ui';
import { openInSafari } from './UpdateNeeded';

const N = PHONE_REMOTE.native.copy;
const P = PHONE_REMOTE.pairPage;
const ERRORS: Record<PairError, string> = { wrong: P.wrong, expired: P.expired, limited: P.limited, full: P.full, failed: P.failed, outdated: PHONE_COMPAT.copy.macPairing.body(featureSince('pair.native')), appOutdated: PHONE_COMPAT.copy.appOld.body(null) };
type Problem = { title: string; text: string; /** IDX-746: the Mac or the app needs an update: offers Try again and Use in Safari. */ update?: PairTarget };
const problem = (k: keyof typeof N.pairErrorTitle, text: string, update?: PairTarget): Problem => ({ title: N.pairErrorTitle[k], text, ...(update ? { update } : {}) });

/**
 * Pairing: scan the QR from Settings ▸ Phone on the Mac (or type the address and code). The token goes to the Keychain.
 * IDX-743: the first thing Rahul sees, so it explains itself: a title and one line of why, three numbered steps, the actions
 * at the bottom in thumb reach, and a problem as a calm card that says the fix.
 */
export function PairScreen() {
  const { c } = useTheme();
  const [permission, requestPermission] = useCameraPermissions();
  const [scanning, setScanning] = useState(false);
  const [denied, setDenied] = useState(false);
  const [torch, setTorch] = useState(false);
  const [typing, setTyping] = useState(false);
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Problem | null>(null);
  const handled = useRef(false);
  const lastLink = useRef('');
  const codeField = useRef<ComponentRef<typeof TextInput>>(null);

  useEffect(() => {
    let live = true;
    const open = (url: string | null) => {
      if (!live || !url) return;
      if (url === lastLink.current) return;
      lastLink.current = url;
      const t = targetFromLink(url);
      if (t) void run(t);
    };
    void Linking.getInitialURL().then(open);
    const sub = Linking.addEventListener('url', (e) => open(e.url));
    return () => { live = false; sub.remove(); };
  }, []);

  const run = async (t: PairTarget) => {
    setBusy(true);
    setError(null);
    const r = await pair(t, P.defaultName);
    if (!r.ok) {
      setError(problem(r.error, ERRORS[r.error], r.error === 'outdated' || r.error === 'appOutdated' ? t : undefined));
      setBusy(false);
      handled.current = false;
      return;
    }
    let hosts: PairedHost[];
    try {
      hosts = await addHost(r.host);
    } catch (e) {
      // The Keychain refused the token: say so (never a spinner that never ends). The Mac already counts this phone; pairing again replaces it.
      setError(problem('keychain', `${N.keychainFailed} (${e instanceof Error ? e.message : String(e)})`));
      setBusy(false);
      handled.current = false;
      return;
    }
    useApp.setState({ hosts, conn: 'connecting' });
  };

  const onScan = (data: string) => {
    if (handled.current || busy) return;
    const t = targetFromLink(data);
    if (!t) {
      if (lastLink.current !== 'bad') setError(problem('notCode', N.notAPairingCode));
      lastLink.current = 'bad';
      return;
    }
    handled.current = true;
    setScanning(false);
    void run(t);
  };

  const startScan = async () => {
    setError(null);
    const p = permission?.granted ? permission : await requestPermission();
    if (!p.granted) { setDenied(true); setScanning(false); return; }
    handled.current = false;
    setDenied(false);
    setScanning(true);
  };

  const submitTyped = () => {
    const t = pairTargetFromTyped(address, code);
    if (!t) { setError(address.trim() ? problem('wrong', P.wrong) : problem('address', N.badAddress)); return; }
    void run(t);
  };

  const field = [st.field, TYPE.body, { color: c.foreground, backgroundColor: c.background, borderColor: c['field-border'] }];
  const label = [TYPE.footnote, { color: c['muted-foreground'] }];
  return (
    <Screen testID="screen-pair">
      <KeyboardAvoidingView style={s.fill} behavior={keyboardBehavior()}>
        <ScrollView contentContainerStyle={st.page} keyboardShouldPersistTaps="handled">
          <View style={[st.hero, typing ? st.heroTyping : null]}>
            {typing ? null : <MacAndPhone />}
            <T style={[TYPE.title, s.center, { color: c['foreground-strong'] }]} accessibilityRole="header">{N.pairTitle}</T>
            <T style={[TYPE.body, s.center, { color: c['muted-foreground'] }]}>{N.pairWhy}</T>
          </View>

          {denied ? (
            <View style={[st.problem, { backgroundColor: c['error-surface'] }]} accessibilityRole="alert" testID="pair-camera-denied">
              <View style={s.grow}>
                <T style={[TYPE.headline, { color: c['foreground-strong'] }]}>{N.pairErrorTitle.camera}</T>
                <T style={[TYPE.subhead, { color: c['muted-foreground'] }]}>{N.cameraDenied}</T>
                <View style={st.updateActions}>
                  <Btn kind="plain" label={N.openSettings} onPress={() => void Linking.openSettings()} testID="pair-open-settings" />
                  <Btn kind="plain" label={N.typeInstead} onPress={() => { setDenied(false); setTyping(true); }} testID="pair-type" />
                </View>
              </View>
            </View>
          ) : scanning ? (
            <View style={st.block}>
              <View style={[st.camera, { borderColor: c.separator }]}>
                <CameraView style={s.fill} facing="back" enableTorch={torch} barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={(r) => onScan(r.data)} testID="pair-camera" />
                <View style={st.reticle} pointerEvents="none" testID="pair-reticle">
                  <View style={[st.corner, st.cornerTL, { borderColor: c.background }]} />
                  <View style={[st.corner, st.cornerTR, { borderColor: c.background }]} />
                  <View style={[st.corner, st.cornerBL, { borderColor: c.background }]} />
                  <View style={[st.corner, st.cornerBR, { borderColor: c.background }]} />
                  <T style={[TYPE.subhead, SEMIBOLD, st.looking, { color: c.background }]} testID="pair-looking">{N.lookingForCode}</T>
                </View>
              </View>
              <Pressable accessibilityRole="button" accessibilityState={{ selected: torch }} onPress={() => setTorch((v) => !v)} testID="pair-torch" style={st.torch}>
                <T style={[TYPE.subhead, SEMIBOLD, { color: c.link }]}>{torch ? N.torchOn : N.torch}</T>
              </Pressable>
            </View>
          ) : (
            <Group>
              {N.pairSteps.map((text, i) => (
                <View key={text} style={st.step}>
                  {i > 0 ? <View style={[st.stepLine, { backgroundColor: c.separator }]} /> : null}
                  <View style={[st.num, { backgroundColor: c['accent-tint'] }]}>
                    <T style={[TYPE.subhead, SEMIBOLD, { color: c['foreground-strong'] }]} maxFontSizeMultiplier={1.2}>{i + 1}</T>
                  </View>
                  <T style={[TYPE.body, s.grow, { color: c.foreground }]}>{text}</T>
                </View>
              ))}
            </Group>
          )}

          {typing && !scanning ? (
            <Group>
              <View style={st.form}>
                <T style={label}>{N.addressLabel}</T>
                <TextInput style={field} value={address} onChangeText={setAddress} placeholder={N.addressPlaceholder} placeholderTextColor={c['subtle-foreground']} maxFontSizeMultiplier={MAX_SCALE}
                  autoCapitalize="none" autoCorrect={false} keyboardType="url" testID="pair-address" accessibilityLabel={N.addressLabel}
                  returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => codeField.current?.focus()} />
                <T style={[label, st.gapTop]}>{P.codeLabel}</T>
                <TextInput ref={codeField} style={field} value={code} onChangeText={setCode} autoCapitalize="characters" autoCorrect={false} testID="pair-code" accessibilityLabel={P.codeLabel} maxFontSizeMultiplier={MAX_SCALE}
                  returnKeyType="go" onSubmitEditing={() => { if (!busy && address.trim() && code.trim()) submitTyped(); }} />
              </View>
            </Group>
          ) : null}

          {busy && !typing ? (
            <View style={st.busy} testID="pair-busy">
              <ActivityIndicator color={c['muted-foreground']} />
              <T style={[TYPE.subhead, { color: c['muted-foreground'] }]}>{N.pairing}</T>
            </View>
          ) : null}

          {error ? (
            <View style={[st.problem, { backgroundColor: c['error-surface'] }]} accessibilityRole="alert" testID="pair-error">
              <View style={[st.bang, { backgroundColor: c.error }]}><T style={[TYPE.footnote, SEMIBOLD, { color: c.background }]} maxFontSizeMultiplier={1}>!</T></View>
              <View style={s.grow}>
                <T style={[TYPE.headline, { color: c['foreground-strong'] }]}>{error.title}</T>
                <T style={[TYPE.subhead, { color: c['muted-foreground'] }]}>{error.text}</T>
                {error.update ? (
                  <View style={st.updateActions}>
                    <Btn kind="plain" label={PHONE_COMPAT.copy.tryAgain} onPress={() => void run(error.update!)} disabled={busy} testID="pair-retry" />
                    <Btn kind="plain" label={PHONE_COMPAT.copy.useInSafari} onPress={() => void openInSafari(error.update!.origin)} testID="pair-safari" />
                  </View>
                ) : null}
              </View>
            </View>
          ) : null}

          <View style={s.grow} />
          <View style={st.actions}>
            {scanning || denied ? <Btn big label={N.cancel} onPress={() => { setScanning(false); setDenied(false); setTorch(false); }} testID="pair-scan-cancel" />
              : typing ? (
                <>
                  <Btn big kind="primary" label={busy ? N.pairing : N.pair} onPress={submitTyped} disabled={busy || !address.trim() || !code.trim()} testID="pair-submit" />
                  <Btn kind="plain" label={N.scan} onPress={() => void startScan()} disabled={busy} testID="pair-scan" />
                </>
              ) : (
                <>
                  <Btn big kind="primary" label={N.scan} onPress={() => void startScan()} disabled={busy} testID="pair-scan" />
                  <Btn kind="plain" label={N.typeInstead} onPress={() => setTyping(true)} testID="pair-type" />
                </>
              )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

/** A quiet drawing of a Mac and an iPhone (outlines only), so the screen says what it pairs without an image asset. */
function MacAndPhone() {
  const { c } = useTheme();
  return (
    <View style={st.art} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={st.mac}>
        <View style={[st.macScreen, { borderColor: c['muted-foreground'] }]} />
        <View style={[st.macStand, { backgroundColor: c['muted-foreground'] }]} />
      </View>
      <View style={[st.phone, { borderColor: c.accent, backgroundColor: c.background }]}>
        <View style={[st.phoneDot, { backgroundColor: c.accent }]} />
      </View>
    </View>
  );
}

const STROKE = HAIRLINE * 2;
const st = StyleSheet.create({
  page: { flexGrow: 1, padding: SPACE.lg, gap: SPACE.lg },
  hero: { alignItems: 'center', gap: SPACE.sm, paddingTop: SPACE.xxl, paddingBottom: SPACE.sm, paddingHorizontal: SPACE.sm },
  heroTyping: { paddingTop: SPACE.lg },
  art: { width: SPACE.xxl * 3, height: SPACE.xxl * 2, marginBottom: SPACE.md },
  mac: { position: 'absolute', left: 0, top: SPACE.xs, alignItems: 'center' },
  macScreen: { width: SPACE.xxl * 2.25, height: SPACE.xxl * 1.5, borderWidth: STROKE, borderRadius: RADIUS.control },
  macStand: { width: SPACE.xl, height: STROKE * 1.5, marginTop: SPACE.xs, borderRadius: STROKE },
  phone: { position: 'absolute', right: SPACE.xs, bottom: 0, width: SPACE.xl + SPACE.xs, height: SPACE.xxl * 1.4, borderWidth: STROKE, borderRadius: RADIUS.control, alignItems: 'center', paddingTop: SPACE.xs },
  phoneDot: { width: SPACE.sm, height: STROKE * 1.5, borderRadius: STROKE },
  block: { gap: SPACE.sm },
  camera: { aspectRatio: 1, borderRadius: RADIUS.card, overflow: 'hidden', borderWidth: HAIRLINE },
  reticle: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  corner: { position: 'absolute', width: SPACE.xl, height: SPACE.xl, borderWidth: STROKE },
  cornerTL: { top: SPACE.lg, left: SPACE.lg, borderRightWidth: 0, borderBottomWidth: 0 },
  cornerTR: { top: SPACE.lg, right: SPACE.lg, borderLeftWidth: 0, borderBottomWidth: 0 },
  cornerBL: { bottom: SPACE.lg, left: SPACE.lg, borderRightWidth: 0, borderTopWidth: 0 },
  cornerBR: { bottom: SPACE.lg, right: SPACE.lg, borderLeftWidth: 0, borderTopWidth: 0 },
  looking: { marginTop: SPACE.xxl },
  torch: { alignSelf: 'center', minHeight: SPACE.xxl + SPACE.md, justifyContent: 'center', paddingHorizontal: SPACE.lg },
  step: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md, paddingVertical: SPACE.md, paddingHorizontal: SPACE.lg },
  stepLine: { position: 'absolute', top: 0, right: 0, left: SPACE.lg + SPACE.xl + SPACE.xs + SPACE.md, height: HAIRLINE },
  num: { width: SPACE.xl + SPACE.xs, height: SPACE.xl + SPACE.xs, borderRadius: SPACE.md + SPACE.xs / 2, alignItems: 'center', justifyContent: 'center' },
  form: { padding: SPACE.lg, gap: SPACE.xs },
  gapTop: { marginTop: SPACE.sm },
  field: { borderWidth: HAIRLINE, borderRadius: RADIUS.control, paddingHorizontal: SPACE.md, paddingVertical: SPACE.md },
  busy: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: SPACE.sm },
  problem: { flexDirection: 'row', gap: SPACE.md, padding: SPACE.lg, borderRadius: RADIUS.card },
  bang: { width: SPACE.lg + SPACE.xs, height: SPACE.lg + SPACE.xs, borderRadius: SPACE.sm + SPACE.xs / 2, alignItems: 'center', justifyContent: 'center', marginTop: SPACE.xs / 2 },
  actions: { gap: SPACE.xs, paddingBottom: SPACE.sm },
  updateActions: { flexDirection: 'row', gap: SPACE.md, marginTop: SPACE.xs },
});
