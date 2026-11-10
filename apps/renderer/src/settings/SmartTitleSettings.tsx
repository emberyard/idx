import { SMART_TITLES, type SmartTitleEngine } from '@idx/protocol/config';
import { type Choice, SegmentedRow } from './row';

const C = SMART_TITLES.copy;
const ENGINES: readonly Choice<SmartTitleEngine>[] = [{ value: 'off', label: C.off }, { value: 'local', label: C.local }, { value: 'gemini', label: C.gemini }];

/** Settings > General > Chats. Off until chosen. The caps and the price note sit behind More. */
export function SmartTitleRow() {
  return <SegmentedRow<SmartTitleEngine> k="smartTitles" options={ENGINES} more={`${C.settingsHelp} ${C.caps(SMART_TITLES.dailyCap)} ${C.costNote(SMART_TITLES.usdInPerMillion, SMART_TITLES.usdOutPerMillion, SMART_TITLES.typicalInTokens, SMART_TITLES.typicalOutTokens)}`} />;
}
