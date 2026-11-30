import { limitBar } from '@idx/protocol/limit-view';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BarIcon, Bubble, Button, CodeWell, EnterFade, FloatingAction, FLOATING_CLEARANCE, JumpButton, Meter, NavBar, Row, RiskLine, Section, StepRow, StripeCard, T, Toast, WorkLine } from '../kit';
import { HIT, SPACE, TYPE, useTheme } from '../theme';
import { Screen } from '../ui';
import { Composer } from '../chat/Composer';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { useProbe } from '../probe';

/**
 * Pictures only (the `gallery` scene): every phone v2 primitive on one page, dark and light, so a change to the kit is judged in one picture.
 * Words are made up and never shipped in a normal build (src/shots.tsx is compiled in only for pictures).
 */
export function Gallery() {
  const viewport = useProbe('viewport', 'gallery-list', 'gallery');
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const noop = () => undefined;
  return (
    <Screen testID="screen-gallery" edges={['top', 'left', 'right']}>
      <NavBar title="Kit gallery" subtitle="Phone v2 primitives" onBack={noop} backLabel="Back" right={<BarIcon name="info" label="Details" onPress={noop} testID="g-info" />} />
      <ScrollView ref={viewport} contentContainerStyle={{ paddingBottom: FLOATING_CLEARANCE + insets.bottom }}>
        <Section title="Plain rows" count={2} first>
          <Row testID="g-row-1" first kind="claude" title="Crop the hero image" eyebrow="marketing-site" detail="Reading Hero.tsx" detailTone="running" age="2m" onPress={noop} />
          <Row testID="g-row-2" kind="codex" title="Fix the flaky sidebar order test" eyebrow="idx" detail={PHONE_REMOTE.app.newReply} detailTone="new" age="14m" strong onPress={noop} />
        </Section>
        <Section title="Grouped" grouped footer="A footnote explains one thing, once.">
          <Row testID="g-set-1" first variant="nav" title="Usage" onPress={noop} />
          <Row testID="g-set-2" variant="selectable" selected title="Dark" onPress={noop} />
        </Section>
        <View style={st.pad}>
          <Bubble><T style={[TYPE.reading, { color: c.foreground }]}>Rewrite the footer so the links stack on a phone.</T></Bubble>
          <T style={[TYPE.reading, { color: c.foreground }]}>The footer links now stack under 600 points. Running the footer tests to check nothing else moved.</T>
          <WorkLine testID="g-work" label="Worked 1m 12s" meta="3 steps" defaultOpen>
            <StepRow label="Read Footer.tsx" detail="src/components/footer/Footer.tsx" />
            <StepRow label="Edited Footer.tsx" detail="+6 −2" />
          </WorkLine>
          <WorkLine testID="g-run" label="Running pnpm test footer" meta="4m 04s" running />
          <WorkLine testID="g-files" label="Edited 2 files" meta="+10 −3" onPress={noop} />
          <StripeCard stripe={c.attn}>
            <RiskLine word="Needs care" color={c['attn-text']} facts="Claude · idx" />
            <T style={[TYPE.cardTitle, { color: c['foreground-strong'] }]}>Install packages without the audit</T>
            <CodeWell text="npm install --no-audit --no-fund" onCopy={noop} copyLabel="Copy" />
            <View style={st.row}>
              <Button label={PHONE_WORDS.buttons.deny} onPress={noop} testID="g-deny" style={st.half} />
              <Button variant="primary" label={PHONE_WORDS.buttons.allow} onPress={noop} testID="g-allow" style={st.half} />
            </View>
          </StripeCard>
          <View style={st.row}>
            <Button variant="quiet" label="Quiet" onPress={noop} testID="g-quiet" />
            <Button variant="primary" label="Disabled" disabled onPress={noop} testID="g-dis" />
          </View>
          <Meter bar={limitBar({ percent: 58 })} label="5-hour" />
          <Meter bar={limitBar({ percent: 14 })} label="Weekly" />
        </View>
        <View style={st.pad}>
          <EnterFade animate={false}><T style={[TYPE.meta, { color: c['ink-3'] }]}>New rows and streamed text rise in over 200 ms.</T></EnterFade>
          <Composer value="" onChangeText={noop} placeholder="Message" onSend={noop} sendEnabled={false} sendLabel={PHONE_REMOTE.app.send} working={false} onStop={noop} optionsLabel="Options" onOptions={noop}
            chips={[{ label: 'Opus 5.5', a11y: 'Model: Opus 5.5', testID: 'g-chip-model', mark: 'claude', onPress: noop }, { label: 'Ask first', a11y: 'Mode: Ask first', testID: 'g-chip-mode', onPress: noop }]} />
        </View>
        <Toast note="Allowed. Sending in 4 s" actionLabel={PHONE_WORDS.buttons.undo} onAction={noop} testID="g-toast" />
      </ScrollView>
      <JumpButton visible label="Jump to latest" onPress={noop} bottom={insets.bottom + SPACE.md + HIT + SPACE.md} testID="g-jump" />
      <FloatingAction label="New chat" icon="compose" onPress={noop} testID="g-fab" bottom={insets.bottom + SPACE.md} />
    </Screen>
  );
}

const st = StyleSheet.create({
  pad: { paddingHorizontal: SPACE.lg, paddingTop: SPACE.xl, gap: SPACE.lg },
  row: { flexDirection: 'row', gap: SPACE.sm },
  half: { flex: 1 },
});
