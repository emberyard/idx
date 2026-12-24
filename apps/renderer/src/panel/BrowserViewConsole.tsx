import { Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { type BrowserTab, type ConsoleEntry, preload } from '../host/preload';
import { BROWSER_LOAD } from '#config';
import { cn } from '../lib/cn';
import { IconButton, Tooltip } from '../ui';
import { subjectOf } from './addressInfo';
import { ErrorIcon, WarnIcon } from '../ui/icons';

const clock = (at: number): string => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** ticket 65 console drawer: the tab's errors and warnings (and logs), newest last. Refreshes as the counts change. ticket 527: a failed load is listed first; an empty console says since when. */
export function BrowserConsoleDrawer({ tab, onClose }: { tab: BrowserTab; onClose: () => void }) {
  const [entries, setEntries] = useState<ConsoleEntry[]>([]);
  const [onlyProblems, setOnlyProblems] = useState(true);
  useEffect(() => {
    let live = true;
    void preload().browser.console(tab.id).then((e) => { if (live) setEntries(e); });
    return () => { live = false; };
  }, [tab.id, tab.errors, tab.warnings, tab.url]);
  const copy = BROWSER_LOAD.console;
  const shown = onlyProblems ? entries.filter((e) => e.level === 'error' || e.level === 'warning') : entries;
  return (
    <section aria-label="Console" className="flex h-console-drawer shrink-0 flex-col border-t border-border bg-well">
      <div className="flex min-h-row-slim min-w-0 shrink-0 flex-wrap items-center gap-2 px-2 text-xs">
        <span className="font-medium">Console</span>
        <button type="button" aria-pressed={!onlyProblems} onClick={() => setOnlyProblems((v) => !v)}
          className="rounded-sm px-1 text-muted-foreground transition-quick state-fill">{onlyProblems ? copy.filterShowAll : copy.filterShowProblems}</button>
        <div className="flex-1" />
        <Tooltip label={copy.clear}><IconButton label={copy.clear} size="xs" variant="quiet" onClick={() => { void preload().browser.command(tab.id, { type: 'clearConsole' }); setEntries([]); }}><Trash2 /></IconButton></Tooltip>
        <Tooltip label={copy.close}><IconButton label={copy.close} size="xs" variant="quiet" onClick={onClose}><X /></IconButton></Tooltip>
      </div>
      <ol className="min-h-0 flex-1 overflow-auto type-code">
        {tab.error ? (
          <li data-testid="console-load-error" className="flex gap-2 border-b border-border bg-error-surface px-2 py-1 text-error-foreground">
            <ErrorIcon aria-label={copy.loadError} className="mt-px size-icon-sm shrink-0" />
            <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{BROWSER_LOAD.errors[tab.error.kind].title}: {subjectOf(tab.error.url, tab.error.kind)}{tab.error.detail ? ` (${tab.error.detail})` : ''}</span>
          </li>
        ) : null}
        {shown.length === 0 && !tab.error ? <li className="px-2 py-1 font-sans text-xs text-muted-foreground">{tab.loadedAt ? copy.empty(clock(tab.loadedAt)) : copy.emptyNoLoad}</li> : shown.map((e, i) => (
          <li key={`${e.at}-${i}`} className={cn('flex gap-2 border-b border-border px-2 py-1',
            e.level === 'error' && 'bg-danger-surface text-danger-text', e.level === 'warning' && 'bg-overlay-hover text-muted-foreground')}>
            {e.level === 'error' ? <ErrorIcon aria-label="Error" className="mt-px size-icon-sm shrink-0" /> : e.level === 'warning' ? <WarnIcon aria-label="Warning" className="mt-px size-icon-sm shrink-0" /> : <span className="size-icon-sm shrink-0" />}
            <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{e.message}</span>
            {e.source ? <span className="min-w-0 max-w-1/3 truncate text-muted-foreground">{e.source.split('/').pop()}:{e.line}</span> : null}
          </li>
        ))}
      </ol>
    </section>
  );
}
