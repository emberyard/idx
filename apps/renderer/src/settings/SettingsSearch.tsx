import { SETTINGS_SEARCH } from '#config';
import { Search, X } from 'lucide-react';
import { type KeyboardEvent, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { moveActive, optionDomId } from '../ui';
import { iconNameOf } from './settingsIndex';
import { navIcon } from './navIcons';
import { useOpenSetting, useSettingSearch } from './useSettingSearch';

const LIST_ID = 'settings-search-results';

/**
 * ticket 935: the search box at the top of the Settings sidebar (as in macOS System Settings). While it has text the sections give way to
 * the matching pages and settings, each with where it lives and its current value; ↑↓ move, ↵ shows the setting (its page opens, the row
 * scrolls into view, ringed), Esc clears the box. The text stays after a choice so the next result is one arrow away.
 */
export function SettingsSearch({ query, onQuery, autoFocus = false }: { query: string; onQuery: (q: string) => void; autoFocus?: boolean }) {
  const C = SETTINGS_SEARCH.copy;
  const input = useRef<HTMLInputElement>(null);
  const results = useSettingSearch(query, SETTINGS_SEARCH.boxLimit, true);
  const [active, setActive] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const openSetting = useOpenSetting();
  const options = results.map((r) => ({ id: r.entry.id, label: r.entry.title }));
  const activeId = results.some((r) => r.entry.id === active) ? active : results[0]?.entry.id ?? null;
  const choose = (id: string) => {
    const r = results.find((x) => x.entry.id === id);
    if (!r) return;
    setChosen(id);
    setActive(id);
    openSetting(r.entry);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setActive(moveActive(options, activeId, e.key === 'ArrowDown' ? 1 : -1)); }
    else if (e.key === 'Enter' && activeId) { e.preventDefault(); choose(activeId); }
    else if (e.key === 'Escape' && query) { e.preventDefault(); e.stopPropagation(); onQuery(''); setChosen(null); }
  };
  const typing = query.trim().length > 0;
  return (
    <div className="flex min-h-0 flex-col gap-1">
      <div className="flex h-control items-center gap-2 rounded-control border border-field-border bg-background/40 px-2 transition-quick hover:border-foreground/40 has-[:focus-visible]:border-[var(--idx-focus)] has-[:focus-visible]:shadow-[0_0_0_1px_var(--idx-focus)]">
        <Search aria-hidden className="size-icon-sm shrink-0 text-sidebar-muted-foreground" />
        <input ref={input} type="search" autoFocus={autoFocus} aria-label={C.boxLabel} placeholder={C.boxPlaceholder} value={query}
          role="combobox" aria-expanded={typing} aria-controls={LIST_ID} aria-autocomplete="list"
          aria-activedescendant={typing && activeId ? optionDomId(LIST_ID, activeId) : undefined}
          onChange={(e) => { onQuery(e.target.value); setActive(null); }} onKeyDown={onKeyDown}
          className="h-full min-w-0 flex-1 bg-transparent type-ui outline-none placeholder:text-sidebar-muted-foreground [&::-webkit-search-cancel-button]:hidden" />
        {query ? (
          <button type="button" aria-label={C.clear} onClick={() => { onQuery(''); setChosen(null); input.current?.focus(); }}
            className="flex size-control-xs shrink-0 items-center justify-center rounded-sm text-sidebar-muted-foreground state-fill hover:text-sidebar-foreground focus-ring">
            <X aria-hidden className="size-icon-sm" />
          </button>
        ) : null}
      </div>
      {typing ? (
        results.length === 0 ? (
          <div role="status" data-testid="settings-search-empty" className="flex flex-col gap-1 px-2 py-3 text-sm">
            <p className="break-words">{C.boxEmpty(query.trim())}</p>
            <p className="text-xs text-sidebar-muted-foreground">{C.boxEmptyHint}</p>
          </div>
        ) : (
          <div id={LIST_ID} role="listbox" aria-label={C.boxLabel} data-testid="settings-search-results" className="flex min-h-0 flex-col gap-0.5 overflow-y-auto">
            {results.map((r) => {
              const Icon = navIcon(iconNameOf(r.entry));
              return (
              <div key={r.entry.id} id={optionDomId(LIST_ID, r.entry.id)} role="option" aria-selected={r.entry.id === activeId}
                aria-current={r.entry.id === chosen || undefined} data-setting-result={r.entry.id}
                onMouseMove={() => r.entry.id !== activeId && setActive(r.entry.id)} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(r.entry.id)}
                className={cn('flex cursor-default items-start gap-2 rounded-md px-2 py-1.5 text-sm',
                  r.entry.id === chosen ? 'bg-sidebar-row-active' : r.entry.id === activeId ? 'bg-sidebar-row-hover' : '')}>
                <Icon aria-hidden className="mt-0.5 size-icon-sm shrink-0 text-sidebar-muted-foreground" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex min-w-0 items-baseline gap-2">
                    <span className="min-w-0 flex-1 truncate" title={r.entry.title}>{r.entry.title}</span>
                    {/* The value is set apart (as in ⌘K), so it reads as the setting's state, not more of its name. */}
                    {r.value ? <span data-setting-value className="max-w-1/2 shrink-0 truncate rounded-sm border border-sidebar-border px-1.5 text-xs text-sidebar-muted-foreground" title={r.value}>{r.value}</span> : null}
                  </span>
                  {r.where ? <span className="line-clamp-2 text-xs text-sidebar-muted-foreground" title={r.where}>{r.where}</span> : null}
                </span>
              </div>
              );
            })}
          </div>
        )
      ) : null}
    </div>
  );
}
