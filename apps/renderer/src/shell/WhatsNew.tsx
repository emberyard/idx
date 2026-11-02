import { type ChangelogEntry, RENDERER, WHATS_NEW, changelogEntry, changelogUpTo } from '#config';
import { whatsNewGroups } from './updateText';
import { useEffect } from 'react';
import { preload } from '../host/preload';
import { productName } from '../lib/productName';
import { useActions } from '../store/context';
import { toast } from '../ui';

const KEY = RENDERER.storage.whatsNewSeen;
const readSeen = (): string | null => {
  try { return localStorage.getItem(KEY); } catch { return null; }
};
const writeSeen = (v: string): void => {
  try { localStorage.setItem(KEY, v); } catch { /* shown again next time */ }
};
/**
 * What to tell the person at launch: the running version's entry, once, after an UPDATE: an older version was recorded and
 * this is a different one. Nothing on a first install (no version recorded yet: nothing has changed for them), nothing on the
 * same version again, nothing when the version has no entry.
 */
export function whatsNewToShow(version: string, seen: string | null): ChangelogEntry | null {
  if (seen === null || seen === version) return null;
  return changelogEntry(version) ?? null;
}

/**
 * ticket 331: after an update, one quiet card says what changed in this version. A toast: never a modal or a native dialog, it
 * never takes focus, it goes away on its own, and it appears once per version (marked as told the moment it shows,
 * so a second window or the next launch does not repeat it). The full list is Help > What's New and Settings > About.
 */
export function WhatsNewCard() {
  const actions = useActions();
  useEffect(() => {
    const version = preload().appVersion;
    const entry = whatsNewToShow(version, readSeen());
    writeSeen(version);
    if (!entry) return;
    toast({
      title: WHATS_NEW.title(productName(), entry.version),
      description: entry.headlines.join(' '),
      durationMs: WHATS_NEW.cardMs,
      placement: 'bottom',
      action: { label: WHATS_NEW.seeAll, onClick: () => openWhatsNew(actions.openSettings) },
    });
  }, [actions]);
  return null;
}

/** Settings > About, scrolled to the What's new list. */
export function openWhatsNew(openSettings: (section: 'about') => void): void {
  openSettings('about');
  window.setTimeout(() => typeof document !== 'undefined' && document.querySelector('[data-testid=whats-new]')?.scrollIntoView({ block: 'start' }), WHATS_NEW.scrollDelayMs);
}

/** One version: date, then You will see this (headlines and New / Improved / Fixed) and Behind the scenes. */
export function WhatsNewEntry({ entry }: { entry: ChangelogEntry }) {
  const groups = whatsNewGroups(entry);
  return (
    <section aria-label={`${productName()} ${entry.version}`} data-version={entry.version} className="flex flex-col gap-2 border-b border-border px-4 py-3 last:border-b-0">
      <h3 className="flex items-baseline gap-2 text-sm font-medium">
        <span className="tabular-nums">{entry.version}</span>
        <span className="text-xs font-normal tabular-nums text-muted-foreground">{entry.date}</span>
      </h3>
      <div className="flex flex-col gap-1.5" data-whats-new-group="see">
        <h4 className="section-title">{WHATS_NEW.see}</h4>
        {groups.seeHeadlines.map((h) => <p key={h} className="text-sm">{h}</p>)}
        {groups.seeSections.map(({ key, label, lines }) => (
          <div key={key} className="flex flex-col gap-0.5">
            <h5 className="text-xs font-medium text-muted-foreground">{label}</h5>
            <ul className="flex list-disc flex-col gap-0.5 pl-5 text-sm text-muted-foreground">
              {lines.map((l) => <li key={l}>{l}</li>)}
            </ul>
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-0.5" data-whats-new-group="behind">
        <h4 className="section-title">{WHATS_NEW.behind}</h4>
        {groups.behind.length === 0
          ? <p className="text-sm text-muted-foreground">{WHATS_NEW.behindNone}</p>
          : (
            <ul className="flex list-disc flex-col gap-0.5 pl-5 text-sm text-muted-foreground">
              {groups.behind.map((l) => <li key={l}>{l}</li>)}
            </ul>
          )}
      </div>
    </section>
  );
}

/** Settings > About: every version up to the running one, newest first, in one list (the Settings page scrolls; no scroller inside a scroller, ticket 334). */
export function WhatsNewList({ version }: { version: string }) {
  const entries = changelogUpTo(version);
  return (
    <div data-testid="whats-new" tabIndex={-1} role="region" aria-label={WHATS_NEW.section} className="flex flex-col gap-2">
      <h2 className="section-title">{WHATS_NEW.section}</h2>
      <p className="text-xs text-muted-foreground">{WHATS_NEW.hint}</p>
      <div className="rounded-lg border border-border bg-card">
        {entries.length === 0 ? <p className="px-4 py-3 text-sm text-muted-foreground">{WHATS_NEW.none}</p> : entries.map((e) => <WhatsNewEntry key={e.version} entry={e} />)}
      </div>
    </div>
  );
}
