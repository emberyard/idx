import { PRODUCT_NAME, QUIT_GUARD, UPDATE_PILL, UPDATE_RESTART_SHEET } from '#config';
import { useEffect, useRef } from 'react';
import { preload } from '../host/preload';
import { useClientOr, useIdxStoreOr } from '../store/context';
import { restartFacts } from './restartFacts';
import { Button, Loader, Popover } from '../ui';
import { carryOnSetting, checkChats, closeSheet, disarmUpdate, keepsRunning, retryCheck, setInstalling, showChats, showUnknown, stateWord, useRestartSheet } from './restartSheetState';

const S = UPDATE_RESTART_SHEET;

/** The window already asked the person, so main shows no native question. Resolves when declined or failed; on success the app quits first. */
async function installNow(): Promise<void> {
  setInstalling();
  try { await preload().update.install({ confirmed: true }); } finally { closeSheet(); }
}

/**
 * ticket 1558: what "Restart to Update" opens. It is on screen in the same frame as the click ("Checking chats…"), then lists the chats that are
 * working or waiting. Cancel has the focus and is the answer to Esc; nothing here installs by itself except "Update when they finish", which the
 * person armed with a click and can cancel. Mounted once per window.
 */
export function RestartSheet() {
  const client = useClientOr();
  const store = useIdxStoreOr();
  const s = useRestartSheet();
  const cancel = useRef<HTMLButtonElement>(null);
  const anchor = useRef<HTMLElement | null>(null);
  anchor.current = s.anchor;
  const asking = s.stage === 'checking';

  // One ask per click. A late answer to an earlier ask is dropped (run changed); a closed sheet drops it too.
  useEffect(() => {
    if (!asking || !client) return;
    let live = true;
    void (async () => {
      // ticket 1838: nothing is cut by this restart, so there is nothing to list. Not `confirmed`: main looks again and asks itself if that changed.
      const update = await preload().update.getStatus().catch(() => null);
      if (!live) return;
      if (update?.state === 'ready' && update.keepsChats) { setInstalling(); try { await preload().update.install(); } finally { closeSheet(); } return; }
      const chats = await checkChats(client, undefined, { scheduled: true });
      if (!live) return;
      if (chats === null) { showUnknown(); return; }
      if (chats.length === 0) { void installNow(); return; }
      void Promise.all([carryOnSetting(client), keepsRunning(client)]).then(([carryOn, keeps]) => {
        if (!live) return;
        showChats(chats, { carryOn, keeps, jobsStop: store ? restartFacts(store.getState()).jobsStop : 0 });
      });
    })();
    return () => { live = false; };
  }, [asking, s.run, client]);

  // "Update when they finish": ask the host again and again; install only on a clear "nobody working, nobody waiting". No answer keeps waiting.
  useEffect(() => {
    if (!s.armed || !client) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async (): Promise<void> => {
      const chats = await checkChats(client);
      if (!live) return;
      if (chats !== null && chats.length === 0) {
        disarmUpdate();
        try { await preload().update.install({ confirmed: true }); } catch { /* the update stays ready; the button offers it again */ }
        return;
      }
      timer = setTimeout(() => { void tick(); }, chats === null ? S.armedRetryMs : S.armedPollMs);
    };
    void tick();
    return () => { live = false; clearTimeout(timer); };
  }, [s.armed, client]);

  const open = s.stage !== 'closed';
  return (
    <Popover open={open} onOpenChange={(o) => { if (!o) closeSheet(); }} anchorRef={anchor} label={S.label} side="bottom" align="end" focus={s.quiet ? 'stay' : 'in'} initialFocusRef={cancel} className="w-96 max-w-[calc(100vw-1rem)]">
      <div className="flex flex-col gap-2 p-3" data-testid="restart-sheet" data-stage={s.stage}>
        {s.stage === 'checking' ? (
          <p className="flex items-center gap-2 type-ui text-foreground" role="status"><Loader className="size-icon-status" />{S.checking}</p>
        ) : null}
        {s.stage === 'installing' ? (
          <p className="flex items-center gap-2 type-ui text-foreground" role="status"><Loader className="size-icon-status" />{UPDATE_PILL.restarting}</p>
        ) : null}
        {s.stage === 'chats' ? (
          <>
            <h2 className="header-title">{S.title(PRODUCT_NAME)}</h2>
            <p className="type-meta text-muted-foreground">{S.lead}</p>
            <ul className="flex flex-col" data-testid="restart-sheet-chats">
              {s.chats.slice(0, S.maxListed).map((c) => (
                <li key={c.id} className="flex min-h-control items-center gap-2 type-ui">
                  <span className="min-w-0 flex-1 truncate text-foreground">{c.title}</span>
                  <span className="shrink-0 type-meta text-muted-foreground">{stateWord(c, s.carryOn)}</span>
                </li>
              ))}
              {s.chats.length > S.maxListed ? <li className="type-meta text-muted-foreground">{S.more(s.chats.length - S.maxListed)}</li> : null}
            </ul>
            {s.jobsStop > 0 ? <p data-testid="restart-sheet-jobs" className="type-ui text-foreground">{S.jobsStop(s.jobsStop)}</p> : null}
            {s.keeps.length > 0 ? (
              <div data-testid="restart-sheet-keeps" className="flex flex-col">
                <p className="type-meta text-muted-foreground">{QUIT_GUARD.keepsRunningHeader}</p>
                <ul>{s.keeps.slice(0, S.maxListed).map((k) => <li key={k} className="min-h-control truncate type-ui text-foreground">{k}</li>)}</ul>
                {s.keeps.length > S.maxListed ? <p className="type-meta text-muted-foreground">{QUIT_GUARD.keepsRunningMore(s.keeps.length - S.maxListed)}</p> : null}
              </div>
            ) : null}
            <p data-testid="restart-sheet-after" className="type-meta text-muted-foreground">{s.carryOn ? S.afterOn : S.afterOff}</p>
          </>
        ) : null}
        {s.stage === 'unknown' ? (
          <>
            <h2 className="header-title">{QUIT_GUARD.unknownMessage}</h2>
            <p className="type-meta text-muted-foreground">{QUIT_GUARD.unknownDetail}</p>
            <Button size="sm" variant="secondary" data-testid="restart-sheet-retry" onClick={retryCheck}>{S.retry}</Button>
            <Button size="sm" variant="secondary" data-testid="restart-sheet-anyway" onClick={() => void installNow()}>{S.restartAnyway}</Button>
          </>
        ) : null}
        {s.stage === 'installing' ? null : (
          <div className="flex items-center justify-end gap-2">
            <Button ref={cancel} size="sm" variant="secondary" data-testid="restart-sheet-cancel" onClick={closeSheet}>{S.cancel}</Button>
            {s.stage === 'chats' ? <Button size="sm" data-testid="restart-sheet-now" onClick={() => void installNow()}>{S.restartNow}</Button> : null}
          </div>
        )}
      </div>
    </Popover>
  );
}
