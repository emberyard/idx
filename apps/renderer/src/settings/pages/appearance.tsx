import { CHAT_LIST, CHAT_WIDTH, CHAT_WIDTH_IDS, CLI_MARK, DETAIL_LEVEL, DETAIL_LEVEL_IDS, DISPLAY, DISPLAY_SIZE_IDS, keysFor, SETTING_HOMES, type AgentChoice, type DisplaySizeId } from '#config';
import { preload } from '../../host/preload';
import { CliMark } from '../../ui/CliMark';
import { formatShortcut } from '../../lib/format';
import { usePrefs } from '../../theme/prefs';
import { Segmented } from '../../ui';
import { type Choice, ActionRow, AdvancedFold, NULL_IS_ON, NumberRow, Section, Sections, SegmentedRow, SelectRow, SettingRow, SwitchRow, useHomeValue } from '../row';
import { advancedCount } from './count';

/**
 * Appearance, fully converted to the row components: the reference page for lanes L1 and L2 (every control kind but the danger action, a key row and a
 * list sits here or on Keyboard). Colour scheme · Size · CLI marks · Chat · Chat list · Window, then one closed Advanced fold: Replies · Sidebar sections.
 */
const THEME: readonly Choice<'system' | 'light' | 'dark'>[] = [{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }];

const SIZES: readonly Choice<DisplaySizeId>[] = DISPLAY_SIZE_IDS.map((id) => ({ value: id, label: DISPLAY.labels[id] }));
const WIDTHS: readonly Choice<(typeof CHAT_WIDTH_IDS)[number]>[] = CHAT_WIDTH_IDS.map((id) => ({ value: id, label: CHAT_WIDTH.labels[id] }));
const DETAILS: readonly Choice<(typeof DETAIL_LEVEL_IDS)[number]>[] = DETAIL_LEVEL_IDS.map((id) => ({ value: id, label: DETAIL_LEVEL.labels[id] }));
const ORDERS: readonly Choice<'recent' | 'created'>[] = CHAT_LIST.settingsSorts.map((id) => ({ value: id, label: CHAT_LIST.copy.orderChoices[id] }));

const MARK_COLOUR = { read: (raw: unknown) => (raw === false ? 'mono' : 'colour') as 'mono' | 'colour', write: (v: 'mono' | 'colour') => (v === 'mono' ? false : null), default: 'colour' as const };
const PER_PROJECT = { read: (raw: unknown) => (typeof raw === 'number' ? raw : null), write: (v: number | null) => v, default: null };
const ORDER = { read: (raw: unknown) => (raw === 'created' ? 'created' : CHAT_LIST.defaultSort) as 'recent' | 'created', write: (v: 'recent' | 'created') => (v === CHAT_LIST.defaultSort ? null : v), default: CHAT_LIST.defaultSort as 'recent' | 'created' };

/** The size this window chose for itself (⌘+ / ⌘−), said under Display size with the way back. */
function WindowSize() {
  const byWindow = usePrefs((p) => p.displaySizeByWindow);
  const update = usePrefs((p) => p.update);
  const windowId = preload().windowId;
  const own = byWindow[windowId];
  if (!own || own === 'auto') return null;
  const keys = `${formatShortcut(keysFor('view.zoomIn'))} / ${formatShortcut(keysFor('view.zoomOut'))}`;
  const clearOwn = () => { const rest = { ...byWindow }; delete rest[windowId]; update({ displaySizeByWindow: rest }); };
  return <ActionRow k="displaySizeByWindow" help={DISPLAY.copy.windowOwn(DISPLAY.labels[own], keys)} action={DISPLAY.copy.useEverywhere} onClick={clearOwn} />;
}

/** Which CLI marks look like, beside the choice (colour only where it reaches 3:1; the words always name the CLI). */
function CliMarkColour() {
  const m = useHomeValue<'mono' | 'colour'>('cliMarkColour', MARK_COLOUR);
  const C = CLI_MARK.copy;
  return (
    <SettingRow k="cliMarkColour" changed={m.changed} defaultLabel={C.colour} onReset={() => m.reset()}>
      <span data-cli-mark-preview className="flex items-center gap-2.5">
        {(Object.keys(CLI_MARK.marks) as AgentChoice[]).map((a) => <CliMark key={a} agent={a} always surface="panel" className="[&>svg]:size-4" />)}
      </span>
      <Segmented label={C.section} value={m.value} onValueChange={(v) => m.set(v)} options={[{ value: 'mono', label: C.mono }, { value: 'colour', label: C.colour }]} />
    </SettingRow>
  );
}

export function Appearance() {
  return (
    <Sections>
      <Section name="Colour scheme" heading={false}>
        <SegmentedRow<'system' | 'light' | 'dark'> k="theme" label="Theme" options={THEME} />
      </Section>
      <Section name="Size">
        <SelectRow<DisplaySizeId> k="displaySize" options={SIZES} />
        <WindowSize />
      </Section>
      <Section name="Agent marks">
        <CliMarkColour />
      </Section>
      <Section name="Chat">
        <SelectRow k="chatWidth" options={WIDTHS} />
        <SegmentedRow k="detailLevel" options={DETAILS} />
        <SwitchRow k="chatHeaderLabels" enc={NULL_IS_ON} />
      </Section>
      <Section name="Chat list">
        <SwitchRow k="rowLine" enc={NULL_IS_ON} />
        <SwitchRow k="showRowModel" enc={NULL_IS_ON} />
        <SwitchRow k="sidebarItems.rowAge" />
        <SwitchRow k="sidebarItems.modeBadge" />
        <SwitchRow k="sidebarItems.cliMark" />
        <SwitchRow k="sidebarItems.emptyChats" />
        <SwitchRow k="sidebarItems.chatsSection" />
        <SwitchRow k="sidebarItems.projectsSection" />
        <NumberRow k="chatListPerProject" enc={PER_PROJECT} unit="chats" min={CHAT_LIST.limits.perProject.min} max={CHAT_LIST.limits.perProject.max} placeholder={String(CHAT_LIST.perProject)} />
        <NumberRow k="chatsSectionShown" enc={PER_PROJECT} unit="chats" min={CHAT_LIST.limits.chatsSection.min} max={CHAT_LIST.limits.chatsSection.max} placeholder={String(CHAT_LIST.chatsSection.shown)} />
        <NumberRow k="chatIdleHideHours" enc={PER_PROJECT} unit={CHAT_LIST.copy.idleHideUnit} min={CHAT_LIST.limits.idleHideHours.min} max={CHAT_LIST.limits.idleHideHours.max} placeholder={String(CHAT_LIST.idleHideHours)} />
        <NumberRow k="projectQuietDays" enc={PER_PROJECT} unit={CHAT_LIST.copy.quietUnit} min={CHAT_LIST.limits.projectQuietDays.min} max={CHAT_LIST.limits.projectQuietDays.max} placeholder={String(CHAT_LIST.projectQuietDays)} />
        <SegmentedRow<'recent' | 'created'> k="chatOrder" enc={ORDER} options={ORDERS} />
      </Section>
      <Section name="Window">
        <SwitchRow k="chatColumns" />
      </Section>
      <AdvancedFold count={advancedCount('appearance')}>
        <Section name="Replies">
          <SwitchRow k="openBackgroundReplies" />
          <SwitchRow k="showLongAnswersInFull" />
        </Section>
      </AdvancedFold>
    </Sections>
  );
}
