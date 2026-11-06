import { AGENT_CHOICE_LABEL, FIRST_RUN, NEW_CHAT_CLI, type StartCliId } from '#config';
import { brandIconForAgent } from '@idx/protocol/brand-icons';
import { BrandIcon } from '../ui/BrandIcon';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { preload } from '../host/preload';
import { useLab } from '../store/labs';
import { useActions, useClient, useIdx } from '../store/context';
import { copyText } from '../lib/clipboard';
import { usePrefs } from '../theme/prefs';
import { Button, Dialog } from '../ui';
import { type FirstRunChecks, type FirstRunCli, cliStates, isFreshInstall, readyClis } from './firstRun';

const C = FIRST_RUN.copy;

/**
 * ticket 517: true while the first-run card should show: the Labs switch is on, it was not shown before and this is a brand-new data folder
 * (no project, no chat). An existing install never sees it. The macOS permissions walk waits for it.
 */
export function useFirstRunPending(): boolean {
  const on = useLab(FIRST_RUN.labId).allows();
  const seen = usePrefs((p) => p.firstRunSeen);
  // Not before the window finished booting: until then "no project" only means "not loaded yet".
  const fresh = useIdx((s) => s.boot.status === 'ready' && isFreshInstall(Object.keys(s.projects).length, Object.keys(s.sessions).length));
  return on && !seen && fresh;
}

async function readChecks(call: ReturnType<typeof useClient>['call']): Promise<FirstRunChecks> {
  const ask = <T,>(p: Promise<T>): Promise<T | null> => p.then((v) => v, () => null);
  const [claude, gemini, grok, cursor, kimi, opencode, dsh] = await Promise.all([
    ask(call('claude.check', {})), ask(call('gemini.check', {})), ask(call('grok.check', {})), ask(call('cursor.check', {})),
    ask(call('kimi.check', { ignoreSetting: true })), ask(call('opencode.check', { ignoreSetting: true })), ask(call('dsh.check', { ignoreSetting: true })),
  ]);
  return { claude, gemini, grok, cursor, kimi, opencode, dsh };
}

/** A missing CLI's install command: shown with Copy, never run (the card installs nothing). */
function InstallLine({ command }: { command: string }) {
  return (
    <span data-install-command className="flex min-w-0 items-center gap-2 pl-5">
      <code className="min-w-0 flex-1 truncate rounded-sm bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground" title={`${C.installRun} ${command}`}>{command}</code>
      <Button size="xs" variant="ghost" onClick={() => void copyText(command, C.installWhat)}>{C.installCopy}</Button>
    </span>
  );
}

/** First run: which CLIs are installed and signed in (read-only, with install commands to copy), the CLI new chats start with, the data folder, then a first folder. Skippable. */
export function FirstRunSetup() {
  const pending = useFirstRunPending();
  const client = useClient();
  const actions = useActions();
  const choice = usePrefs((p) => p.newChatCli);
  const [list, setList] = useState<FirstRunCli[] | null>(null);
  const [dataDir, setDataDir] = useState<string | null>(null);
  const skip = useRef<HTMLButtonElement>(null);
  const check = useCallback(() => { setList(null); void readChecks(client.call).then((c) => setList(cliStates(c))); }, [client]);
  useEffect(() => { if (pending) check(); }, [pending, check]);
  useEffect(() => { if (pending) preload().obs.diagnostics().then((d) => setDataDir(d.dataDir), () => setDataDir(null)); }, [pending]);
  const ready = useMemo(() => (list ? readyClis(list) : []), [list]);
  if (!pending) return null;
  const close = (): void => usePrefs.getState().update({ firstRunSeen: true });
  const pick = (id: StartCliId): void => usePrefs.getState().update({ newChatCli: id });
  return (
    <Dialog open onOpenChange={(o) => { if (!o) close(); }} title={C.title} description={C.intro} initialFocusRef={skip}>
      <div className="flex flex-col gap-4 p-4 text-sm" data-first-run>
        <section aria-label={C.cliHeading} className="flex flex-col gap-1">
          <h3 className="text-xs font-medium text-muted-foreground">{C.cliHeading}</h3>
          {list === null ? <p className="text-xs text-muted-foreground">{C.checking}</p> : (
            <ul className="flex flex-col gap-1">
              {list.map((c) => (
                <li key={c.id} data-cli={c.id} data-state={c.state} className="flex flex-col gap-1">
                  <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="inline-flex items-center gap-1.5">{brandIconForAgent(c.id) ? <BrandIcon id={brandIconForAgent(c.id)!} size="icon-sm" /> : null}{AGENT_CHOICE_LABEL[c.id]}{c.version ? <span className="ml-1 text-xs text-muted-foreground">{c.version}</span> : null}</span>
                    <span className={c.state === 'ok' ? 'text-xs text-success' : 'text-xs text-muted-foreground'} title={c.state === 'ok' ? undefined : C.nextStep[c.state]}>{C.state[c.state]}</span>
                  </span>
                  {c.state === 'missing' && FIRST_RUN.install[c.id] ? <InstallLine command={FIRST_RUN.install[c.id]!} /> : null}
                </li>
              ))}
            </ul>
          )}
          {list !== null && ready.length === 0 ? <p data-none-ready className="text-xs text-muted-foreground">{C.noneReady}</p> : null}
          <div className="pt-2"><Button size="xs" variant="outline" onClick={check}>{C.checkAgain}</Button></div>
        </section>
        {ready.length > 0 ? (
          <section aria-label={C.defaultHeading} className="flex flex-col gap-1">
            <h3 className="text-xs font-medium text-muted-foreground">{C.defaultHeading}</h3>
            <p className="text-xs text-muted-foreground">{C.defaultHint}</p>
            <div role="radiogroup" aria-label={C.defaultHeading} className="flex flex-wrap gap-2">
              {[NEW_CHAT_CLI.default, ...ready].map((id) => (
                <Button key={id} size="sm" variant={choice === id ? 'primary' : 'outline'} role="radio" aria-checked={choice === id} onClick={() => pick(id as StartCliId)}>
                  {id !== NEW_CHAT_CLI.default && brandIconForAgent(id) ? <BrandIcon id={brandIconForAgent(id)!} size="icon-sm" /> : null}{id === NEW_CHAT_CLI.default ? C.lastUsed : AGENT_CHOICE_LABEL[id as keyof typeof AGENT_CHOICE_LABEL]}
                </Button>
              ))}
            </div>
          </section>
        ) : null}
        <section aria-label={C.dataHeading} className="flex flex-col gap-1">
          <h3 className="text-xs font-medium text-muted-foreground">{C.dataHeading}</h3>
          <p className="break-all text-xs" data-data-dir>{dataDir ?? C.dataUnknown}</p>
          <p className="text-xs text-muted-foreground">{C.dataHint}</p>
        </section>
        {/* ticket 925: one way to close (Skip for now) and one next step a first run needs (a first project); Done and Skip did the same. The row stays
            in view on a short window. The theme line went: it follows the Mac and changing it is not a first-run step. */}
        <div className="sticky bottom-0 -mx-4 -mb-4 flex justify-end gap-2 border-t border-border bg-card px-4 py-3">
          <Button ref={skip} variant="outline" onClick={close}>{C.skip}</Button>
          <Button data-first-run-open-folder onClick={() => { close(); void actions.addFolder(); }}>{C.openFolder}</Button>
        </div>
      </div>
    </Dialog>
  );
}
