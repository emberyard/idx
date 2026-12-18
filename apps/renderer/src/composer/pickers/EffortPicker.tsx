import { CHAT_OPTIONS } from '#config';
import { COMPOSER_PICKERS } from '@idx/protocol/config-pickers';
import type { EffortId } from '../../host/rpc';
import { Check } from 'lucide-react';
import { useActions } from '../../store/context';
import { Row } from '../../ui';
import { effortControl, effortLabel, useChatOptionsState } from '../ChatOptionsPickers';

/**
 * ticket 1707: the Effort picker. Its levels are the chosen model's own (CLI_FEATURES / the model's list, never invented), with Default
 * first. A model or harness without levels shows the same rows dimmed, with the reason under them.
 */
const K = COMPOSER_PICKERS.copy;

export function useEffortWord(): { word: string; dimmed: boolean; reason: string | null; modelName: string | null } {
  const { cli, model, options, loaded } = useChatOptionsState();
  const control = effortControl(cli, model, loaded);
  const modelName = model?.displayName ?? null;
  if (control.kind !== 'menu') return { word: K.effortDefaultWord, dimmed: true, reason: control.kind === 'dimmed' ? control.reason : K.noEffort, modelName };
  const shown = control.levels.some((l) => l.id === options.effort) ? options.effort : undefined;
  return { word: shown === undefined ? K.effortDefaultWord : effortLabel(shown), dimmed: false, reason: null, modelName };
}

export function EffortList({ onDone }: { onDone: () => void }) {
  const actions = useActions();
  const { cli, model, options, loaded } = useChatOptionsState();
  const control = effortControl(cli, model, loaded);
  const levels = control.kind === 'menu' ? control.levels : CHAT_OPTIONS.effortLevels;
  const on = control.kind === 'menu';
  const shown = on && control.levels.some((l) => l.id === options.effort) ? options.effort : undefined;
  const reason = control.kind === 'dimmed' ? control.reason : control.kind === 'none' ? K.noEffort : null;
  const set = (id: EffortId | null) => { void actions.setChatOptions({ effort: id }); onDone(); };
    return (
    <div data-effort-picker data-dimmed={!on || undefined} className="flex min-w-0 flex-col py-1 text-foreground">
      <p className="px-3 pb-0.5 pt-1.5 type-meta text-muted-foreground">{model?.displayName ? K.effortFor(model.displayName) : K.effort}</p>
      <div role="radiogroup" aria-label={K.effort} className="flex flex-col">
        <Row variant="selectable" size="sm" title={K.effortDefault} disabled={!on} selected={on && shown === undefined} onClick={() => set(null)} trailing={on && shown === undefined ? <Check aria-hidden data-selection-mark className="size-icon-sm text-foreground" /> : undefined} trailingOnHover={false}
          controlProps={{ role: 'radio', 'aria-checked': on && shown === undefined, 'data-effort': 'default' }} />
        {levels.map((l) => (
          <Row key={l.id} variant="selectable" size="sm" title={l.label} disabled={!on} selected={on && shown === l.id} onClick={() => set(l.id)} trailing={on && shown === l.id ? <Check aria-hidden data-selection-mark className="size-icon-sm text-foreground" /> : undefined} trailingOnHover={false}
            controlProps={{ role: 'radio', 'aria-checked': on && shown === l.id, 'data-effort': l.id }} />
        ))}
      </div>
      <p data-effort-note className="px-3 pb-1 pt-1 type-meta text-subtle-foreground">{reason ?? K.levelsFromModel}</p>
    </div>
  );
}
