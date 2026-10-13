import { CircleAlert, Trash2, TriangleAlert, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { type BrowserTab, type ConsoleEntry, preload } from '../host/preload';
import { cn } from '../lib/cn';
import { IconButton } from '../ui';

/** ticket 65 console drawer: the tab's errors and warnings (and logs), newest last. Refreshes as the counts change. */
export function BrowserConsoleDrawer({ tab, onClose }: { tab: BrowserTab; onClose: () => void }) {
  const [entries, setEntries] = useState<ConsoleEntry[]>([]);
  const [onlyProblems, setOnlyProblems] = useState(true);
  useEffect(() => {
    let live = true;
    void preload().browser.console(tab.id).then((e) => { if (live) setEntries(e); });
    return () => { live = false; };
  }, [tab.id, tab.errors, tab.warnings, tab.url]);
  const shown = onlyProblems ? entries.filter((e) => e.level === 'error' || e.level === 'warning') : entries;
  return (
    <section aria-label="Console" className="flex h-console-drawer shrink-0 flex-col border-t border-border bg-well">
      <div className="flex h-row-slim shrink-0 items-center gap-2 px-2 text-xs">
        <span className="font-medium">Console</span>
        <button type="button" aria-pressed={onlyProblems} onClick={() => setOnlyProblems((v) => !v)}
          className="rounded-sm px-1 text-muted-foreground transition-quick hover:bg-hover">{onlyProblems ? 'Errors and warnings' : 'All messages'}</button>
        <div className="flex-1" />
        <IconButton label="Clear console" size="xs" variant="ghost-muted" onClick={() => { void preload().browser.command(tab.id, { type: 'clearConsole' }); setEntries([]); }}><Trash2 /></IconButton>
        <IconButton label="Close console" size="xs" variant="ghost-muted" onClick={onClose}><X /></IconButton>
      </div>
      <ol className="min-h-0 flex-1 overflow-auto font-mono text-2xs">
        {shown.length === 0 ? <li className="px-2 py-1 font-sans text-xs text-muted-foreground">Nothing logged.</li> : shown.map((e, i) => (
          <li key={`${e.at}-${i}`} className={cn('flex gap-2 border-b border-border px-2 py-1',
            e.level === 'error' && 'bg-error-surface text-error-foreground', e.level === 'warning' && 'bg-warning-surface text-warning-foreground')}>
            {e.level === 'error' ? <CircleAlert aria-label="Error" className="mt-px size-icon-sm shrink-0" /> : e.level === 'warning' ? <TriangleAlert aria-label="Warning" className="mt-px size-icon-sm shrink-0" /> : <span className="size-icon-sm shrink-0" />}
            <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{e.message}</span>
            {e.source ? <span className="shrink-0 text-muted-foreground">{e.source.split('/').pop()}:{e.line}</span> : null}
          </li>
        ))}
      </ol>
    </section>
  );
}
