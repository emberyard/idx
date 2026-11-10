import { TIME_LEDGER, USAGE_PAGE } from '#config';
import { useEffect, useRef } from 'react';
import { useIdx } from '../store/context';
import { StackContext } from '../settings/row/context';
import { TimeView } from '../settings/TimeView';
import { UsagePage } from '../settings/UsagePage';

/**
 * ticket 1165 (L0): Activity is a place, not a Settings page. This is the stub lane L3 replaces: today's Usage page and Time view stacked, so nothing is lost
 * before the real regions (Limits, Cost, Scheduled, Time) land. `region: 'time'` scrolls the Time view into view.
 */
export function ActivityPage() {
  const region = useIdx((s) => s.activityRegion);
  const time = useRef<HTMLElement>(null);
  useEffect(() => { if (region === 'time') time.current?.scrollIntoView?.({ block: 'start' }); }, [region]);
  return (
    <div className="@container h-0 min-h-0 flex-1 overflow-y-auto overscroll-contain px-gutter" data-testid="activity-page">
      <div className="mx-auto flex w-full max-w-settings-column flex-col gap-8 pt-8 pb-12">
        <h1 className="page-title">Activity</h1>
        <StackContext.Provider value={false}>
          <section aria-label="Usage" data-testid="activity-usage" className="flex flex-col gap-4"><h2 className="section-title">{USAGE_PAGE.copy.title}</h2><UsagePage /></section>
          <section ref={time} aria-label="Time" data-testid="activity-time" className="flex flex-col gap-4"><h2 className="section-title">{TIME_LEDGER.copy.viewTitle}</h2><TimeView /></section>
        </StackContext.Provider>
      </div>
    </div>
  );
}
