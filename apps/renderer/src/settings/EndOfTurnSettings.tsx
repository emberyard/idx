import { END_OF_TURN } from '#config';
import { nullableNumber } from './pages/models';
import { NumberRow } from './row';

const SECONDS = nullableNumber(END_OF_TURN.minSeconds);
const STEPS = nullableNumber(END_OF_TURN.minSteps);

/** ticket 402, Settings ▸ General ▸ Advanced ▸ Turn summary: when a turn ends with the summary card, each threshold with its default. */
export function TurnSummaryRows() {
  const C = END_OF_TURN.copy;
  const { minSeconds: s, minSteps: n } = END_OF_TURN.limits;
  return (
    <>
      <NumberRow k="endOfTurnSeconds" enc={SECONDS} unit="seconds" min={s.min} max={s.max} placeholder={String(END_OF_TURN.minSeconds)} more={C.minSecondsHelp} />
      <NumberRow k="endOfTurnSteps" enc={STEPS} unit="steps" min={n.min} max={n.max} placeholder={String(END_OF_TURN.minSteps)} more={C.minStepsHelp} />
    </>
  );
}
