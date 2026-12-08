import { PHONE_LINK } from '@idx/protocol/config-phone-link';
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { KeyboardAvoidingView, Linking, Platform, ScrollView, StyleSheet, type TextInput, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { WAY_COPY, normalizeTypedCode, pairTargetFromTyped, parsePairingUrl, type PairError, type PairTarget } from '@idx/phone-core';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { relayRandom } from '../secure/device';
import { PHONE_RELAY } from '@idx/protocol/config-phone-relay';
import { PHONE_DEVICE, PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_COMPAT, featureSince } from '@idx/protocol/config-compat';
import { addHost, loadHosts, type PairedHost } from '../hosts';
import { pair, type PairFailure } from '../net';
import { useApp } from '../store';
import { HAIRLINE, HIT, MAX_SCALE, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme } from '../theme';
import { Screen, s } from '../ui';
import { Button, Grouped, Input, Loader, Press, StripeCard, T } from '../kit';
import { openInSafari } from './UpdateNeeded';
import { PHONE_FIND, findPairingOn } from '@idx/protocol/config-phone-find';
import { deviceSecurity } from '../secure/device';
import { macFinder, type FoundMac } from '../find/finder';
import { FindCode, FindSection, OtherWays, useNearby } from '../find/FindSection';
import { FIND_ERROR_COPY, pairFound, reuseFound } from '../find/pairFound';
import { useShotFind } from '../shotFixture';

const N = PHONE_REMOTE.native.copy;
const NS = PHONE_NATIVE.settings;
const P = PHONE_REMOTE.pairPage;
const ERRORS: Record<PairFailure, string> = { qrClosed: N.pairReached.qrClosed, refused: N.pairReached.refused, tooOld: N.pairReached.tooOld, noSeal: PHONE_LINK.copy.noSeal, sealUsed: PHONE_LINK.copy.sealUsed, plain: WAY_COPY.plain, wrong: P.wrong, expired: P.expired, limited: P.limited, full: P.full, failed: P.failed, outdated: PHONE_COMPAT.copy.macPairing.body(featureSince('pair.native')), appOutdated: PHONE_COMPAT.copy.appOld.body(null) };
type Problem = { title: string; text: string; /** IDX-746: the Mac or the app needs an update: offers Try again and Use in Safari. */ update?: PairTarget; /** IDX-1373: which step failed and how (one small line). */ detail?: string };
const problem = (k: keyof typeof N.pairErrorTitle, text: string, update?: PairTarget, detail?: string): Problem => ({ title: N.pairErrorTitle[k], text, ...(update ? { update } : {}), ...(detail ? { detail } : {}) });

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
  const codeField = useRef<ComponentRef<typeof TextInput>>(null);
  const addressField = useRef<ComponentRef<typeof TextInput>>(null);
  useEffect(() => { if (typing) addressField.current?.focus(); }, [typing]);
  // IDX-1356: a binary with the find module and the device key looks for the Mac on this Wi-Fi while this screen is shown.
  const finder = useMemo(() => (deviceSecurity() ? macFinder() : null), []);
  const nearby = useNearby(finder, useShotFind((x) => x.waited === true));
  // IDX-1356: with the finder, the QR and typed ways sit under "Other ways to pair" until it is opened. An older binary shows them at once.
  const [others, setOthers] = useState(false);
  const showQr = !finder || others;
  const [finding, setFinding] = useState<{ mac: FoundMac; code: string | null } | null>(null);
  const [qrOnly, setQrOnly] = useState<ReadonlySet<string>>(() => new Set());
  const [findError, setFindError] = useState<string | null>(null);
  const findCancel = useRef<{ current: boolean; close?: () => void }>({ current: false });
  useEffect(() => () => { findCancel.current.current = true; findCancel.current.close?.(); }, []);
  // Macs this phone already holds a sealed pairing with: their card has nothing to do; the stored link is tried at the found address.
  const [paired, setPaired] = useState<ReadonlySet<string>>(() => new Set());
  // IDX-1373: which Mac(s) this iPhone is paired with, said under the title, so an old pairing is not mistaken for a new one.
  const [pairedWith, setPairedWith] = useState<readonly string[] | null>(null);
  useEffect(() => {
    let live = true;
    void loadHosts().then((hs) => { if (live) { setPaired(new Set(hs.filter((h) => h.link && h.find).map((h) => h.find!.id))); setPairedWith(hs.map((h) => h.label)); } }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  const reused = useRef(new Set<string>());
  useEffect(() => {
    if (!finder) return;
    for (const m of nearby.macs) {
      if (!paired.has(m.id) || reused.current.has(m.key)) continue;
      reused.current.add(m.key);
      void finder.originOf(m.key).then(async (origin) => {
        const r = origin ? await reuseFound(m, origin).catch(() => null) : null;
        if (r) useApp.setState({ hosts: r.hosts, conn: 'connecting' });
      });
    }
  }, [finder, nearby.macs, paired]);
  const shotFinding = useShotFind((x) => x.finding);
  const shownCode = finding?.code ? { mac: finding.mac.name, code: finding.code } : shotFinding;

  const connectFound = async (mac: FoundMac) => {
    // R6-1: no path into the find exchange unless find pairing ships.
    if (!findPairingOn() || !finder || finding || busy) return;
    const cancel: { current: boolean; close?: () => void } = { current: false };
    findCancel.current = cancel;
    setFindError(null);
    setError(null);
    setFinding({ mac, code: null });
    const origin = await finder.originOf(mac.key);
    if (cancel.current) return;
    if (!origin) { setFinding(null); setFindError(FIND_ERROR_COPY.failed); return; }
    let r: Awaited<ReturnType<typeof pairFound>>;
    try {
      r = await pairFound(mac, origin, finder.type, { cancel, onCode: (code) => { if (!cancel.current) setFinding({ mac, code }); } });
    } catch (e) {
      setFinding(null);
      setError(problem('keychain', `${N.keychainFailed} (${e instanceof Error ? e.message : String(e)})`));
      return;
    }
    if (cancel.current) return;
    if (!r.ok) {
      setFinding(null);
      // This Mac pairs new phones by QR: its card turns into "Scan the QR code" (no error line).
      if (r.error === 'qr') { setQrOnly((xs) => new Set(xs).add(mac.key)); return; }
      if (r.error !== 'cancelled') setFindError(FIND_ERROR_COPY[r.error]);
      // R4-1: the Mac's find budget is used up: the QR way is shown at once.
      if (r.error === 'limited') setOthers(true);
      return;
    }
    // Already in the Keychain (R5-4: saved before the new link opened); a reused pairing changed nothing.
    useApp.setState({ hosts: r.hosts, conn: 'connecting' });
  };
  const cancelFound = () => {
    const cancel = findCancel.current;
    cancel.current = true;
    cancel.close?.();
    setFinding(null);
  };

  const run = async (t: PairTarget) => {
    setBusy(true);
    setError(null);
    const r = await pair(t, P.defaultName);
    if (!r.ok) {
      const text = t.relay && r.error === 'failed' && relayRandom() === null ? PHONE_RELAY.copy.phoneUnavailable : ERRORS[r.error];
      setError(problem(r.error, text, r.error === 'outdated' || r.error === 'appOutdated' ? t : undefined, r.detail));
      setBusy(false);
      handled.current = false;
      return;
    }
    let hosts: PairedHost[];
    try {
      hosts = await addHost(r.host, r.replaced);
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
    const t = parsePairingUrl(data);
    if (!t) { setError(problem('notCode', N.notAPairingCode)); return; }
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

  const field = [st.field, TYPE.rowTitle, { color: c.foreground, backgroundColor: c.background, borderColor: c['field-border'] }];
  const label = [TYPE.meta, { color: c['ink-2'] }];
  const marks = (
    <View style={st.reticle} pointerEvents="none" testID="pair-reticle">
      <View style={[st.corner, st.cornerTL, { borderColor: c['foreground-strong'] }]} />
      <View style={[st.corner, st.cornerTR, { borderColor: c['foreground-strong'] }]} />
      <View style={[st.corner, st.cornerBL, { borderColor: c['foreground-strong'] }]} />
      <View style={[st.corner, st.cornerBR, { borderColor: c['foreground-strong'] }]} />
    </View>
  );
  const quiet = typing || scanning || denied;
  if (shownCode) {
    return (
      <Screen testID="screen-pair">
        <ScrollView style={s.fill} contentContainerStyle={st.page}>
          <FindCode mac={shownCode.mac} code={shownCode.code} />
        </ScrollView>
        <View style={[st.actions, { borderTopColor: c.separator, backgroundColor: c.background }]} testID="pair-actions">
          <Button size="big" label={PHONE_FIND.copy.cancel} onPress={cancelFound} testID="find-cancel" />
        </View>
      </Screen>
    );
  }
  const found = nearby.macs.length > 0;
  return (
    <Screen testID="screen-pair">
      <KeyboardAvoidingView style={s.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView style={s.fill} contentContainerStyle={st.page} keyboardShouldPersistTaps="handled">
          <T style={[TYPE.largeTitle, { color: c['foreground-strong'] }]} accessibilityRole="header" maxFontSizeMultiplier={MAX_SCALE}>{N.pairTitle}</T>
          {pairedWith ? <T style={[TYPE.secondary, { color: c['ink-2'] }]} testID="pair-paired-with">{pairedWith.length ? PHONE_DEVICE.copy.pairedWith(pairedWith.join(', ')) : PHONE_DEVICE.copy.notPaired}</T> : null}
          {finder && !quiet ? <FindSection nearby={nearby} connecting={finding ? finding.mac.key : null} error={findError} onConnect={(m) => void connectFound(m)} onScan={() => void startScan()} qrOnly={qrOnly} paired={paired} /> : null}
          {/* Shown while typing too, so the form can be closed again (back to the found Mac). */}
          {finder && !scanning && !denied ? <OtherWays open={others} onPress={() => { setOthers((v) => !v); setTyping(false); }} /> : null}
          {quiet || !showQr ? null : (
            <View style={st.steps} testID="pair-steps">
              {N.pairSteps.map((step, n) => (
                <View key={step} style={st.step} accessible accessibilityLabel={`${n + 1}. ${step}`}>
                  <View style={[st.num, { backgroundColor: c.fill }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                    <T style={[TYPE.metaStrong, TYPE.num, { color: c['ink-2'] }]}>{n + 1}</T>
                  </View>
                  <T style={[TYPE.rowTitle, st.grow, { color: c['foreground-strong'] }]}>{step}</T>
                </View>
              ))}
              <T style={[TYPE.secondary, { color: c['ink-2'] }]}>{N.pairWhy}</T>
            </View>
          )}

          {denied ? (
            <StripeCard stripe={c.attn} testID="pair-camera-denied">
              <View accessibilityRole="alert" style={st.gap}>
                <T style={[TYPE.cardTitle, { color: c['foreground-strong'] }]}>{N.pairErrorTitle.camera}</T>
                <T style={[TYPE.secondary, { color: c['ink-2'] }]}>{N.cameraDenied}</T>
                <View style={st.updateActions}>
                  <Button variant="ghost" label={N.openSettings} onPress={() => void Linking.openSettings()} testID="pair-open-settings" />
                  <Button variant="ghost" label={N.typeInstead} onPress={() => { setDenied(false); setTyping(true); }} testID="pair-type" />
                </View>
              </View>
            </StripeCard>
          ) : scanning ? (
            <View style={st.gap}>
              <View style={[st.camera, { borderColor: c.hairline }]}>
                <CameraView style={s.fill} facing="back" enableTorch={torch} barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={(r) => onScan(r.data)} testID="pair-camera" />
                {marks}
              </View>
              <T style={[TYPE.secondary, s.center, { color: c['ink-2'] }]} testID="pair-looking">{N.lookingForCode}</T>
              <Press state={{ selected: torch }} hitSlop={SPACE.sm} onPress={() => setTorch((v) => !v)} testID="pair-torch" style={st.torch}>
                <T style={[TYPE.secondary, SEMIBOLD, { color: c.link }]}>{torch ? N.torchOn : N.torch}</T>
              </Press>
            </View>
          ) : null}

          {typing && !scanning ? (
            <Grouped>
              <View style={st.form}>
                <T style={label}>{N.addressLabel}</T>
                <Input ref={addressField} style={field} value={address} onChangeText={(v) => {
                  setAddress(v);
                  if (parsePairingUrl(v.trim())) setCode('');
                }} placeholder={N.addressPlaceholder}
                  autoCapitalize="none" autoCorrect={false} autoComplete="url" textContentType="URL" keyboardType="url" testID="pair-address" accessibilityLabel={N.addressLabel}
                  returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => { if (parsePairingUrl(address.trim())) submitTyped(); else codeField.current?.focus(); }} />
                {parsePairingUrl(address.trim()) ? null : (
                <>
                <T style={[label, st.gapTop]}>{P.codeLabel}</T>
                <Input ref={codeField} style={[field, { letterSpacing: 2 }]} value={code} onChangeText={(v) => setCode(normalizeTypedCode(v))} autoCapitalize="characters" autoCorrect={false} autoComplete="off" textContentType="none" testID="pair-code" accessibilityLabel={P.codeLabel} maxLength={PHONE_REMOTE.pairing.codeLength}
                  returnKeyType="go" onSubmitEditing={() => { if (!busy && pairTargetFromTyped(address, code)) submitTyped(); }} />
                </>
                )}
                <T style={[TYPE.meta, { color: c['ink-3'] }]}>{NS.pasteLink}</T>
              </View>
            </Grouped>
          ) : null}

          {busy && !typing ? (
            <View style={st.busy} testID="pair-busy">
              <Loader />
              <T style={[TYPE.secondary, { color: c['ink-2'] }]}>{N.pairing}</T>
            </View>
          ) : null}

          {error ? (
            <StripeCard stripe={error.update ? c.danger : c.attn} testID="pair-error">
              <View accessibilityRole="alert" style={st.gap}>
                <T style={[TYPE.cardTitle, { color: c['foreground-strong'] }]}>{error.title}</T>
                <T style={[TYPE.secondary, { color: c['ink-2'] }]}>{error.text}</T>
                {error.detail ? <T style={[TYPE.meta, { color: c['ink-3'] }]} selectable testID="pair-error-detail">{`${N.pairErrorDetails}: ${error.detail}`}</T> : null}
                {error.update ? (
                  <View style={st.updateActions}>
                    <Button variant="ghost" label={PHONE_COMPAT.copy.tryAgain} onPress={() => void run(error.update!)} disabled={busy} testID="pair-retry" />
                    <Button variant="ghost" label={PHONE_COMPAT.copy.useInSafari} onPress={() => void openInSafari(error.update!.origin)} testID="pair-safari" />
                  </View>
                ) : null}
              </View>
            </StripeCard>
          ) : null}

          {quiet || finder ? null : (
            <View style={[st.finder, { borderColor: c.hairline, backgroundColor: c.raised }]} accessibilityLabel={NS.pairHow}>
              {marks}
            </View>
          )}
        </ScrollView>
        {/* IDX-1356: with the found Mac as the screen (other ways closed), there is no bottom bar: Connect on the card is the action. */}
        {!(scanning || denied || typing || showQr) ? null : <View style={[st.actions, { borderTopColor: c.separator, backgroundColor: c.background }]} testID="pair-actions">
          {scanning || denied ? <Button size="big" label={N.cancel} onPress={() => { setScanning(false); setDenied(false); setTorch(false); }} testID="pair-scan-cancel" />
            : typing ? (
              <>
                <Button size="big" variant="primary" label={busy ? N.pairing : N.pair} onPress={submitTyped} disabled={busy || !pairTargetFromTyped(address, code)} testID="pair-submit" />
                <Button size="big" variant="quiet" label={N.scan} onPress={() => void startScan()} disabled={busy} testID="pair-scan" />
              </>
            ) : (
              <>
                {/* IDX-1356: a Mac found on this Wi-Fi has the one primary button (Connect); the QR code is the second way. */}
                <Button size="big" variant={found ? 'secondary' : 'primary'} label={N.scan} onPress={() => void startScan()} disabled={busy || finding !== null} testID="pair-scan" />
                <Button size="big" variant="quiet" label={N.typeInstead} onPress={() => setTyping(true)} testID="pair-type" />
              </>
            )}
        </View>}
      </KeyboardAvoidingView>
    </Screen>
  );
}

const STROKE = HAIRLINE * 3;
const st = StyleSheet.create({
  page: { flexGrow: 1, paddingHorizontal: SPACE.lg, paddingTop: SPACE.xl, paddingBottom: SPACE.lg, gap: SPACE.lg },
  grow: { flex: 1 },
  gap: { gap: SPACE.sm },
  steps: { gap: SPACE.md },
  step: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md },
  num: { width: SPACE.xl, height: SPACE.xl, borderRadius: SPACE.xl / 2, alignItems: 'center', justifyContent: 'center' },
  /** The viewfinder: square, rounded 20, with corner marks. It is the same frame while idle and while the camera runs. */
  finder: { aspectRatio: 1, borderWidth: HAIRLINE, borderRadius: RADIUS.bubble, overflow: 'hidden' },
  camera: { aspectRatio: 1, borderRadius: RADIUS.bubble, overflow: 'hidden', borderWidth: HAIRLINE },
  reticle: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  corner: { position: 'absolute', width: SPACE.xl, height: SPACE.xl, borderWidth: STROKE, borderRadius: SPACE.xs },
  cornerTL: { top: SPACE.lg, left: SPACE.lg, borderRightWidth: 0, borderBottomWidth: 0 },
  cornerTR: { top: SPACE.lg, right: SPACE.lg, borderLeftWidth: 0, borderBottomWidth: 0 },
  cornerBL: { bottom: SPACE.lg, left: SPACE.lg, borderRightWidth: 0, borderTopWidth: 0 },
  cornerBR: { bottom: SPACE.lg, right: SPACE.lg, borderLeftWidth: 0, borderTopWidth: 0 },
  torch: { alignSelf: 'center', minHeight: HIT, justifyContent: 'center', paddingHorizontal: SPACE.lg },
  form: { padding: SPACE.lg, gap: SPACE.xs },
  gapTop: { marginTop: SPACE.sm },
  field: { borderWidth: HAIRLINE, borderRadius: RADIUS.control, paddingHorizontal: SPACE.md, minHeight: HIT, paddingVertical: SPACE.md },
  busy: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: SPACE.sm },
  /** The primary action sits pinned at the bottom, in the thumb zone, whatever the content above does. */
  actions: { gap: SPACE.sm, paddingHorizontal: SPACE.lg, paddingBottom: SPACE.sm, paddingTop: SPACE.md, borderTopWidth: HAIRLINE },
  updateActions: { flexDirection: 'row', gap: SPACE.md, marginTop: SPACE.xs },
});
