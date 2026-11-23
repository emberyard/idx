import { useEffect, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { PHONE_FIND, findPairingOn, formatFindCode } from '@idx/protocol/config-phone-find';
import { HAIRLINE, HIT, MAX_SCALE, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { Button, Card, Chevron, Icon, Loader, Press, StripeCard, T } from '../kit';
import type { FinderState, FoundMac, MacFinder } from './finder';

const C = PHONE_FIND.copy;
/** With nothing found after this long, one line of help joins "looking". */
export const NONE_FOUND_MS = 4000;

export type Nearby = { macs: FoundMac[]; state: 'searching' | 'none' | 'denied' | 'failed' | 'found' };

/** IDX-1356: browses while mounted (the pairing screen is shown) and lists the Macs found on this Wi-Fi. `waited`: pictures only. */
export function useNearby(finder: MacFinder | null, waited0 = false): Nearby {
  const [macs, setMacs] = useState<FoundMac[]>([]);
  const [state, setState] = useState<FinderState | null>(null);
  const [waited, setWaited] = useState(waited0);
  useEffect(() => {
    if (!finder) return undefined;
    const t = setTimeout(() => setWaited(true), NONE_FOUND_MS);
    const stop = finder.browse({
      found: (m) => setMacs((xs) => [...xs.filter((x) => x.key !== m.key), m].sort((a, b) => a.name.localeCompare(b.name))),
      lost: (key) => setMacs((xs) => xs.filter((x) => x.key !== key)),
      state: setState,
    });
    return () => { clearTimeout(t); stop(); };
  }, [finder]);
  if (state === 'denied') return { macs: [], state: 'denied' };
  // R6-1: one card per Mac id. Two adverts with the same id (one may be a fake with a look-alike name) are one card, and that card can
  // only open the QR scanner (or, for a Mac this phone is paired with, reconnect through its own sealed link).
  const one = macs.filter((m, i) => macs.findIndex((x) => x.id === m.id) === i);
  if (one.length) return { macs: one, state: 'found' };
  if (state === 'failed') return { macs, state: 'failed' };
  return { macs, state: waited ? 'none' : 'searching' };
}

/**
 * The Mac found on this Wi-Fi is the screen: one card per Mac with its name and Connect (the one primary action). Before one is found,
 * a quiet "looking" line (with one line of help after a few seconds); with Local Network off, the way to turn it on.
 */
export function FindSection({ nearby, connecting, error, onConnect, onScan, qrOnly, paired }: {
  nearby: Nearby; connecting: string | null; error: string | null; onConnect: (mac: FoundMac) => void;
  /** Opens the QR scanner (a Mac that pairs new phones by QR, the default). */
  onScan?: () => void;
  /** Macs that answered "pair by QR" to a Connect (their advert may be older). */
  qrOnly?: ReadonlySet<string>;
  /** Find ids of Macs this phone holds a sealed pairing with: nothing to do, it reconnects by itself. */
  paired?: ReadonlySet<string>;
}) {
  const { c } = useTheme();
  return (
    <View style={st.section} testID="find-section">
      {nearby.state === 'denied' ? (
        <StripeCard stripe={c.attn} testID="find-denied">
          <View style={st.gap}>
            <T style={[TYPE.secondary, { color: c['ink-2'] }]}>{C.denied}</T>
            <View style={st.actions}>
              <Button variant="ghost" label={C.openSettings} onPress={() => void Linking.openSettings()} testID="find-open-settings" />
            </View>
          </View>
        </StripeCard>
      ) : nearby.macs.length ? (
        <View style={st.gap} testID="find-list">
          {nearby.macs.map((m) => (
            <Card variant="raised" key={m.key} testID={`find-row-${m.id}`}>
              <View style={st.card}>
                <View style={st.who}>
                  <View style={[st.tile, { backgroundColor: c.fill }]}><Icon name="desktop" color={c['foreground-strong']} size={SPACE.xl} /></View>
                  <View style={st.grow}>
                    <T style={[TYPE.title, { color: c['foreground-strong'] }]} numberOfLines={2} maxFontSizeMultiplier={MAX_SCALE}>{m.name}</T>
                    <T style={[TYPE.secondary, { color: c['ink-2'] }]}>{C.sectionTitle}</T>
                  </View>
                </View>
                {/* A new phone pairs by QR (R6-1: the advert's pair key is ignored unless find pairing ships). A paired Mac reconnects. */}
                {paired?.has(m.id) ? (
                  <T style={[TYPE.secondary, { color: c['ink-2'] }]} testID={`find-paired-${m.id}`}>{C.pairedLine}</T>
                ) : !findPairingOn() || m.pair !== true || qrOnly?.has(m.key) ? (
                  <View style={st.gap}>
                    <T style={[TYPE.secondary, { color: c['ink-2'] }]} testID={`find-qr-line-${m.id}`}>{C.qrLine}</T>
                    <Button size="big" label={C.scanQr} variant="primary" onPress={() => onScan?.()} disabled={connecting !== null} testID={`find-scan-${m.id}`} accessibilityLabel={`${C.scanQr} (${m.name})`} />
                  </View>
                ) : connecting === m.key ? (
                  <View style={st.resolving}><Loader testID="find-resolving" /></View>
                ) : (
                  <Button size="big" label={C.connect} variant="primary" onPress={() => onConnect(m)} disabled={connecting !== null} testID={`find-connect-${m.id}`} accessibilityLabel={`${C.connect} ${m.name}`} />
                )}
              </View>
            </Card>
          ))}
        </View>
      ) : nearby.state === 'failed' ? (
        <T style={[TYPE.secondary, { color: c['ink-2'] }]} testID="find-none">{C.noneFound}</T>
      ) : (
        <View style={st.gap} accessibilityLiveRegion="polite">
          <View style={st.looking}>
            <Loader size="tiny" />
            <T style={[TYPE.body, st.grow, { color: c['foreground-strong'] }]} testID="find-searching">{C.searching}</T>
          </View>
          {/* IDX-1362: nothing found for a few seconds: the real causes, most likely first. */}
          {nearby.state === 'none' ? (
            <View testID="find-help" style={st.gap}>
              <T style={[TYPE.secondary, { color: c['ink-2'] }]}>{C.searchingCausesTitle}</T>
              {C.searchingCauses.map((line, i) => <T key={line} style={[TYPE.secondary, { color: c['ink-2'] }]} testID={`find-help-${i + 1}`}>{`${i + 1}. ${line}`}</T>)}
            </View>
          ) : null}
        </View>
      )}
      {error ? (
        <StripeCard stripe={c.attn} testID="find-error">
          <View accessibilityRole="alert"><T style={[TYPE.secondary, { color: c['ink-2'] }]}>{error}</T></View>
        </StripeCard>
      ) : null}
    </View>
  );
}

/** "Other ways to pair": one quiet row that opens the QR and typed ways under it (and closes them again). */
export function OtherWays({ open, onPress }: { open: boolean; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Press onPress={onPress} testID="pair-other-ways" label={C.otherWays} state={{ expanded: open }} style={[st.other, { borderTopColor: c.separator }]}>
      <T style={[TYPE.body, st.grow, { color: c.link }]}>{C.otherWays}</T>
      <Chevron color={c['subtle-foreground']} dir={open ? 'up' : 'down'} size={SPACE.md} />
    </Press>
  );
}

/** The code screen: the number to compare with the Mac's prompt, big, in two groups of three. */
export function FindCode({ mac, code }: { mac: string; code: string }) {
  const { c } = useTheme();
  return (
    <View style={st.code} testID="find-code-screen">
      <T style={[TYPE.largeTitle, { color: c['foreground-strong'] }]} accessibilityRole="header">{C.codeTitle}</T>
      <T style={[TYPE.largeTitle, TYPE.num, st.digits, { color: c['foreground-strong'] }]} testID="find-code"
        accessibilityLabel={code.split('').join(' ')}>{formatFindCode(code)}</T>
      <T style={[TYPE.body, { color: c['ink-2'] }]}>{C.codeBody(mac)}</T>
      <View style={st.waiting}>
        <Loader />
        <T style={[TYPE.secondary, { color: c['ink-2'] }]}>{C.codeWaiting}</T>
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  section: { gap: SPACE.md },
  gap: { gap: SPACE.sm },
  grow: { flex: 1 },
  card: { gap: SPACE.lg },
  who: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md },
  tile: { width: SPACE.xl * 2, height: SPACE.xl * 2, borderRadius: RADIUS.control, alignItems: 'center', justifyContent: 'center' },
  resolving: { minHeight: HIT, alignItems: 'center', justifyContent: 'center' },
  looking: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  other: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: HIT, borderTopWidth: HAIRLINE, paddingTop: SPACE.xs },
  actions: { flexDirection: 'row', gap: SPACE.md, marginTop: SPACE.xs },
  code: { gap: SPACE.lg },
  digits: { letterSpacing: SPACE.xs, paddingVertical: SPACE.lg, textAlign: 'center' },
  waiting: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
});
