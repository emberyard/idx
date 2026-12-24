import { useEffect } from 'react';
import { preload } from '../host/preload';
import { usePrefs } from '../theme/prefs';

/** ticket 527: keeps main in step with the browser choices (main decides what a typed address means and what a new tab opens). */
export function useBrowserPrefsSync(): void {
  const search = usePrefs((p) => p.browserSearch);
  const start = usePrefs((p) => p.browserStart);
  useEffect(() => { preload().browser.setPrefs(search, start); }, [search, start]);
}
