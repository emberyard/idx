import { limitBar } from '@idx/protocol/limit-view';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Bubble, Button, CodeWell, EnterFade, GlassButton, LimitChip, Meter, NavBar, RailBlock, Row, Section, StripeCard, SubLine, T, Toast, WorkLine } from '../kit';
import { CARD_RAIL, PHONE_GRID } from '@idx/tokens';
import { WORDS } from '@idx/protocol/config';
import { SPACE, TYPE, useTheme } from '../theme';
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
      <NavBar title="Kit gallery" subtitle="Phone v2 primitives" onBack={noop} backLabel="Back" right={<GlassButton name="info" label="Details" onPress={noop} testID="g-info" />} />
      <SubLine mark="claude" text="Claude · idx" right={<LimitChip name="Week" bar={limitBar({ percent: 81 })} onPress={noop} testID="g-chip-low" />} />
      <ScrollView ref={viewport} contentContainerStyle={{ paddingBottom: SPACE.xl + insets.bottom }}>
        <Section title="Chat rows" count={4} first>
          <Row testID="g-row-1" first kind="claude" title="Crop the hero image" eyebrow="marketing-site" detail="Reading Hero.tsx" detailTone="running" age="2m" onPress={noop} />
          <Row testID="g-row-2" kind="codex" title="Fix the flaky sidebar order test on a small phone" eyebrow="idx" detail={WORDS.state.reply} detailTone="new" age="14 min" onPress={noop} />
          <Row testID="g-row-3" kind="claude" title="Clean the release branch" eyebrow="idx" detail={WORDS.state.needs} detailTone="needs" age="1 min" onPress={noop} />
          <Row testID="g-row-4" kind="claude" title="Release notes for this week" eyebrow="idx" age="1 day" pinned onPress={noop} />
        </Section>
        <View style={st.pad}>
          <RailBlock testID="g-rail"><T style={[TYPE.secondary, { color: c['ink-2'] }]}>Typecheck failed. Build passed.</T></RailBlock>
          <StripeCard stripe={c[CARD_RAIL.medium]}>
            <T style={[TYPE.cardTitle, { color: c['foreground-strong'] }]}>Install packages without the audit</T>
            <CodeWell text="npm install --no-audit --no-fund" onCopy={noop} copyLabel="Copy" />
            <View style={st.row}>
              <Button label={PHONE_WORDS.buttons.deny} onPress={noop} testID="g-deny" style={st.half} />
              <Button variant="primary" label={PHONE_WORDS.buttons.allow} onPress={noop} testID="g-allow" style={st.half} />
            </View>
          </StripeCard>
          <View style={st.row}>
            <Button variant="quiet" label="Quiet" onPress={noop} testID="g-quiet" />
            <Button label="Off" disabled onPress={noop} testID="g-dis" />
          </View>
          <View style={st.row}>
            <LimitChip name="Week" bar={limitBar({ percent: 30 })} testID="g-chip-ok" />
            <LimitChip name="Week" bar={limitBar({ reached: true })} testID="g-chip-reached" />
            <LimitChip testID="g-chip-unknown" />
          </View>
        </View>
        <Section title="Grouped" grouped footer="A footnote explains one thing, once.">
          <Row testID="g-set-1" first variant="nav" title="Usage" onPress={noop} />
          <Row testID="g-set-2" variant="selectable" selected title="Dark" onPress={noop} />
        </Section>
        <View style={st.pad}>
          <Bubble><T style={[TYPE.reading, { color: c.foreground }]}>Rewrite the footer so the links stack on a phone.</T></Bubble>
          <T style={[TYPE.reading, { color: c.foreground }]}>The footer links now stack under 600 points. Running the footer tests to check nothing else moved.</T>
          <WorkLine testID="g-work" label="Worked 1m 12s" meta="3 steps" defaultOpen>
            <T style={[TYPE.secondary, { color: c['ink-2'] }]}>Read Footer.tsx</T>
            <T style={[TYPE.secondary, { color: c['ink-2'] }]}>Edited Footer.tsx</T>
          </WorkLine>
          <WorkLine testID="g-run" label="Running pnpm test footer" meta="4m 04s" running />
          <WorkLine testID="g-files" label="Edited 2 files" meta="+10 −3" onPress={noop} />
          <Meter bar={limitBar({ percent: 58 })} label="5-hour" />
          <Meter bar={limitBar({ percent: 14 })} label="Weekly" />
        </View>
        <View style={st.pad}>
          <EnterFade animate={false}><T style={[TYPE.meta, { color: c['ink-3'] }]}>New rows and streamed text rise in over 200 ms.</T></EnterFade>
          <Composer value="" onChangeText={noop} placeholder="Message" onSend={noop} sendEnabled={false} sendLabel={PHONE_REMOTE.app.send} optionsLabel="Options" options={[]} />
        </View>
        <Toast note="Allowed. Sending in 4 s" actionLabel={PHONE_WORDS.buttons.undo} onAction={noop} testID="g-toast" />
      </ScrollView>
    </Screen>
  );
}

const st = StyleSheet.create({
  pad: { paddingHorizontal: PHONE_GRID.text, paddingTop: SPACE.xl, gap: SPACE.lg },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: SPACE.sm },
  half: { flex: 1 },
});
