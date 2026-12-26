import { LIMIT_VIEW } from '@idx/protocol/config-limits';
import { limitWindowShort } from '@idx/protocol/limit-view';
import { STATUS_STRIP, USAGE_STRIP } from '#config';
import { useEffect, useMemo, useState } from 'react';
import { useAccountMeta } from '../accounts/meta';
import { preload } from '../host/preload';
import { devFooterBadge, nightlyFlavor } from '../lib/devMarker';
import { useNow } from '../lib/useNow';
import { useIdx } from '../store/context';
import { limitDotTone, Tooltip } from '../ui';
import { cn } from '../lib/cn';
import { headlineWindow } from './barModel';
import { stripAccounts } from './stripModel';
import { windowBar } from '../activity/limitsModel';

/** The account with the least left on its plan window, and its limit in the one way it is said, when the one limit rule calls it Low or Reached (`limitBar`). Pay-per-use accounts have no plan limit. */
export function useLowestAccount(): { label: string; words: string } | null {
  const profiles = useIdx((s) => s.profiles);
  const usage = useAccountMeta((s) => s.usage);
  const details = useAccountMeta((s) => s.details);
  const now = useNow(USAGE_STRIP.tickMs);
  return useMemo(() => {
    let low: { label: string; words: string; left: number } | null = null;
    for (const a of stripAccounts(profiles, usage, details, now)) {
      if (!a.planWindows || !a.reported) continue;
      const w = headlineWindow(a);
      const bar = w ? windowBar(w) : undefined;
      if (!w || !bar || bar.left === undefined) continue;
      // The one limit rule decides (Low or Reached), so the dot agrees with every bar.
      if (bar.state !== 'ok' && (!low || bar.left < low.left)) low = { label: a.label, words: LIMIT_VIEW.copy.named(limitWindowShort(w.id, w.resetsAt), bar.figure), left: bar.left };
    }
    return low;
  }, [profiles, usage, details, now]);
}

/** The small amber dot on the usage icon while any account is nearly out. Its words are the icon's tooltip. */
export function LimitDot({ inline = false, label }: { inline?: boolean; label?: string } = {}) {
  if (inline) return <Tooltip bare label={label ?? ''}><span data-limit-dot aria-description={label} className={cn('my-auto block size-1.5 shrink-0 rounded-full', limitDotTone('near'))} /></Tooltip>;
  return <span aria-hidden data-limit-dot className={cn('pointer-events-none absolute top-1 right-1 size-1.5 rounded-full', limitDotTone('near'))} />;
}

/** The build the window runs ("Nightly · 09:03" on the Nightly app, the commit on a dev build, nothing on a stable one), for the Settings icon's tooltip. */
export function useBuildLabel(): string | null {
  const [label, setLabel] = useState<string | null>(() => devFooterBadge());
  useEffect(() => {
    if (!nightlyFlavor()) return;
    let live = true;
    void preload().nightly.info().then((info) => {
      const at = info?.build?.builtAt;
      if (!live || !at) return;
      const d = new Date(at);
      if (Number.isNaN(d.getTime())) return;
      setLabel(`${STATUS_STRIP.nightly} · ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}`);
    }, () => {});
    return () => { live = false; };
  }, []);
  return label;
}
