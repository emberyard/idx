import { CHAT_LIST, CHAT_WIDTH, CHAT_WIDTH_IDS, CLI_MARK, DETAIL_LEVEL, DETAIL_LEVEL_IDS, DISPLAY, DISPLAY_SIZE_IDS, keysFor, SETTING_HOMES, type AgentChoice, type DisplaySizeId } from '#config';
import { preload } from '../../host/preload';
import { cn } from '../../lib/cn';
import { CliMark } from '../../ui/CliMark';
import { formatShortcut } from '../../lib/format';
import { isDefaultLayout, resetSidebarLayout } from '../../sidebar/layout';
import { usePrefs } from '../../theme/prefs';
import { Radio, RadioGroup, Segmented } from '../../ui';
import { type Choice, ActionRow, AdvancedFold, NULL_IS_ON, NumberRow, Section, Sections, SegmentedRow, SelectRow, SettingRow, SwitchRow, useHomeValue } from '../row';
import { advancedCount } from './count';

/**
 * Appearance, fully converted to the row components: the reference page for lanes L1 and L2 (every control kind but the danger action, a key row and a
 * list sits here or on Keyboard). Colour scheme · Size · CLI marks · Chat · Chat list · Window, then one closed Advanced fold: Replies · Sidebar sections.
 */
const THEME: readonly Choice<'system' | 'light' | 'dark'>[] = [{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }];

/** Change 25: a swatch picture of sidebar, canvas and composer. The words stay on the segmented control. */
function ThemePreview({ theme, split = false }: { theme: 'light' | 'dark'; split?: boolean }) {
  return (
    <span data-theme={theme} className={cn('flex h-swatch-h overflow-hidden bg-background', split ? 'w-1/2' : 'w-swatch rounded-lg')}>
      <span className="h-full w-9 shrink-0 bg-sidebar" />
      <span className="flex min-w-0 flex-1 flex-col justify-end p-1.5">
        <span className="h-3 w-full rounded-sm bg-message" />
      </span>
    </span>
  );
}

function ThemeSwatches() {
  const m = useHomeValue<'system' | 'light' | 'dark'>('theme');
  return (
    <RadioGroup label="Theme preview" orientation="horizontal">
      {THEME.map((t) => (
        <Radio key={t.value} value={t.value} checked={m.value === t.value} onChange={() => m.set(t.value)} className="w-auto shrink-0 bg-transparent px-1 py-1 has-checked:bg-transparent">
          <span data-theme-swatch={t.value} className="flex flex-col items-start gap-1">
            {t.value === 'system' ? (
              <span className="flex h-swatch-h w-swatch overflow-hidden rounded-lg">
                <ThemePreview theme="light" split />
                <ThemePreview theme="dark" split />
              </span>
            ) : <ThemePreview theme={t.value} />}
            <span className="type-caption text-muted-foreground">{t.label}</span>
          </span>
        </Radio>
      ))}
    </RadioGroup>
  );
}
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

function useSidebarMenu() {
  const atDefault = usePrefs((p) => isDefaultLayout(p));
  const label = SETTING_HOMES['action:resetSidebar'] && SETTING_HOMES['action:resetSidebar'].kind === 'setting' ? SETTING_HOMES['action:resetSidebar'].label : 'Reset sidebar';
  return [{ kind: 'item' as const, id: 'reset-sidebar', label, disabled: atDefault, onSelect: resetSidebarLayout }];
}

export function Appearance() {
  const sidebarMenu = useSidebarMenu();
  return (
    <Sections>
      <Section name="Colour scheme">
        <ThemeSwatches />
        <SegmentedRow<'system' | 'light' | 'dark'> k="theme" label="Theme" options={THEME} />
      </Section>
      <Section name="Size">
        <SelectRow<DisplaySizeId> k="displaySize" options={SIZES} />
        <WindowSize />
      </Section>
      <Section name="CLI marks">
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
        <SwitchRow k="sidebarItems.modeBadge" />
        <SwitchRow k="sidebarItems.cliMark" />
        <NumberRow k="chatListPerProject" enc={PER_PROJECT} unit="chats" min={CHAT_LIST.limits.perProject.min} max={CHAT_LIST.limits.perProject.max} placeholder={String(CHAT_LIST.perProject)} />
        <SegmentedRow<'recent' | 'created'> k="chatOrder" enc={ORDER} options={ORDERS} />
      </Section>
      <Section name="Window">
        <SwitchRow k="chatColumns" />
        <SwitchRow k="showProjectTabs" />
      </Section>
      <AdvancedFold count={advancedCount('appearance')}>
        <Section name="Replies">
          <SwitchRow k="openBackgroundReplies" />
          <SwitchRow k="showLongAnswersInFull" />
        </Section>
        <Section name="Sidebar sections" menu={sidebarMenu} menuKey="action:resetSidebar">
          <SwitchRow k="sidebarItems.chats" />
          <SwitchRow k="sidebarItems.openProjects" />
        </Section>
      </AdvancedFold>
    </Sections>
  );
}
