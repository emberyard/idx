import { BROWSER_PREFS } from '#config';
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
          {value !== null ? <Button size="xs" variant="secondary" onClick={onReset}>{resetLabel}</Button> : null}
        </div>
        {bad ? <p role="alert" className="text-xs text-error-foreground">{invalid}</p> : null}
      </div>
    </Row>
  );
}
