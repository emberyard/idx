import type { ColorRole } from '@idx/tokens';

/** Time chart series. Project hues, not ink shades: each role is a different hue in both themes. */
export const TIME_SERIES = {
  you: 'project-4',
  agents: 'project-2',
  waits: 'project-7',
  gaps: 'project-6',
} as const satisfies Record<string, ColorRole>;

export const TIME_SERIES_CLASS = {
  you: 'bg-project-4',
  agents: 'bg-project-2',
  waits: 'bg-project-7',
  gaps: 'bg-project-6',
} as const;
