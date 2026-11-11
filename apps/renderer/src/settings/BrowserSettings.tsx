import { BROWSER_ATTACH, BROWSER_PREFS, resolveAttachErrors, resolveSearchTemplate, resolveStartUrl } from '#config';
import { useEffect, useState } from 'react';
import { preload } from '../host/preload';
import { usePrefs } from '../theme/prefs';
import { Button, Input } from '../ui';
import { nullableNumber } from './pages/models';
import { Row } from './parts';
import { NumberRow, TextRow } from './row';

/** ticket 527: keeps main in step with Settings ▸ General ▸ Browser (main decides what a typed address means and what a new tab opens). */
export function useBrowserPrefsSync(): void {
  const search = usePrefs((p) => p.browserSearch);
  const start = usePrefs((p) => p.browserStart);
  useEffect(() => { preload().browser.setPrefs(search, start); }, [search, start]);
}

export function PrefRow({ label, help, value, placeholder, onCommit, onReset, check, invalid, resetLabel = BROWSER_PREFS.copy.reset }: {
  label: string; help: string; value: string | null; placeholder: string; onCommit(v: string): void; onReset(): void; check(v: string): boolean; invalid: string; resetLabel?: string;
}) {
  const [draft, setDraft] = useState(value ?? '');
  useEffect(() => setDraft(value ?? ''), [value]);
  const bad = draft.trim() !== '' && !check(draft);
  const commit = () => { if (!bad) onCommit(draft.trim()); };
  return (
    <Row label={label} description={help}>
      <div className="flex w-full flex-col gap-1">
        <div className="flex items-center gap-2">
          <Input aria-label={label} aria-invalid={bad} value={draft} placeholder={placeholder} onChange={(e) => setDraft(e.target.value)} onBlur={commit}
            onKeyDown={(e) => { if (e.key === 'Enter') commit(); }} />
          {value !== null ? <Button size="xs" variant="secondary" onClick={onReset}>{resetLabel}</Button> : null}
        </div>
        {bad ? <p role="alert" className="text-xs text-error-foreground">{invalid}</p> : null}
      </div>
    </Row>
  );
}

const SEARCH_ENC = {
  read: (raw: unknown): string => (typeof raw === 'string' && raw !== '' ? raw : BROWSER_PREFS.defaultSearch),
  write: (v: string): string | null => (v.trim() === '' || v.trim() === BROWSER_PREFS.defaultSearch ? null : v.trim()),
  default: BROWSER_PREFS.defaultSearch,
};
/** Stored null = the default start page; '' = the app's own start page; anything else an http(s) address. */
const START_ENC = {
  read: (raw: unknown): string => (typeof raw === 'string' ? raw : BROWSER_PREFS.defaultStart),
  write: (v: string): string | null => (v.trim() === BROWSER_PREFS.defaultStart ? null : v.trim()),
  default: BROWSER_PREFS.defaultStart,
};
const ATTACH_ENC = nullableNumber(BROWSER_ATTACH.defaultMaxErrors);

/** Settings ▸ General ▸ Advanced ▸ Browser: the search address, the new-tab page and the console errors a chat gets with a page. */
export function BrowserRows() {
  const C = BROWSER_PREFS.copy;
  const A = BROWSER_ATTACH.copy;
  return (
    <>
      <TextRow k="browserSearch" enc={SEARCH_ENC} placeholder={BROWSER_PREFS.defaultSearch} more={C.searchHelp} validate={(v) => (v.trim() === '' || resolveSearchTemplate(v) === v.trim() ? null : C.invalid)} />
      <TextRow k="browserStart" enc={START_ENC} placeholder={C.placeholderStart} more={C.startHelp} validate={(v) => (v.trim() === '' || resolveStartUrl(v) === v.trim() ? null : C.invalid)} />
      <NumberRow k="browserAttachErrors" enc={ATTACH_ENC} unit="errors" min={0} max={BROWSER_ATTACH.maxErrorsLimit} placeholder={String(BROWSER_ATTACH.defaultMaxErrors)} more={A.settingHelp} />
    </>
  );
}
