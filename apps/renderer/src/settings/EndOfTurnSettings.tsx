import { END_OF_TURN, resolveEndOfTurnSeconds, resolveEndOfTurnSteps } from '#config';
import { usePrefs } from '../theme/prefs';
import { PrefRow } from './BrowserSettings';

const whole = (v: string, resolve: (n: number) => number): boolean => /^\d+$/.test(v.trim()) && resolve(Number(v)) === Number(v);

/** ticket 402, Settings ▸ General ▸ End-of-turn summary: when a turn ends with the summary card, each threshold with its default and Reset. */
export function EndOfTurnSettings() {
  const C = END_OF_TURN.copy;
  const seconds = usePrefs((p) => p.endOfTurnSeconds);
  const steps = usePrefs((p) => p.endOfTurnSteps);
  const update = usePrefs((p) => p.update);
  const { minSeconds: s, minSteps: n } = END_OF_TURN.limits;
  return (
    <>
      <PrefRow label={C.minSecondsLabel} help={C.minSecondsHelp} value={seconds === null ? null : String(seconds)} placeholder={String(END_OF_TURN.minSeconds)} invalid={C.invalid(s.min, s.max)} resetLabel={C.reset}
        check={(v) => whole(v, resolveEndOfTurnSeconds)} onCommit={(v) => update({ endOfTurnSeconds: v === '' || Number(v) === END_OF_TURN.minSeconds ? null : Number(v) })} onReset={() => update({ endOfTurnSeconds: null })} />
      <PrefRow label={C.minStepsLabel} help={C.minStepsHelp} value={steps === null ? null : String(steps)} placeholder={String(END_OF_TURN.minSteps)} invalid={C.invalid(n.min, n.max)} resetLabel={C.reset}
        check={(v) => whole(v, resolveEndOfTurnSteps)} onCommit={(v) => update({ endOfTurnSteps: v === '' || Number(v) === END_OF_TURN.minSteps ? null : Number(v) })} onReset={() => update({ endOfTurnSteps: null })} />
    </>
  );
}
