import { PRODUCT_NAME, QUIT_GUARD, UPDATE_PILL, UPDATE_RESTART_SHEET } from '#config';
import { type RefObject, useEffect, useRef } from 'react';
import { useArmed } from '../chat/cardFocus';
import { preload } from '../host/preload';
import { useClientOr, useIdxStoreOr } from '../store/context';
import { restartFacts } from './restartFacts';
import { Button, Loader, Popover } from '../ui';
import { checkChats, closeSheet, disarmUpdate, keepsRunning, retryCheck, setInstalling, showChats, showUnknown, stateWord, useRestartSheet } from './restartSheetState';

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
      void keepsRunning(client).then((keeps) => {
        if (!live) return;
        showChats(chats, { keeps, jobsStop: store ? restartFacts(store.getState()).jobsStop : 0 });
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
      // ticket 1926: only a chat's work holds it. A terminal or `!` command may never end; the card says it will stop.
      const chats = (await checkChats(client))?.filter((c) => !c.command) ?? null;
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

  const open = s.stage !== 'closed' && !s.inCard;
  return (
    <Popover open={open} onOpenChange={(o) => { if (!o) closeSheet(); }} anchorRef={anchor} label={S.label} side="bottom" align="end" focus={s.quiet ? 'stay' : 'in'} initialFocusRef={cancel} className="w-96 max-w-[calc(100vw-1rem)]">
      <div className="p-3"><RestartQuestion cancelRef={cancel} /></div>
    </Popover>
  );
}

/**
 * The question itself: in a popover under the pressed control, or in the sidebar's update card in place of its own words and buttons (ticket 1911).
 * One row per chat the restart touches; what is not touched is one line.
 */
export function RestartQuestion({ cancelRef }: { cancelRef?: RefObject<HTMLButtonElement | null> }) {
  const s = useRestartSheet();
  // The rows already name the jobs that stop; this line is for jobs only the window knows about.
  // In the card this button stands where the first Restart now stood: the second half of a double click must not restart.
  const armed = useArmed(s.stage);
  const jobsUnnamed = s.jobsStop > 0 && !s.chats.some((c) => c.cut && c.cut.jobs > 0);
  return (
    <div className="flex flex-col gap-2" data-testid="restart-sheet" data-stage={s.stage}>
      {s.stage === 'checking' ? (
        <p className="flex items-center gap-2 type-ui text-foreground" role="status"><Loader className="size-icon-status" />{S.checking}</p>
      ) : null}
      {s.stage === 'installing' ? (
        <p className="flex items-center gap-2 type-ui text-foreground" role="status"><Loader className="size-icon-status" />{UPDATE_PILL.restarting}</p>
      ) : null}
      {s.stage === 'chats' ? (
        <>
          <h2 className="header-title">{S.title(PRODUCT_NAME)}</h2>
          <ul className="flex flex-col gap-1.5" data-testid="restart-sheet-chats">
            {s.chats.slice(0, S.maxListed).map((c) => (
              <li key={c.id} className="flex flex-col">
                <span className="truncate type-ui text-foreground" title={c.title}>{c.title}</span>
                <span className="type-meta text-muted-foreground">{stateWord(c)}</span>
              </li>
            ))}
            {s.chats.length > S.maxListed ? <li className="type-meta text-muted-foreground">{S.more(s.chats.length - S.maxListed)}</li> : null}
          </ul>
          {jobsUnnamed ? <p data-testid="restart-sheet-jobs" className="type-meta text-muted-foreground">{S.jobsStop(s.jobsStop)}</p> : null}
          {s.keeps.length > 0 ? <p data-testid="restart-sheet-keeps" className="type-meta text-muted-foreground">{QUIT_GUARD.keepsRunning(s.keeps.length)}</p> : null}
          {s.chats.some((c) => !c.waiting && !c.cut && !c.scheduled && !c.command && c.after === 'stops') ? <p data-testid="restart-sheet-after" className="type-meta text-muted-foreground">{S.afterOff}</p> : null}
        </>
      ) : null}
      {s.stage === 'unknown' ? (
        <>
          <h2 className="header-title">{QUIT_GUARD.unknownMessage}</h2>
          <p className="type-meta text-muted-foreground">{QUIT_GUARD.unknownDetail}</p>
        </>
      ) : null}
      {s.stage === 'installing' ? null : (
        <div className="flex flex-wrap items-center gap-2">
          {s.stage === 'chats' ? <Button variant="primary" size="sm" data-testid="restart-sheet-now" onClick={() => { if (!s.inCard || armed()) void installNow(); }}>{S.restartNow}</Button> : null}
          {s.stage === 'unknown' ? <Button variant="primary" size="sm" data-testid="restart-sheet-retry" onClick={retryCheck}>{S.retry}</Button> : null}
          {s.stage === 'unknown' ? <Button size="sm" variant="secondary" data-testid="restart-sheet-anyway" onClick={() => void installNow()}>{S.restartAnyway}</Button> : null}
          <Button ref={cancelRef} size="sm" variant="secondary" data-testid="restart-sheet-cancel" onClick={closeSheet}>{S.cancel}</Button>
        </div>
      )}
    </div>
  );
}
