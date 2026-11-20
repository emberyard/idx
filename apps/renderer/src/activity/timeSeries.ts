import type { ColorRole } from '@idx/tokens';

/** Time chart series. Chart hues, not project colours: a project dot in the sidebar never means a series here. */
export const TIME_SERIES = {
  you: 'chart-1',
  agents: 'chart-2',
  waits: 'chart-3',
  gaps: 'chart-4',
} as const satisfies Record<string, ColorRole>;

export const TIME_SERIES_CLASS = {
  you: 'bg-chart-1',
  agents: 'bg-chart-2',
  waits: 'bg-chart-3',
  gaps: 'bg-chart-4',
} as const;

/** A stretch nobody measured. "Before recording began" is a neutral hatch, not a series hue, so it never reads as time the person was away. */
export const GAP_CLASS = {
  before: 'hatch-unmeasured',
  other: TIME_SERIES_CLASS.gaps,
} as const;

export const gapClass = (cause: string): string => (cause === 'before' ? GAP_CLASS.before : GAP_CLASS.other);
