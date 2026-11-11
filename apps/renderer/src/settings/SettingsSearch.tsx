import { SETTINGS_SEARCH } from '#config';
import { Search, X } from 'lucide-react';
import { type KeyboardEvent, useRef } from 'react';
import { cn } from '../lib/cn';
import { IconButton, moveActive, optionDomId } from '../ui';
import { iconNameOf } from './settingsIndex';
import { navIcon } from './navIcons';
import { useSettingsSearch } from './searchStore';
import { useOpenSetting, useSettingSearch, type SettingResult } from './useSettingSearch';

const LIST_ID = 'settings-search-results';

/** The results for the text in the box: the box and the main pane's list both read them. */
function useResults(): { results: SettingResult[]; activeId: string | null } {
  const query = useSettingsSearch((s) => s.query);
  const active = useSettingsSearch((s) => s.active);
  const results = useSettingSearch(query, SETTINGS_SEARCH.boxLimit, true);
  const activeId = results.some((r) => r.entry.id === active) ? active : results[0]?.entry.id ?? null;
  return { results, activeId };
}

/**
 * ticket 935, ticket 1183 r2: the search box at the top of the Settings rail. The rail keeps listing the pages; the matches are listed in the main pane
 * (`SettingsSearchResults`). ↑↓ move, ↵ shows the setting (its page opens, the row scrolls into view, ringed), Esc clears the box.
 */
export function SettingsSearch({ autoFocus = false }: { autoFocus?: boolean }) {
  const C = SETTINGS_SEARCH.copy;
  const input = useRef<HTMLInputElement>(null);
  const query = useSettingsSearch((s) => s.query);
  const { setQuery, setActive, choose: pick, clear } = useSettingsSearch.getState();
  const { results, activeId } = useResults();
  const openSetting = useOpenSetting();
  const options = results.map((r) => ({ id: r.entry.id, label: r.entry.title }));
  const choose = (id: string) => {
    const r = results.find((x) => x.entry.id === id);
    if (!r) return;
    pick(id);
    openSetting(r.entry);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setActive(moveActive(options, activeId, e.key === 'ArrowDown' ? 1 : -1)); }
    else if (e.key === 'Enter' && activeId) { e.preventDefault(); choose(activeId); }
    else if (e.key === 'Escape' && query) { e.preventDefault(); e.stopPropagation(); clear(); }
  };
  const typing = query.trim().length > 0;
  return (
    <div className="flex h-control items-center gap-2 rounded-control border border-field-border bg-background/40 px-2 transition-quick hover:border-foreground/40 has-[:focus-visible]:border-[var(--idx-focus)] has-[:focus-visible]:shadow-[0_0_0_1px_var(--idx-focus)]">
      <Search aria-hidden className="size-icon-sm shrink-0 text-sidebar-muted-foreground" />
      <input ref={input} type="search" autoFocus={autoFocus} aria-label={C.boxLabel} placeholder={C.boxPlaceholder} value={query}
        role="combobox" aria-expanded={typing} aria-controls={LIST_ID} aria-autocomplete="list"
        aria-activedescendant={typing && activeId ? optionDomId(LIST_ID, activeId) : undefined}
        onChange={(e) => setQuery(e.target.value)} onKeyDown={onKeyDown}
        className="h-full min-w-0 flex-1 bg-transparent type-ui outline-none placeholder:text-sidebar-muted-foreground [&::-webkit-search-cancel-button]:hidden" />
      {query ? (
        <IconButton label={C.clear} size="xs" variant="quiet" onClick={() => { clear(); input.current?.focus(); }}>
          <X aria-hidden />
        </IconButton>
      ) : null}
    </div>
  );
}

/** The main pane while the box has text (and nothing is chosen yet): each match with its title, where it lives on one line, and its current value on the right. */
export function SettingsSearchResults() {
  const C = SETTINGS_SEARCH.copy;
  const query = useSettingsSearch((s) => s.query);
  const chosen = useSettingsSearch((s) => s.chosen);
  const { setActive, choose: pick } = useSettingsSearch.getState();
  const { results, activeId } = useResults();
  const openSetting = useOpenSetting();
  if (results.length === 0) {
    return (
      <div role="status" data-testid="settings-search-empty" className="flex flex-col gap-1 py-3 text-sm">
        <p className="break-words">{C.boxEmpty(query.trim())}</p>
        <p className="type-meta text-muted-foreground">{C.boxEmptyHint}</p>
      </div>
    );
  }
  return (
    <div id={LIST_ID} role="listbox" aria-label={C.boxLabel} data-testid="settings-search-results" className="flex flex-col gap-0.5">
      {results.map((r) => {
        const Icon = navIcon(iconNameOf(r.entry));
        return (
          <div key={r.entry.id} id={optionDomId(LIST_ID, r.entry.id)} role="option" aria-selected={r.entry.id === activeId}
            aria-current={r.entry.id === chosen || undefined} data-setting-result={r.entry.id}
            onMouseMove={() => r.entry.id !== activeId && setActive(r.entry.id)} onMouseDown={(e) => e.preventDefault()}
            onClick={() => { pick(r.entry.id); openSetting(r.entry); }}
            className={cn('flex min-h-10 cursor-default items-center gap-3 rounded-md px-3 py-1.5 type-ui', r.entry.id === activeId && 'bg-overlay-hover')}>
            <Icon aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate" title={r.entry.title}>{r.entry.title}</span>
              {r.where ? <span className="truncate type-meta text-muted-foreground" title={r.where}>{r.where}</span> : null}
            </span>
            {r.value ? <span data-setting-value className="max-w-1/3 shrink-0 truncate type-meta text-muted-foreground" title={r.value}>{r.value}</span> : null}
          </div>
        );
      })}
    </div>
  );
}
