import { useEffect, useState } from 'react';
import { SMART_TITLES, type SmartTitleEngine } from '@idx/protocol/config';
import { useClient } from '../store/context';
import { Button } from '../ui/Button';
import { type Choice, type Encoding, SegmentedRow, SelectRow, useHomeValue } from './row';

const C = SMART_TITLES.copy;
const ENGINES: readonly Choice<SmartTitleEngine>[] = [{ value: 'off', label: C.off }, { value: 'claude', label: C.claude }, { value: 'local', label: C.local }, { value: 'gemini', label: C.gemini }];
/** The row's value is the model name; the empty text is Automatic (stored as null). */
const MODEL: Encoding<string> = { read: (raw) => (typeof raw === 'string' ? raw : ''), write: (v) => (v === '' ? null : v), default: '' };

interface Seen { reachable: boolean; models: Array<{ name: string }> }

/** what Ollama has installed, asked once when the row shows (a GET to the loopback address; nothing is pulled). Null until it answers. */
function useInstalledModels(enabled: boolean): Seen | null {
  const client = useClient();
  const [seen, setSeen] = useState<Seen | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    client.call('session.smartModels', {}).then((r) => { if (live) setSeen(r && Array.isArray(r.models) ? r : { reachable: false, models: [] }); }, () => { if (live) setSeen({ reachable: false, models: [] }); });
    return () => { live = false; };
  }, [client, enabled]);
  return seen;
}

/** The one plain line when the Local engine has nothing to use; null when it is fine (or not known yet). */
function problemOf(seen: Seen | null, chosen: string): string | null {
  if (!seen) return null;
  if (!seen.reachable) return C.noOllama;
  if (seen.models.length === 0) return C.noLocalModel;
  return chosen !== '' && !seen.models.some((m) => m.name === chosen) ? C.chosenGone(chosen) : null;
}

/** Settings > General > Chats. The caps and the price note sit behind More. With the Local engine and no usable model, the row's help line says so. */
export function SmartTitleRow() {
  const engineRow = useHomeValue<SmartTitleEngine>('smartTitles');
  const engine = engineRow.value;
  const chosen = useHomeValue<string>('smartTitlesModel', MODEL).value;
  const seen = useInstalledModels(engine === 'local');
  const offer = useHomeValue<'yes' | 'no' | null>('smartTitlesOffer');
  const offered = engine === 'off' && offer.value == null && offer.ready;
  const problem = engine === 'local' ? problemOf(seen, chosen) : null;
  const row = <SelectRow<SmartTitleEngine> k="smartTitles" width="w-auto" options={ENGINES} {...(problem ? { help: problem } : {})} more={`${C.settingsHelp} ${C.caps(SMART_TITLES.dailyCap)} ${C.costNote(SMART_TITLES.usdInPerMillion, SMART_TITLES.usdOutPerMillion, SMART_TITLES.typicalInTokens, SMART_TITLES.typicalOutTokens)}`} />;
  if (!offered) return row;
  return (
    <>
      {row}
      <div data-testid="smart-titles-offer" className="flex flex-wrap items-center gap-2 px-4 py-2 type-meta text-muted-foreground">
        <span>{C.offerLine}</span>
        <Button size="sm" variant="quiet" data-testid="smart-titles-offer-yes" onClick={() => { engineRow.set('claude'); offer.set('yes'); }}>{C.offerYes}</Button>
        <Button size="sm" variant="quiet" data-testid="smart-titles-offer-no" onClick={() => { offer.set('no'); }}>{C.offerNo}</Button>
      </div>
    </>
  );
}

/** which installed Ollama model writes the titles (Settings > General > Advanced; only while the engine is Local). Automatic = the smallest chat model. */
export function SmartTitleModelRow() {
  const engine = useHomeValue<SmartTitleEngine>('smartTitles').value;
  const chosen = useHomeValue<string>('smartTitlesModel', MODEL).value;
  const seen = useInstalledModels(engine === 'local');
  if (engine !== 'local') return null;
  const names = seen?.models.map((m) => m.name) ?? [];
  const gone = chosen !== '' && seen !== null && !names.includes(chosen);
  const options: Choice<string>[] = [{ value: '', label: C.modelAutomatic }, ...names.map((n) => ({ value: n, label: n })), ...(gone ? [{ value: chosen, label: chosen }] : [])];
  const problem = problemOf(seen, chosen);
  return <SelectRow<string> k="smartTitlesModel" enc={MODEL} options={options} more={C.modelHelp} {...(problem ? { help: problem } : {})} testId="smart-titles-model" />;
}
