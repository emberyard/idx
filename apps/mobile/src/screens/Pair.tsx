import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { normalizeTypedCode, pairTargetFromTyped, parsePairingUrl, type PairError, type PairTarget } from '@idx/phone-core';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_COMPAT, featureSince } from '@idx/protocol/config-compat';
import { addHost, type PairedHost } from '../hosts';
import { keyboardBehavior } from '../keyboard';
import { targetFromLink } from '../links';
import { pair } from '../net';
import { useApp } from '../store';
import { HAIRLINE, HIT, MAX_SCALE, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme } from '../theme';
import { Btn, Group, Screen, T, s } from '../ui';
import { openInSafari } from './UpdateNeeded';

const N = PHONE_REMOTE.native.copy;
const NS = PHONE_NATIVE.settings;
const P = PHONE_REMOTE.pairPage;
const ERRORS: Record<PairError, string> = { wrong: P.wrong, expired: P.expired, limited: P.limited, full: P.full, failed: P.failed, outdated: PHONE_COMPAT.copy.macPairing.body(featureSince('pair.native')), appOutdated: PHONE_COMPAT.copy.appOld.body(null) };
type Problem = { title: string; text: string; /** IDX-746: the Mac or the app needs an update: offers Try again and Use in Safari. */ update?: PairTarget };
const problem = (k: keyof typeof N.pairErrorTitle, text: string, update?: PairTarget): Problem => ({ title: N.pairErrorTitle[k], text, ...(update ? { update } : {}) });

/**
 * Pairing: scan the QR from Settings ▸ Phone on the Mac (or type the address and code). The token goes to the Keychain.
 * The first screen is a title, why, and Scan. Typing is a form. A problem is words on a tint, with the fix beside them.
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
  const addressField = useRef<ComponentRef<typeof TextInput>>(null);
  useEffect(() => { if (typing) addressField.current?.focus(); }, [typing]);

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
      <KeyboardAvoidingView style={s.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={[st.page, typing ? st.pageTyping : null]} keyboardShouldPersistTaps="handled">
          <View style={[st.hero, typing ? st.heroTyping : null]}>
            <T style={[TYPE.title, s.center, { color: c['foreground-strong'] }]} accessibilityRole="header">{N.pairTitle}</T>
            <T style={[TYPE.body, s.center, { color: c['muted-foreground'] }]}>{N.pairWhy}</T>

          </View>

          {denied ? (
            <View style={[st.problem, { backgroundColor: c.card }]} accessibilityRole="alert" testID="pair-camera-denied">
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
                  <View style={[st.corner, st.cornerTL, { borderColor: c['foreground-strong'] }]} />
                  <View style={[st.corner, st.cornerTR, { borderColor: c['foreground-strong'] }]} />
                  <View style={[st.corner, st.cornerBL, { borderColor: c['foreground-strong'] }]} />
                  <View style={[st.corner, st.cornerBR, { borderColor: c['foreground-strong'] }]} />
                </View>
              </View>
              <T style={[TYPE.subhead, s.center, { color: c['muted-foreground'] }]} testID="pair-looking">{N.lookingForCode}</T>
              <Pressable accessibilityRole="button" accessibilityState={{ selected: torch }} hitSlop={SPACE.sm} onPress={() => setTorch((v) => !v)} testID="pair-torch" style={st.torch}>
                <T style={[TYPE.subhead, SEMIBOLD, { color: c.link }]}>{torch ? N.torchOn : N.torch}</T>
              </Pressable>
            </View>
          ) : null}

          {typing && !scanning ? (
            <Group>
              <View style={st.form}>
                <T style={label}>{N.addressLabel}</T>
                <TextInput ref={addressField} style={field} value={address} onChangeText={(v) => {
                  setAddress(v);
                  if (parsePairingUrl(v.trim())) setCode('');
                }} placeholder={N.addressPlaceholder} placeholderTextColor={c['subtle-foreground']} maxFontSizeMultiplier={MAX_SCALE}
                  autoCapitalize="none" autoCorrect={false} autoComplete="url" textContentType="URL" keyboardType="url" testID="pair-address" accessibilityLabel={N.addressLabel}
                  returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => { if (parsePairingUrl(address.trim())) submitTyped(); else codeField.current?.focus(); }} />
                {parsePairingUrl(address.trim()) ? null : (
                <>
                <T style={[label, st.gapTop]}>{P.codeLabel}</T>
                <TextInput ref={codeField} style={[field, { letterSpacing: 2 }]} value={code} onChangeText={(v) => setCode(normalizeTypedCode(v))} autoCapitalize="characters" autoCorrect={false} autoComplete="off" textContentType="none" testID="pair-code" accessibilityLabel={P.codeLabel} maxLength={PHONE_REMOTE.pairing.codeLength} maxFontSizeMultiplier={MAX_SCALE}
                  returnKeyType="go" onSubmitEditing={() => { if (!busy && pairTargetFromTyped(address, code)) submitTyped(); }} />
                </>
                )}
                <T style={[TYPE.footnote, { color: c['muted-foreground'] }]}>{NS.pasteLink}</T>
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
            <View style={[st.problem, { backgroundColor: error.update ? c['error-surface'] : c['warning-surface'] }]} accessibilityRole="alert" testID="pair-error">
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

          {typing || scanning || denied ? null : (
            <View style={[st.finder, { borderColor: c.separator, backgroundColor: c.card }]}>
              <T style={[TYPE.body, s.center, { color: c['foreground-strong'] }]}>{NS.pairHow}</T>
            </View>
          )}
          <View style={st.flex} />
          <View style={st.actions}>
            {scanning || denied ? <Btn big label={N.cancel} onPress={() => { setScanning(false); setDenied(false); setTorch(false); }} testID="pair-scan-cancel" />
              : typing ? (
                <>
                  <Btn big kind="primary" label={busy ? N.pairing : N.pair} onPress={submitTyped} disabled={busy || !pairTargetFromTyped(address, code)} testID="pair-submit" />
                  <Btn kind="plain" label={N.scan} onPress={() => void startScan()} disabled={busy} testID="pair-scan" />
                </>
              ) : (
                <>
                  <Btn big kind="primary" label={N.scan} onPress={() => void startScan()} disabled={busy} testID="pair-scan" />
                  <Btn kind="quiet" label={N.typeInstead} onPress={() => setTyping(true)} testID="pair-type" />
                </>
              )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const STROKE = HAIRLINE * 2;
const st = StyleSheet.create({
  page: { flexGrow: 1, padding: SPACE.lg, gap: SPACE.lg },
  flex: { flexGrow: 1, minHeight: SPACE.lg },
  finder: { borderWidth: HAIRLINE, borderRadius: RADIUS.card, padding: SPACE.xl, gap: SPACE.sm, alignItems: 'center', justifyContent: 'center', minHeight: SPACE.xxl * 6 },
  pageTyping: { justifyContent: 'flex-start', paddingTop: SPACE.xl },
  hero: { alignItems: 'center', gap: SPACE.sm, paddingTop: SPACE.lg, paddingBottom: SPACE.sm, paddingHorizontal: SPACE.sm },
  heroTyping: { paddingTop: SPACE.lg },

  block: { gap: SPACE.sm },
  camera: { aspectRatio: 1, borderRadius: RADIUS.card, overflow: 'hidden', borderWidth: HAIRLINE },
  reticle: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  corner: { position: 'absolute', width: SPACE.xl, height: SPACE.xl, borderWidth: STROKE },
  cornerTL: { top: SPACE.lg, left: SPACE.lg, borderRightWidth: 0, borderBottomWidth: 0 },
  cornerTR: { top: SPACE.lg, right: SPACE.lg, borderLeftWidth: 0, borderBottomWidth: 0 },
  cornerBL: { bottom: SPACE.lg, left: SPACE.lg, borderRightWidth: 0, borderTopWidth: 0 },
  cornerBR: { bottom: SPACE.lg, right: SPACE.lg, borderLeftWidth: 0, borderTopWidth: 0 },
  torch: { alignSelf: 'center', minHeight: HIT, justifyContent: 'center', paddingHorizontal: SPACE.lg },
  form: { padding: SPACE.lg, gap: SPACE.xs },
  gapTop: { marginTop: SPACE.sm },
  field: { borderWidth: HAIRLINE, borderRadius: RADIUS.control, paddingHorizontal: SPACE.md, minHeight: HIT, paddingVertical: SPACE.md },
  busy: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: SPACE.sm },
  problem: { flexDirection: 'row', gap: SPACE.md, padding: SPACE.lg, borderRadius: RADIUS.card },

  actions: { gap: SPACE.xs, paddingBottom: SPACE.sm },
  updateActions: { flexDirection: 'row', gap: SPACE.md, marginTop: SPACE.xs },
});
