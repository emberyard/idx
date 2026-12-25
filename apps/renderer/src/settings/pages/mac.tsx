import { SCHEDULES } from '@idx/protocol/config-schedules';
import { CHAT_PROCESSES, KEEP_AWAKE, UNITS, type KeepAwakeMode } from '#config';
import { LEAD } from '@idx/protocol/config-lead';
import { RUN_WATCH } from '@idx/protocol/config-run-watch';
import { useActions } from '../../store/context';
import { Button } from '../../ui';
import { RunningNow } from '../RunningNow';
import { type Choice, NumberRow, Section, Sections, SettingRow, SelectRow, SwitchRow, useHomeValue } from '../row';
import { numberAsText } from './models';

const AWAKE: readonly Choice<KeepAwakeMode>[] = KEEP_AWAKE.modes.map((m) => ({ value: m, label: KEEP_AWAKE.copy.modeLabels[m] }));
const idleLabel = (m: number): string => (m === CHAT_PROCESSES.idleStopAutomatic ? 'Automatic' : m === 0 ? 'Never' : m < UNITS.minutesPerHour ? `${m} min` : `${m / UNITS.minutesPerHour} h`);

/** Stored -1 = Automatic (follows free memory), 0 = Never, else minutes. A stored value that is not in the list still shows. */
function IdleStopRow() {
  const stored = useHomeValue<number>('chatIdleStopMinutes').value;
  const all = [CHAT_PROCESSES.idleStopAutomatic, ...CHAT_PROCESSES.idleStopMinutesChoices];
  const ids = typeof stored === 'number' && !all.includes(stored) ? [...all, stored] : all;
  return <SelectRow k="chatIdleStopMinutes" enc={numberAsText(CHAT_PROCESSES.idleStopAutomatic)} options={ids.map((m) => ({ value: String(m), label: idleLabel(m) }))} />;
}

/** This Mac (ticket 1928): how many agents may run, when idle ones stop, staying awake, and what runs now with a Stop on each. */
export function Mac() {
  const actions = useActions();
  return (
    <Sections>
      <Section name="Limits">
        <NumberRow k="workersAtOnce" min={LEAD.capMin} max={LEAD.capMax} />
        <SwitchRow k="tellLeadAboutWorkers" />
        <IdleStopRow />
        <SelectRow<KeepAwakeMode> k="keepAwake" options={AWAKE} more={KEEP_AWAKE.copy.help} />
      </Section>
      <Section name={CHAT_PROCESSES.section} bare><RunningNow /></Section>
      {/* The programs those chats left running (servers, watchers) have their own page. */}
      <Section name={RUN_WATCH.view.copy.title} heading={false}>
        <SettingRow label={RUN_WATCH.view.copy.title} help="The programs chats left running, each with a Stop.">
          <Button size="sm" variant="secondary" onClick={() => actions.openRunning()}>Open</Button>
        </SettingRow>
        {/* ticket 2006: the other page with no door of its own (it was a button on Usage and Command K). */}
        <SettingRow label={SCHEDULES.copy.title} help={SCHEDULES.copy.subtitle}>
          <Button size="sm" variant="secondary" aria-label={`Open ${SCHEDULES.copy.title}`} onClick={() => actions.openScheduled()}>Open</Button>
        </SettingRow>
      </Section>
    </Sections>
  );
}
