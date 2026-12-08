import { editorLabel, type EditorChoice, FILE_OPEN, OPEN_LINKS, OPEN_PLACE, type OpenTab } from '#config';
import { useEditor, useInstalledEditors } from '../lib/editor';
import { uiPlatform } from '../lib/format';
import { forgetSite } from '../links/openLink';
import { usePrefs } from '../theme/prefs';
import { Button } from '../ui';
import { resetToast } from './pages/models';
import { type Choice, type HomeValue, SegmentedRow, SelectRow, SettingRow, useHomeValue } from './row';

const LINK_MODES: readonly Choice<(typeof OPEN_LINKS.modes)[number]>[] = OPEN_LINKS.modes.map((m) => ({ value: m, label: OPEN_LINKS.labels[m] }));

/** ticket 294: Open links in (a Select: the words are longer than a segment), and the sites the person chose a side for: each listed and removable, shown only while there are any. */
export function LinkRows() {
  return <><LinkModeRow /><LinkSitesRow /></>;
}

/** The Open links in choice. */
export function LinkModeRow() {
  return <SelectRow k="linkMode" options={LINK_MODES} more={OPEN_LINKS.copy.settingHelp} />;
}

/** The sites the person chose a side for (nothing while there are none). */
export function LinkSitesRow() {
  const C = OPEN_LINKS.copy;
  const sites = usePrefs((p) => p.linkSites);
  const entries = Object.entries(sites).sort(([a], [b]) => a.localeCompare(b));
  return (
    <>
      {entries.length > 0 ? (
        <SettingRow k="linkSites" more={C.sitesHelp}
          below={(
            <ul data-testid="link-sites" className="flex flex-col">
              {entries.map(([site, way]) => (
                <li key={site} className="group/item flex h-7 items-center justify-between gap-2 type-ui">
                  <span className="min-w-0 truncate">{site}: {way === 'browser' ? C.siteBrowser : C.sitePanel}</span>
                  <Button size="sm" variant="quiet" aria-label={`${C.remove} ${site}`} onClick={() => forgetSite(site)}>{C.remove}</Button>
                </li>
              ))}
            </ul>
          )} />
      ) : null}
    </>
  );
}

/** ticket 365 / 523: what a click on a file does, and the one place a file may be pinned elsewhere. */
export function FileRows() {
  return <><FileOpenRow /><FilePinRow /></>;
}

/** What a click on a file does. */
export function FileOpenRow() {
  const C = FILE_OPEN.copy;
  const editor = useEditor();
  const mode = useHomeValue<(typeof FILE_OPEN.modes)[number]>('fileOpen').value;
  const options: readonly Choice<(typeof FILE_OPEN.modes)[number]>[] = FILE_OPEN.modes.map((m) => ({ value: m, label: m === 'editor' ? editor.label : FILE_OPEN.labels[m] }));
  return <SelectRow k="fileOpen" options={options} more={C.settingHelp(editor.label, mode, uiPlatform())} />;
}

/** The one place a file may be pinned elsewhere. */
export function FilePinRow() {
  const P = OPEN_PLACE.copy;
  const pins: readonly Choice<OpenTab>[] = OPEN_PLACE.allowed.file.map((t: OpenTab) => ({ value: t, label: P.tab[t] ?? t }));
  return <SegmentedRow<OpenTab> k="openPins.file" options={pins} more={`${P.fileHelp} ${P.noChat}`} />;
}

/**
 * "Open in editor" everywhere (files, diff, strip): the system default app until the person picks one of the editors found on this Mac
 * (ticket 1247: the app never picks an editor by itself). Stored null = the system default app.
 */
export function EditorRow() {
  const update = usePrefs((p) => p.update);
  const stored = usePrefs((p) => p.editor);
  const editor = useEditor();
  const installed = useInstalledEditors((s) => s.list);
  const choices: EditorChoice[] = ['default', ...(installed ?? [])];
  const model: HomeValue<EditorChoice> = {
    value: editor.choice, default: 'default', ready: true, changed: stored !== null && stored !== 'default',
    set: (v) => update({ editor: v }),
    reset: (opts) => { const before = stored; update({ editor: null }); if (!opts?.quiet) resetToast('Editor for “Open in editor”', () => update({ editor: before })); },
  };
  const none = installed !== null && installed.length === 0;
  return <SelectRow<EditorChoice> k="editor" model={model} options={choices.map((c) => ({ value: c, label: editorLabel(c) }))} {...(none ? { help: 'No editor found on this Mac, so files open in their default app.' } : {})} />;
}
