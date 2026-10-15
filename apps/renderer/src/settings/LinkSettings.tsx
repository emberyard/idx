import { OPEN_LINKS } from '#config';
import { forgetSite } from '../links/openLink';
import { usePrefs } from '../theme/prefs';
import { Button, Tabs } from '../ui';
import { Row } from './parts';

/** ticket 294: Settings ▸ General ▸ Open links in, and the sites the user chose a side for (never silently permanent: each is listed and removable). */
export function LinkSettings() {
  const C = OPEN_LINKS.copy;
  const mode = usePrefs((p) => p.linkMode);
  const sites = usePrefs((p) => p.linkSites);
  const update = usePrefs((p) => p.update);
  const entries = Object.entries(sites).sort(([a], [b]) => a.localeCompare(b));
  return (
    <>
      <Row label={C.setting} description={C.settingHelp}>
        <Tabs label={C.setting} value={mode} onValueChange={(v) => update({ linkMode: v })}
          items={OPEN_LINKS.modes.map((m) => ({ value: m, label: OPEN_LINKS.labels[m] }))} />
      </Row>
      {entries.length > 0 ? (
        <Row label={C.sitesLabel} description={C.sitesHelp}>
          <ul data-testid="link-sites" className="flex flex-col gap-1">
            {entries.map(([site, way]) => (
              <li key={site} className="flex items-center justify-between gap-3 text-sm">
                <span className="min-w-0 truncate">{site}: {way === 'browser' ? C.siteBrowser : C.sitePanel}</span>
                <Button size="xs" variant="outline" aria-label={`${C.remove} ${site}`} onClick={() => forgetSite(site)}>{C.remove}</Button>
              </li>
            ))}
          </ul>
        </Row>
      ) : null}
    </>
  );
}
