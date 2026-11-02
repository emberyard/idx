import { AGENT_CHOICE_LABEL, FIRST_RUN, NEW_CHAT_CLI, type StartCliId } from '#config';
import { brandIconForAgent } from '@idx/protocol/brand-icons';
import { BrandIcon } from '../ui/BrandIcon';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { preload } from '../host/preload';
import { useLab } from '../store/labs';
import { useClient, useIdx } from '../store/context';
import { useTheme } from '../theme/theme';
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
  const [claude, gemini, grok, cursor] = await Promise.all([ask(call('claude.check', {})), ask(call('gemini.check', {})), ask(call('grok.check', {})), ask(call('cursor.check', {}))]);
  return { claude, gemini, grok, cursor };
}

/** First run: which CLIs are installed and signed in (read-only), the CLI new chats start with, the theme and the data folder. Skippable. */
export function FirstRunSetup() {
  const pending = useFirstRunPending();
  const client = useClient();
  const resolved = useTheme((t) => t.resolved);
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
                <li key={c.id} data-cli={c.id} data-state={c.state} className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="inline-flex items-center gap-1.5">{brandIconForAgent(c.id) ? <BrandIcon id={brandIconForAgent(c.id)!} size="icon-sm" /> : null}{AGENT_CHOICE_LABEL[c.id]}{c.version ? <span className="ml-1 text-xs text-muted-foreground">{c.version}</span> : null}</span>
                  <span className="text-xs text-muted-foreground" title={c.state === 'ok' ? undefined : C.nextStep[c.state]}>{C.state[c.state]}</span>
                </li>
              ))}
            </ul>
          )}
          {list !== null && ready.length === 0 ? <p data-none-ready className="text-xs text-muted-foreground">{C.noneReady}</p> : null}
          <div><Button size="xs" variant="outline" onClick={check}>{C.checkAgain}</Button></div>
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
        <section aria-label={C.themeHeading} className="flex flex-col gap-1">
          <h3 className="text-xs font-medium text-muted-foreground">{C.themeHeading}</h3>
          <p className="text-xs">{C.themeLine(resolved)} <span className="text-muted-foreground">{C.themeChange}</span></p>
        </section>
        <section aria-label={C.dataHeading} className="flex flex-col gap-1">
          <h3 className="text-xs font-medium text-muted-foreground">{C.dataHeading}</h3>
          <p className="break-all text-xs" data-data-dir>{dataDir ?? C.dataUnknown}</p>
          <p className="text-xs text-muted-foreground">{C.dataHint}</p>
        </section>
        <div className="flex justify-end gap-2">
          <Button ref={skip} variant="outline" onClick={close}>{C.skip}</Button>
          <Button onClick={close}>{C.done}</Button>
        </div>
      </div>
    </Dialog>
  );
}
