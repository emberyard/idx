import { AGENT_CHOICE_LABEL, FIRST_RUN, type StartCliId } from '#config';
import { brandIconForAgent } from '@idx/protocol/brand-icons';
import { BrandIcon } from '../ui/BrandIcon';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLab } from '../store/labs';
import { useActions, useClient, useIdx } from '../store/context';
import { copyText } from '../lib/clipboard';
import { usePrefs } from '../theme/prefs';
import { Check, Copy } from 'lucide-react';
import { Button, Dialog, Fold, IconButton, Segmented, Tooltip } from '../ui';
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
  const [claude, codex, gemini, grok, cursor, kimi, opencode, dsh] = await Promise.all([
    ask(call('claude.check', {})), ask(call('codex.check', { ignoreSetting: true })), ask(call('gemini.check', {})), ask(call('grok.check', {})), ask(call('cursor.check', {})),
    ask(call('kimi.check', { ignoreSetting: true })), ask(call('opencode.check', { ignoreSetting: true })), ask(call('dsh.check', { ignoreSetting: true })),
  ]);
  return { claude, codex, gemini, grok, cursor, kimi, opencode, dsh };
}

/** A missing CLI's install command: shown with an icon Copy inside its field, never run (the card installs nothing). The button says Copied in place for a moment (UX-02). */
function InstallLine({ command, name }: { command: string; name: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = (): void => {
    void navigator.clipboard.writeText(command).then(
      () => { setCopied(true); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setCopied(false), C.copiedMs); },
      () => void copyText(command, C.installWhat), // a refused write says so (a toast), as everywhere else
    );
  };
  return (
    <span data-install-command className="flex min-w-0 items-center gap-1 rounded-md bg-overlay-hover py-0.5 pl-2 pr-0.5">
      <Tooltip bare label={`${C.installRun} ${command}`}><code className="min-w-0 flex-1 truncate type-code text-foreground">{command}</code></Tooltip>
      <IconButton label={`${copied ? C.copied : C.copy}: ${name}`} size="xs" variant="quiet" data-copied={copied || undefined} onClick={copy}>{copied ? <Check aria-hidden /> : <Copy aria-hidden />}</IconButton>
    </span>
  );
}

function CliRow({ c }: { c: FirstRunCli }) {
  const icon = brandIconForAgent(c.id);
  const note = c.state === 'ok' ? null : c.state === 'missing' ? (FIRST_RUN.install[c.id] ? null : C.installYourself) : C.nextStep[c.state];
  return (
    <li data-cli={c.id} data-state={c.state} className="flex flex-col gap-1 py-1">
      <span className="flex min-h-control-xs items-center justify-between gap-3">
        <span className="inline-flex min-w-0 items-center gap-2 text-foreground">{icon ? <BrandIcon id={icon} size="icon-sm" /> : null}<span className="truncate">{AGENT_CHOICE_LABEL[c.id]}</span>{c.version ? <span className="text-muted-foreground">{c.version}</span> : null}</span>
        <span className="shrink-0 text-muted-foreground">{C.state[c.state]}</span>
      </span>
      {note ? <span className="text-muted-foreground">{note}</span> : null}
      {c.state === 'missing' && FIRST_RUN.install[c.id] ? <InstallLine command={FIRST_RUN.install[c.id]!} name={AGENT_CHOICE_LABEL[c.id]} /> : null}
      {c.state === 'missing' && FIRST_RUN.needsNode[c.id] ? <span data-needs-node className="text-muted-foreground">{FIRST_RUN.needsNode[c.id]}</span> : null}
    </li>
  );
}

/**
 * First run: the smallest path from launch to a first chat. Which CLIs are installed and signed in (read-only), the CLIs that are not installed behind one
 * "Add another CLI" row with their install commands to copy, the CLI new chats start with (only when there is a choice), then a folder. Skippable. ticket 1183.
 */
export function FirstRunSetup() {
  const pending = useFirstRunPending();
  const client = useClient();
  const actions = useActions();
  const choice = usePrefs((p) => p.newChatCli);
  const [list, setList] = useState<FirstRunCli[] | null>(null);
  const skip = useRef<HTMLButtonElement>(null);
  const check = useCallback(() => { setList(null); void readChecks(client.call).then((c) => setList(cliStates(c))); }, [client]);
  useEffect(() => { if (pending) check(); }, [pending, check]);
  const ready = useMemo(() => (list ? readyClis(list) : []), [list]);
  // Installed CLIs are listed, also one found whose sign-in could not be checked (ticket 1958: it has a version). The rest (not installed, or no
  // answer at all) wait behind one row.
  const aside = (c: FirstRunCli): boolean => c.state === 'missing' || (c.state === 'unknown' && !c.version);
  const present = useMemo(() => (list ?? []).filter((c) => !aside(c)), [list]);
  const missing = useMemo(() => (list ?? []).filter(aside), [list]);
  if (!pending) return null;
  // ticket 1438: what the default picker shows; a stored choice that is not a ready agent (the stock "Last used") reads as the first ready one.
  const startWith: StartCliId | undefined = (ready as readonly StartCliId[]).includes(choice) ? choice : ready[0];
  const close = (): void => {
    // ticket 1438: a fresh install starts new chats on a ready agent (the one shown chosen, or the only one), never "Last used" of nothing.
    usePrefs.getState().update({ firstRunSeen: true, ...(startWith && startWith !== choice ? { newChatCli: startWith } : {}) });
  };
  const pick = (id: StartCliId): void => usePrefs.getState().update({ newChatCli: id });
  return (
    <Dialog open onOpenChange={(o) => { if (!o) close(); }} title={C.title} description={C.intro} initialFocusRef={skip} unasked>
      <div className="flex flex-col gap-4 p-4 type-ui" data-first-run>
        <section aria-label={C.cliHeading} className="flex flex-col gap-1">
          <h3 className="group-label text-muted-foreground">{C.cliHeading}</h3>
          {list === null ? <p className="text-muted-foreground">{C.checking}</p> : (
            <>
              {present.length > 0 ? <ul className="flex flex-col">{present.map((c) => <CliRow key={c.id} c={c} />)}</ul> : null}
              {ready.length === 0 && !present.some((c) => c.state === 'unknown') ? <p data-none-ready className="text-muted-foreground">{C.noneReady}</p> : null}
              {missing.length > 0 ? (
                <Fold defaultOpen={present.length === 0} label={C.addAnother(missing.length)} data-testid="first-run-missing">
                  <ul className="flex flex-col pt-1">{missing.map((c) => <CliRow key={c.id} c={c} />)}</ul>
                </Fold>
              ) : null}
            </>
          )}
          <div className="pt-1"><Button size="sm" variant="quiet" onClick={check}>{C.checkAgain}</Button></div>
        </section>
        {/* ticket 1438: a fresh install has used nothing, so "Last used" is not offered here; the first ready agent is shown chosen (and kept on close). */}
        {ready.length > 1 ? (
          <section aria-label={C.defaultHeading} className="flex flex-col gap-1">
            <h3 className="group-label text-muted-foreground">{C.defaultHeading}</h3>
            <Segmented label={C.defaultHeading} value={startWith ?? null} onValueChange={(v) => pick(v as StartCliId)}
              options={ready.map((id) => ({ value: id, label: AGENT_CHOICE_LABEL[id] }))} />
          </section>
        ) : null}
        {/* ticket 1437: the card is one short screen. Switches, imports and extra accounts are one link away, not 40 rows here. */}
        <p data-first-run-more className="text-muted-foreground">
          {C.moreHint}{' '}
          <Button size="sm" variant="quiet" onClick={() => { close(); actions.openSettings('capabilities'); }}>{C.moreInSettings}</Button>
        </p>
        {/* ticket 925: one way to close (Skip for now) and one next step a first run needs (a first project); ticket 1183: the only filled button. */}
        <div className="-mx-4 -mb-4 flex justify-end gap-2 px-4 py-3">
          <Button ref={skip} variant="quiet" onClick={close}>{C.skip}</Button>
          <Button variant="primary" data-first-run-open-folder onClick={() => { close(); void actions.addFolder(); }}>{C.openFolder}</Button>
        </div>
      </div>
    </Dialog>
  );
}
