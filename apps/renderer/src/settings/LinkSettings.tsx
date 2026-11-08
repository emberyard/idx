import { FILE_OPEN, OPEN_LINKS, OPEN_PLACE, type OpenTab } from '#config';
import { useEditor } from '../lib/editor';
import { uiPlatform } from '../lib/format';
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

/** ticket 365: Settings ▸ General ▸ Open files with: what a click on a file does (the same two ways as links: a click, and ⌘-click for the other). */
export function FileOpenSettings() {
  const C = FILE_OPEN.copy;
  const mode = usePrefs((p) => p.fileOpen);
  const update = usePrefs((p) => p.update);
  const editor = useEditor();
  const pin = usePrefs((p) => p.openPins.file) ?? OPEN_PLACE.home.file;
  const P = OPEN_PLACE.copy;
  return (
    <>
      <Row label={C.setting} description={C.settingHelp(editor.label, mode, uiPlatform())}>
        <Tabs label={C.setting} value={mode} onValueChange={(v) => update({ fileOpen: v })}
          items={FILE_OPEN.modes.map((m) => ({ value: m, label: m === 'editor' ? editor.label : FILE_OPEN.labels[m] }))} />
      </Row>
      {/* ticket 523: the one place a kind of thing may be pinned elsewhere; a kind with a single allowed tab has no setting. */}
      <Row label={P.fileLabel} description={`${P.fileHelp} ${P.noChat}`}>
        <Tabs label={P.fileLabel} value={pin} onValueChange={(v) => update({ openPins: v === OPEN_PLACE.home.file ? {} : { file: v as OpenTab } })}
          items={OPEN_PLACE.allowed.file.map((t: OpenTab) => ({ value: t, label: P.tab[t] ?? t }))} />
      </Row>
    </>
  );
}
