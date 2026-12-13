import { SPEND_ALERTS } from '@idx/protocol/config-spend';
import { type Choice, SegmentedRow, TextRow } from './row';

type Action = (typeof SPEND_ALERTS.actions)[number];
const amount = (v: string): string | null => (v.trim() === '' || (/^\d+(\.\d{1,2})?$/.test(v.trim()) && Number(v) <= SPEND_ALERTS.maxUsd) ? null : SPEND_ALERTS.copy.invalid(SPEND_ALERTS.maxUsd));

/** Dollars with cents, kept as text in the box. Empty = the default (nothing stored); the stored value is the number. */
const dollars = (def: number) => ({
  read: (raw: unknown): string => (typeof raw === 'number' ? String(raw) : ''),
  write: (v: string): number | undefined => (v.trim() === '' || Number(v) === def ? undefined : Number(v)),
  default: '',
});
const DAY = dollars(SPEND_ALERTS.defaults.dayUsd);
const MONTH = dollars(SPEND_ALERTS.defaults.monthUsd);
const CHAT = dollars(SPEND_ALERTS.defaults.chatUsd);

/** Settings ▸ Notifications, ticket 1680: the daily and monthly dollar lines are two of the seven rows; the per-chat line and the action at the monthly limit are in Advanced. 0 turns a line off. */
export function SpendDayMonthRows() {
  const C = SPEND_ALERTS.copy;
  return (
    <>
      <TextRow short prefix="$" k="spendAlerts.dayUsd" enc={DAY} validate={amount} placeholder={String(SPEND_ALERTS.defaults.dayUsd)} more={C.settingsNote} />
      <TextRow short prefix="$" k="spendAlerts.monthUsd" enc={MONTH} validate={amount} placeholder={String(SPEND_ALERTS.defaults.monthUsd)} />
    </>
  );
}

export function SpendLimitRows() {
  const C = SPEND_ALERTS.copy;
  const actions: readonly Choice<Action>[] = SPEND_ALERTS.actions.map((v) => ({ value: v, label: C.actionOptions[v] }));
  return (
    <>
      <TextRow short prefix="$" k="spendAlerts.chatUsd" enc={CHAT} validate={amount} placeholder={String(SPEND_ALERTS.defaults.chatUsd)} more={C.chatHelp} />
      <SegmentedRow<Action> k="spendAlerts.atMonthLimit" options={actions} more={C.actionHelp} />
    </>
  );
}

/** Both groups together (the old section). */
export function SpendRows() {
  return <><SpendDayMonthRows /><SpendLimitRows /></>;
}
