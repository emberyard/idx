import { COMPOSER_PICKERS } from '@idx/protocol/config-pickers';
import type { EffortId } from '../../host/rpc';
import { useActions } from '../../store/context';
import { Segmented, Tooltip } from '../../ui';
import { effortControl, effortLabel, useChatOptionsState } from '../ChatOptionsPickers';

/**
 * ticket 1707, 1953: effort, at the foot of the model list. Its levels are the chosen model's own (CLI_FEATURES / the model's list, never
 * invented), with Default first. A model or agent without levels says why in one line.
 */
const K = COMPOSER_PICKERS.copy;

/** The level the message box names beside the model: only one that was set, never "Default". */
export function useEffortWord(): string | null {
  const { cli, model, options, loaded } = useChatOptionsState();
  const control = effortControl(cli, model, loaded);
  return control.kind === 'menu' && control.levels.some((l) => l.id === options.effort) ? effortLabel(options.effort) : null;
}

export function EffortRow() {
  const actions = useActions();
  const { cli, model, options, loaded } = useChatOptionsState();
  const control = effortControl(cli, model, loaded);
  if (control.kind !== 'menu') return <p data-effort-picker data-dimmed className="px-2.5 py-1.5 type-meta text-subtle-foreground">{control.kind === 'dimmed' ? control.reason : K.noEffort}</p>;
  const shown = control.levels.find((l) => l.id === options.effort)?.id ?? 'default';
  return (
    <div data-effort-picker className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 px-2 py-1.5">
      <Tooltip label={model?.displayName ? K.effortFor(model.displayName) : K.effort}><p className="type-ui text-foreground"><span aria-hidden>{K.effort}</span><span className="sr-only">{model?.displayName ? K.effortFor(model.displayName) : K.effort}</span></p></Tooltip>
      <Segmented<EffortId | 'default'> size="xs" label={K.effort} value={shown}
        onValueChange={(v) => void actions.setChatOptions({ effort: v === 'default' ? null : v })}
        options={[{ value: 'default', label: K.effortDefault, testId: 'effort-default' }, ...control.levels.map((l) => ({ value: l.id, label: l.label, testId: `effort-${l.id}` }))]} />
    </div>
  );
}
