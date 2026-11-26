import type { HTMLAttributes, ReactNode } from 'react';
import type { LimitBar } from '@idx/protocol/limit-view';

/**
 * IDX-1534: THE plan-limit bar of the web phone app, the same rule as the desktop (`limitBar` in @idx/protocol/limit-view, `LIMIT_VIEW.bar`).
 * A fuel gauge: the fill is what is LEFT, so it agrees with "N% left". OK = ink, Low = amber with the one word, Reached = an empty track with a
 * red outline and a red start mark (never an empty bar that reads as "no data"), Not reported = no bar, only the words. The even-pace tick is not
 * drawn on a phone. Every phone limit bar and limit colour comes from this file; `limitSites.test.ts` fails a file that draws its own.
 */
export const METER_VARIANTS = ['bar', 'ring', 'segmented'] as const;
export const METER_SIZES = { bar: 6 } as const;
export type MeterState = LimitBar['state'];

/** The class that colours a figure or state word in the state's colour (the only place a limit picks a colour on the web phone). */
const TEXT: Record<MeterState, string> = { ok: '', near: 'meter-warn', reached: 'meter-limit', unknown: '' };

export function Meter({ bar, label, variant = 'bar', head, children, ...rest }: { bar: LimitBar; label: string; /** `bar` is the usage bar; `ring` a 16 pt ring for a tight place; `segmented` ten steps. */ variant?: (typeof METER_VARIANTS)[number]; /** The line above the bar (`LimitRow` or `MeterLine`). */ head?: ReactNode; /** What goes under the bar (when it resets). */ children?: ReactNode } & Omit<HTMLAttributes<HTMLDivElement>, 'children'>) {
  const known = bar.left !== undefined && bar.state !== 'unknown';
  const spoken = bar.word ? `${bar.figure}, ${bar.word}` : bar.figure;
  const aria = { role: 'meter', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': bar.left ?? 0, 'aria-label': label, 'aria-valuetext': spoken } as const;
  return (
    <div {...rest} className="meter-row" data-kit="meter" data-variant={variant} data-size="bar" data-state={bar.state}>
      {head}
      {!known ? null
        : variant === 'bar' ? <div className="meter" {...aria}><i style={{ width: `${bar.left}%` }} /></div>
          : <div className={variant === 'ring' ? 'meter-ring' : 'meter-steps'} style={{ ['--meter-pct' as string]: `${bar.left}%` }} {...aria} />}
      {children}
    </div>
  );
}

/** A label and its figure on one line; the figure carries the state colour and, when low, the one state word. */
export function MeterLine({ label, bar }: { label: string; bar: LimitBar }) {
  return <div className="meter-line"><span>{label}</span><b className={TEXT[bar.state]}>{bar.word ? `${bar.figure} · ${bar.word}` : bar.figure}</b></div>;
}

/** One window, every time the same: name, bar, figure (and the one word), reset. */
export function LimitRow({ name, bar, reset, label, ...rest }: { name: string; bar: LimitBar; /** The spoken name when it carries more than the visible one (the account and the window). */ label?: string; /** "Resets in 45 min", with the age when the reading is old. */ reset?: string | undefined } & Omit<HTMLAttributes<HTMLDivElement>, 'children'>) {
  return (
    <Meter {...rest} bar={bar} label={label ?? name}
      head={(
        <div className="usage-head" data-state={bar.state}>
          <span className="usage-window">{name}</span>
          <b className={`usage-pct ${TEXT[bar.state]}`.trim()}>{bar.word ? `${bar.figure} · ${bar.word}` : bar.figure}</b>
        </div>
      )}>
      {reset ? <small data-testid="usage-reset" className="notice">{reset}</small> : null}
    </Meter>
  );
}
