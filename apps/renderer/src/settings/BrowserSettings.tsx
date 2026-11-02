import { BROWSER_ATTACH, BROWSER_PREFS, resolveAttachErrors, resolveSearchTemplate, resolveStartUrl } from '#config';
import { useEffect, useState } from 'react';
import { preload } from '../host/preload';
import { usePrefs } from '../theme/prefs';
import { Button, Input } from '../ui';
import { Row } from './parts';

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
          {value !== null ? <Button size="xs" variant="outline" onClick={onReset}>{resetLabel}</Button> : null}
        </div>
        {bad ? <p role="alert" className="text-xs text-error-foreground">{invalid}</p> : null}
      </div>
    </Row>
  );
}

/** Settings ▸ General ▸ Browser: the search address and the new-tab page, each with its default and Reset to default. */
export function BrowserSettings() {
  const C = BROWSER_PREFS.copy;
  const A = BROWSER_ATTACH.copy;
  const search = usePrefs((p) => p.browserSearch);
  const start = usePrefs((p) => p.browserStart);
  const update = usePrefs((p) => p.update);
  const attachErrors = usePrefs((p) => p.browserAttachErrors);
  return (
    <>
      <PrefRow label={C.searchLabel} help={C.searchHelp} value={search} placeholder={BROWSER_PREFS.defaultSearch} invalid={C.invalid}
        check={(v) => resolveSearchTemplate(v) === v.trim()} onCommit={(v) => update({ browserSearch: v === '' || v === BROWSER_PREFS.defaultSearch ? null : v })} onReset={() => update({ browserSearch: null })} />
      <PrefRow label={C.startLabel} help={C.startHelp} value={start} placeholder={BROWSER_PREFS.defaultStart} invalid={C.invalid}
        check={(v) => resolveStartUrl(v) === v.trim()} onCommit={(v) => update({ browserStart: v === BROWSER_PREFS.defaultStart ? null : v })} onReset={() => update({ browserStart: null })} />
      <PrefRow label={A.settingLabel} help={A.settingHelp} value={attachErrors === null ? null : String(attachErrors)} placeholder={String(BROWSER_ATTACH.defaultMaxErrors)} invalid={A.settingInvalid(BROWSER_ATTACH.maxErrorsLimit)}
        check={(v) => /^\d+$/.test(v.trim()) && resolveAttachErrors(Number(v)) === Number(v)} onCommit={(v) => update({ browserAttachErrors: v === '' || Number(v) === BROWSER_ATTACH.defaultMaxErrors ? null : Number(v) })} onReset={() => update({ browserAttachErrors: null })} />
    </>
  );
}
