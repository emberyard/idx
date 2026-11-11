import { OPEN_LINKS } from '#config';
import { useEffect, useRef, useState } from 'react';
import { useActions, useIdxStore } from '../store/context';
import { Button, Check, Dialog } from '../ui';
import { redactUrl, siteOf } from './classify';
import { rememberSite, setPanelOpener, useLinkAsk, openLink } from './openLink';

/** ticket 294: wires "Open in built-in browser" to the Browser panel of the project in front. Renders nothing. */
export function LinkBridge() {
  const actions = useActions();
  const store = useIdxStore();
  useEffect(() => {
    setPanelOpener((url) => {
      const pid = store.getState().activeProjectId;
      if (!pid) return false;
      actions.openUrlInPanel(pid, url);
      return true;
    });
    return () => setPanelOpener(null);
  }, [actions, store]);
  return null;
}

/**
 * ticket 294: "Ask each time". A small chooser for the link just clicked: the built-in browser or your own, and an optional
 * "Remember for <site>" (stored per user, listed and removable in Settings ▸ General). Esc closes it and opens nothing.
 */
export function LinkChooser() {
  const pending = useLinkAsk((s) => s.pending);
  const close = useLinkAsk((s) => s.close);
  const [remember, setRemember] = useState(false);
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (pending) setRemember(false); }, [pending]);
  const C = OPEN_LINKS.copy;
  const site = pending ? siteOf(pending.url) : null;
  const choose = (way: 'panel' | 'browser') => {
    if (!pending) return;
    if (remember && site) rememberSite(site, way);
    const { url, openInPanel } = pending;
    close();
    openLink(url, { how: way, openInPanel });
  };
  return (
    <Dialog open={pending !== null} onOpenChange={(o) => { if (!o) close(); }} title={C.chooserTitle} description={pending ? redactUrl(pending.url) : ''} initialFocusRef={first}>
      <div data-testid="link-chooser" className="flex flex-col gap-3 p-4 pt-0">
        {site ? (
          <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
            <Check checked={remember} onChange={(e) => setRemember(e.target.checked)} aria-label={C.chooserRemember(site)} />
            {C.chooserRemember(site)}
          </label>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button ref={first} variant="primary" size="sm" onClick={() => choose('panel')}>{C.chooserPanel}</Button>
          <Button variant="secondary" size="sm" onClick={() => choose('browser')}>{C.chooserBrowser}</Button>
        </div>
      </div>
    </Dialog>
  );
}
