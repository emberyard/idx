import { useTurnModelLabel } from '../composer/models';
import { cn } from '../lib/cn';
import { Tooltip } from '../ui';
import { usePrefs } from '../theme/prefs';
import type { Usage } from './usage';
import { TURN_ACTUALS, TURN_USAGE } from '#config';
import { isMultiCall, usageBriefLine, usageLine, useMetered } from './usage';
import { useSimpler } from '../store/labs';

/**
 * ticket 187: the quiet one-line footer of a finished reply: "Gemini 3.5 Flash-Lite · 21.6k in · 35 out · 2s" (the model as
 * it really answered; "Auto → …" when the chat asked for Auto). Hidden by default (ticket 632, Settings ▸ General); when on, always visible, muted. When the model is the same as the
 * footer before it, only "35 out · 2s" shows; the title always holds the full line. ticket 230: when the turn's "Worked for 2m 8s"
 * row is shown, the footer leaves the time out ("12.4k out"): one place per fact.
 */
export function TurnFooter({ sessionId, usage, sameModel = false, omitTime = false, className }: { sessionId: string; usage: Usage; sameModel?: boolean | undefined; /** the "Worked for …" row above already says how long it took */ omitTime?: boolean | undefined; className?: string | undefined }) {
  // ticket 737 (Simpler layout): the switch is gone (its value is kept for the old layout).
  const simpler = useSimpler();
  const shown = usePrefs((p) => p.showTurnUsage) && !simpler;
  const metered = useMetered(sessionId);
  const modelLabel = useTurnModelLabel(usage);
  const full = usageLine(usage, { metered, modelLabel }); // the tooltip always holds the whole line, time included
  if (!shown) return null; // ticket 632: off by default (Settings ▸ General ▸ Token line under answers)
  const hint = `${full}${isMultiCall(usage) ? `\n${TURN_USAGE.explain}` : ''}\n${TURN_ACTUALS.explain}`;
  return (
    <Tooltip label={hint} className={cn(className)}>
      <span data-testid="answer-usage" data-same-model={sameModel || undefined} aria-description={hint} className="text-xs tabular-nums text-muted-foreground">
        {sameModel ? usageBriefLine(usage, { metered, omitTime }) : usageLine(usage, { metered, modelLabel, omitTime })}
      </span>
    </Tooltip>
  );
}
