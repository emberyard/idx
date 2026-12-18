import { Inbox } from 'lucide-react';
import { type ChangelogEntry, RENDERER, WHATS_NEW, changelogEntry, changelogUpTo, userNoteFor } from '#config';
import { whatsNewGroups } from './updateText';
import { useEffect, useId, useState } from 'react';
import { preload } from '../host/preload';
import { productName } from '../lib/productName';
import { useActions } from '../store/context';
import { Card, FoldToggle, toast, EmptyState } from '../ui';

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
      description: (userNoteFor(entry.version)?.summary ?? entry.headlines.join(' ')),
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

/** "2026-11-12" as "12 Nov" (with the year when it is not this one). A date that cannot be read stays as written. */
export function entryDay(iso: string, now: Date = new Date()): string {
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
}

/** One version: the date and one summary line. Engineering notes stay out of this list. */
export function WhatsNewEntry({ entry }: { entry: ChangelogEntry }) {
  const groups = whatsNewGroups(entry);
  const [summary, ...rest] = groups.seeHeadlines;
  return (
    <section aria-label={`${productName()} ${entry.version}`} data-version={entry.version} className="flex flex-col gap-2 border-b border-border px-4 py-3 last:border-b-0">
      <h3 className="group-label tabular-nums text-muted-foreground">{WHATS_NEW.entryHeading(entryDay(entry.date), entry.version)}</h3>
      {summary ? <p className="text-sm font-medium">{summary}</p> : null}
      <div className="flex flex-col gap-1.5" data-whats-new-group="see">
        {rest.map((h) => <p key={h} className="text-sm">{h}</p>)}
        {groups.seeSections.map(({ key, label, lines }) => (
          <div key={key} className="flex flex-col gap-0.5">
            <h5 className="group-label text-muted-foreground">{label}</h5>
            <ul className="flex list-disc flex-col gap-0.5 pl-5 text-sm text-muted-foreground">
              {lines.slice(0, 5).map((l) => <li key={l}>{l}</li>)}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

/**
 * Settings > About: the newest `WHATS_NEW.shownFirst` versions, then "All release notes" (ticket 1327: closed until asked for, opens in place;
 * the whole history inlined made the page 44,000 px tall). The Settings page scrolls; no scroller inside a scroller (ticket 334).
 */
export function WhatsNewList({ version }: { version: string }) {
  const entries = changelogUpTo(version);
  const first = entries.slice(0, WHATS_NEW.shownFirst);
  const older = entries.slice(WHATS_NEW.shownFirst);
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div data-testid="whats-new" tabIndex={-1} role="region" aria-label={WHATS_NEW.section} className="flex flex-col gap-2">
      <h2 className="group-label text-muted-foreground">{WHATS_NEW.section}</h2>
      <p className="text-xs text-muted-foreground">{WHATS_NEW.hint}</p>
      <Card padded={false}>
        {entries.length === 0 ? <div className="px-4"><EmptyState compact icon={Inbox} title={WHATS_NEW.none} /></div> : first.map((e) => <WhatsNewEntry key={e.version} entry={e} />)}
      </Card>
      {older.length > 0 ? (
        <>
          <FoldToggle open={open} controls={id} data-testid="whats-new-all" onToggle={() => setOpen(!open)} className="w-full text-left">
            <span>{WHATS_NEW.allNotes(older.length)}</span>
          </FoldToggle>
          {open ? <Card id={id} padded={false} data-testid="whats-new-older">{older.map((e) => <WhatsNewEntry key={e.version} entry={e} />)}</Card> : null}
        </>
      ) : null}
    </div>
  );
}
