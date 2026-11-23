import { useEffect, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { PHONE_FIND, formatFindCode } from '@idx/protocol/config-phone-find';
import { SPACE, TYPE, useTheme } from '../theme';
import { Button, Grouped, Loader, Row, StripeCard, T } from '../kit';
import type { FinderState, FoundMac, MacFinder } from './finder';

const C = PHONE_FIND.copy;
/** With nothing found after this long, the quiet "no Mac found" line replaces "looking". */
export const NONE_FOUND_MS = 4000;

export type Nearby = { macs: FoundMac[]; state: 'searching' | 'none' | 'denied' | 'failed' | 'found' };

/** IDX-1356: browses while mounted (the pairing screen is shown) and lists the Macs found on this Wi-Fi. */
export function useNearby(finder: MacFinder | null): Nearby {
  const [macs, setMacs] = useState<FoundMac[]>([]);
  const [state, setState] = useState<FinderState | null>(null);
  const [waited, setWaited] = useState(false);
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
  if (macs.length) return { macs, state: 'found' };
  if (state === 'failed') return { macs, state: 'failed' };
  return { macs, state: waited ? 'none' : 'searching' };
}

/** "On this Wi-Fi": one row per Mac with Connect, or a quiet line, or (Local Network off) the way to turn it on. */
export function FindSection({ nearby, connecting, error, onConnect }: {
  nearby: Nearby; connecting: string | null; error: string | null; onConnect: (mac: FoundMac) => void;
}) {
  const { c } = useTheme();
  return (
    <View style={st.gap} testID="find-section">
      <T style={[TYPE.section, { color: c['ink-2'] }]} accessibilityRole="header">{C.sectionTitle}</T>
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
        <Grouped testID="find-list">
          {nearby.macs.map((m, i) => (
            <Row key={m.key} variant="setting" icon="desktop" first={i === 0} title={m.name} testID={`find-row-${m.id}`}
              accessory={connecting === m.key ? <Loader testID="find-resolving" />
                : <Button label={C.connect} variant="primary" onPress={() => onConnect(m)} disabled={connecting !== null} testID={`find-connect-${m.id}`} accessibilityLabel={`${C.connect} ${m.name}`} />} />
          ))}
        </Grouped>
      ) : (
        <T style={[TYPE.secondary, { color: c['ink-3'] }]} testID={nearby.state === 'searching' ? 'find-searching' : 'find-none'}>
          {nearby.state === 'searching' ? C.searching : C.noneFound}
        </T>
      )}
      {error ? (
        <StripeCard stripe={c.attn} testID="find-error">
          <View accessibilityRole="alert"><T style={[TYPE.secondary, { color: c['ink-2'] }]}>{error}</T></View>
        </StripeCard>
      ) : null}
    </View>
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
  gap: { gap: SPACE.sm },
  actions: { flexDirection: 'row', gap: SPACE.md, marginTop: SPACE.xs },
  code: { gap: SPACE.lg },
  digits: { letterSpacing: SPACE.xs, paddingVertical: SPACE.lg, textAlign: 'center' },
  waiting: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
});
