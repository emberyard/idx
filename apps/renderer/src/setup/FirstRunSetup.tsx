import { AGENT_CHOICE_LABEL, FIRST_RUN, NEW_CHAT_CLI, type StartCliId } from '#config';
import { brandIconForAgent } from '@idx/protocol/brand-icons';
import { BrandIcon } from '../ui/BrandIcon';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLab } from '../store/labs';
import { useActions, useClient, useIdx } from '../store/context';
import { copyText } from '../lib/clipboard';
import { usePrefs } from '../theme/prefs';
import { Check, Copy } from 'lucide-react';
import { Button, Dialog, Fold, IconButton, Segmented } from '../ui';
import { CapabilityCatalogue, markCapabilitiesSeen } from '../settings/pages/capabilities';
import { BringIn } from '../settings/Toolbox';
import { ClaudeSignInsFirstRun } from '../accounts/ClaudeSignInsOnMac';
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
      <code className="min-w-0 flex-1 truncate type-code text-foreground" title={`${C.installRun} ${command}`}>{command}</code>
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
  // Installed CLIs (ready, signed out, old build) are listed; the rest (not installed, or a check that failed) wait behind one row.
  const present = useMemo(() => (list ?? []).filter((c) => c.state !== 'missing' && c.state !== 'unknown'), [list]);
  const missing = useMemo(() => (list ?? []).filter((c) => c.state === 'missing' || c.state === 'unknown'), [list]);
  if (!pending) return null;
  const close = (): void => { markCapabilitiesSeen(); usePrefs.getState().update({ firstRunSeen: true }); };
  const pick = (id: StartCliId): void => usePrefs.getState().update({ newChatCli: id });
  return (
    <Dialog open onOpenChange={(o) => { if (!o) close(); }} title={C.title} description={C.intro} initialFocusRef={skip}>
      <div className="flex flex-col gap-4 p-4 type-ui" data-first-run>
        <section aria-label={C.cliHeading} className="flex flex-col gap-1">
          <h3 className="group-label text-muted-foreground">{C.cliHeading}</h3>
          {list === null ? <p className="text-muted-foreground">{C.checking}</p> : (
            <>
              {present.length > 0 ? <ul className="flex flex-col">{present.map((c) => <CliRow key={c.id} c={c} />)}</ul> : null}
              {ready.length === 0 ? <p data-none-ready className="text-muted-foreground">{C.noneReady}</p> : null}
              {missing.length > 0 ? (
                <Fold defaultOpen={present.length === 0} label={C.addAnother(missing.length)} data-testid="first-run-missing">
                  <ul className="flex flex-col pt-1">{missing.map((c) => <CliRow key={c.id} c={c} />)}</ul>
                </Fold>
              ) : null}
            </>
          )}
          <div className="pt-1"><Button size="sm" variant="quiet" onClick={check}>{C.checkAgain}</Button></div>
        </section>
        <ClaudeSignInsFirstRun enabled={pending} />
        <BringIn />
        <CapabilityCatalogue />
        {ready.length > 1 ? (
          <section aria-label={C.defaultHeading} className="flex flex-col gap-1">
            <h3 className="group-label text-muted-foreground">{C.defaultHeading}</h3>
            <Segmented label={C.defaultHeading} value={choice} onValueChange={(v) => pick(v as StartCliId)}
              options={[NEW_CHAT_CLI.default, ...ready].map((id) => ({ value: id, label: id === NEW_CHAT_CLI.default ? C.lastUsed : AGENT_CHOICE_LABEL[id as keyof typeof AGENT_CHOICE_LABEL] }))} />
          </section>
        ) : null}
        {/* ticket 925: one way to close (Skip for now) and one next step a first run needs (a first project); ticket 1183: the only filled button. */}
        <div className="-mx-4 -mb-4 flex justify-end gap-2 px-4 py-3">
          <Button ref={skip} variant="quiet" onClick={close}>{C.skip}</Button>
          <Button data-first-run-open-folder onClick={() => { close(); void actions.addFolder(); }}>{C.openFolder}</Button>
        </div>
      </div>
    </Dialog>
  );
}
