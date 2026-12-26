import { ChevronDown } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AGENT_CHOICE_LABEL, AGENT_UPDATES, CLI_CHIP, CLI_READINESS, FIRST_RUN, TERMINAL_START } from '#config';
import { classifyStartFailure, START_FAILURE, type StartFailureKind } from '@idx/protocol/config-start-failure';
import { failureClassOf } from '@idx/protocol/config-incidents';
import { useSignInCheck } from '../chat/StopErrorCard';
import { copyText } from '../lib/clipboard';
import { ModelPicker } from '../composer/Pickers';
import { chatTerminalToggle } from '../chat/chatTerminalToggle';
import { ChatScopeProvider } from '../store/chatScope';
import { useActions, useClient, useIdx } from '../store/context';
import { startUpdate } from '../shell/UpdateCentre';
import { useCentre } from '../shell/updateCentreState';
import { agentChoiceOf, canStartInTerminal, isMetered } from '../store/profiles';
import { useTryHideRev } from '../compare/tryHide';
import { projectChats } from '../store/selectors';
import { Button, DropdownMenu, type MenuEntry } from '../ui';
import { noteStartFailure } from './failedStarts';
import { StartFailureView, type FailureExit } from './StartFailureView';

const C = START_FAILURE.copy;

/** The command to install a CLI (the one table the first-run card reads; it only ever shows it, never runs it). */
const needsNodeOf = (cli: string): string | null => (FIRST_RUN.needsNode as Readonly<Record<string, string | undefined>>)[cli] ?? null;
const installCommandOf = (cli: string): string | null => (FIRST_RUN.install as Readonly<Record<string, string | undefined>>)[cli] ?? null;

/**
 * ticket 531: the failure screen of a chat that did not start or could not be picked up again (terminal start, chat start, resume).
 * `onRetry` runs the same start again. Everything else is built here from the chat's own facts: the account, its surface and the
 * chats beside it. Registers the failure so New chat never reopens the same CLI.
 */
export function StartFailure({ sessionId, message, kind: kindIn, surface, onRetry, retrying = false, canSwitch = true }: {
  sessionId: string | null;
  message: string;
  kind?: StartFailureKind | undefined;
  surface: 'terminal' | 'chat';
  onRetry: () => void;
  retrying?: boolean | undefined;
  /** False for a chat that exists only as a terminal (Antigravity): there is no other surface to switch to. */
  canSwitch?: boolean | undefined;
}) {
  const actions = useActions();
  const client = useClient();
  const centre = useCentre();
  const classified = kindIn ?? classifyStartFailure(message);
  const session = useIdx((s) => (sessionId ? s.sessions[sessionId] : undefined));
  const profiles = useIdx((s) => s.profiles);
  const sessions = useIdx((s) => s.sessions);
  const pending = useIdx((s) => s.pendingArchive);
  const draftProfileId = useIdx((s) => s.draft.profileId);
  const profile = profiles.find((p) => p.id === (session?.profileId ?? draftProfileId));
  const cli = profile ? agentChoiceOf(profile) : 'claude';
  // ticket 1745: the same rule as the chat stop card (ticket 1743): "not signed in" is a claim until the account's own status says so.
  const signInCheck = useSignInCheck(profile?.id, classified === 'not-signed-in', message);
  const SI = C.signIn;
  const accountName = profile?.label ?? SI.thisAccount;
  const kind: StartFailureKind = classified === 'not-signed-in' && signInCheck !== 'signed-out' ? 'unknown' : classified;
  const cliName = AGENT_CHOICE_LABEL[cli];
  const activeProjectId = useIdx((s) => s.activeProjectId);
  const projectId = session?.projectId ?? activeProjectId;
  // A start that never made a chat is keyed by its account, so New chat still avoids it.
  const failureKey = sessionId ?? (profile ? `draft:${profile.id}` : null);
  useEffect(() => { if (failureKey && profile && kind !== 'ended') noteStartFailure({ sessionId: failureKey, profileId: profile.id, projectId: projectId ?? activeProjectId, kind }); }, [failureKey, profile?.id, projectId, kind]); // eslint-disable-line react-hooks/exhaustive-deps

  // ticket 1853: the code names what happened (a class the app knows), not the screen's catch-all; an unconfirmed sign-in claim keeps its own word.
  const incidentKind = classified === 'not-signed-in' && kind === 'unknown' ? 'auth-unconfirmed' : failureClassOf({ message, kind });
  // ticket 1846: every failure screen shown is one incident row (the reason kind is the code; the message is never sent).
  useEffect(() => {
    if (kind === 'ended') return // ticket 1862: it did start
    void client.call('incidents.record', { kind: 'start-failure', code: `${surface}.${incidentKind}`, ...(sessionId ? { sessionId } : {}), ...(projectId ? { projectId } : {}) }).catch(() => undefined);
  }, [sessionId, kind, surface]); // eslint-disable-line react-hooks/exhaustive-deps

  // Back: the newest other chat of this project that did not fail, else the Projects page.
  const hideRev = useTryHideRev();
  const previous = useMemo(() => {
    if (!projectId) return undefined;
    return projectChats({ sessions, pendingArchive: pending }, projectId).find((x) => x.id !== sessionId && x.status !== 'error');
  }, [sessions, pending, projectId, sessionId, hideRev]);
  const back = () => { if (projectId && previous) actions.selectSession(projectId, previous.id); else actions.openProjects(); };

  // Fix it here: a model problem re-runs the start by itself once a model is picked.
  const modelNow = useIdx((s) => (sessionId ? s.sessions[sessionId]?.model : s.draft.model) ?? undefined);
  const firstModel = useRef(modelNow);
  useEffect(() => { if (kind === 'no-model' && modelNow && modelNow !== firstModel.current) { firstModel.current = modelNow; onRetry(); } }, [kind, modelNow]); // eslint-disable-line react-hooks/exhaustive-deps
  const [busy, setBusy] = useState(false);
  const info = START_FAILURE.kinds[kind];
  const checked = classified === 'not-signed-in' && signInCheck !== 'signed-out'
    ? signInCheck === 'signed-in' ? { title: SI.stillSignedInTitle, reason: SI.stillSignedIn(accountName) }
      : signInCheck === 'unknown' ? { title: SI.couldNotCheckTitle, reason: SI.couldNotCheck(accountName) }
        : { title: SI.checkingTitle, reason: SI.checking(accountName) }
    : undefined;
  const install = installCommandOf(cli);
  let fix: FailureExit | null = null;
  let fixBody: ReactNode = null;
  if (info.fix === 'model') {
    fixBody = (
      <>
        <span>{info.fixHint}</span>
        <ChatScopeProvider value={{ sessionId: sessionId ?? null, focused: true, column: 0, columns: 1, rail: false }}><ModelPicker /></ChatScopeProvider>
      </>
    );
  } else if (info.fix === 'install') {
    fix = { label: C.setPath, onClick: () => actions.openSettings('profiles', { reveal: { key: `${cli}Path` } }) };
    fixBody = (
      <>
        <span>{info.fixHint}</span>
        {install ? <code className="select-all rounded-md bg-muted px-2 py-1 font-mono text-foreground">{install}</code> : null}
        {needsNodeOf(cli) ? <span data-testid="start-failure-needs-node">{needsNodeOf(cli)}</span> : null}
        {install ? <Button size="sm" variant="secondary" data-testid="start-failure-copy-install" onClick={() => void copyText(install, 'Install command')}>{C.installCopy}</Button> : null}
        <span>{CLI_READINESS.neverAuto}</span>
      </>
    );
  } else if (info.fix === 'sign-in') {
    const steps = (CLI_READINESS.signInSteps as Readonly<Record<string, string>>)[cli] ?? C.signInGeneric;
    fix = { label: C.openAccounts, onClick: () => actions.openSettings('profiles') };
    fixBody = <><span>{steps}</span><span>{CLI_READINESS.neverAuto}</span></>;
  } else if (info.fix === 'trust') {
    fixBody = <><span>{info.fixHint}</span><span>{TERMINAL_START.copy.trustNote}</span></>;
  } else if (info.fix === 'continue-sign-in' && sessionId) {
    fix = { label: info.fixLabel, busy, onClick: () => { setBusy(true); void actions.continueOnSignIn(sessionId).finally(() => setBusy(false)); } };
    fixBody = <span>{info.fixHint}</span>;
  } else if (info.fix === 'project-folder' && sessionId) {
    // Never runs in the shared folder by itself: only this click starts the chat there (this chat only).
    fix = { label: info.fixLabel, busy, onClick: () => { setBusy(true); void actions.startInProjectFolder(sessionId).catch(() => undefined).finally(() => setBusy(false)); } };
    fixBody = <><span>{info.reason}</span><span>{info.fixHint}</span></>;
  } else if (info.fix === 'update') {
    // ticket 1706: a network or TLS error and a newer version of this agent is known: one click updates it (the update centre's own run).
    const row = centre.agents.rows.find((r) => r.id === cli && r.mode === 'auto');
    if (row) {
      const updating = busy || row.status === 'updating' || centre.agents.running;
      fix = { label: C.updateAgent(cliName), busy: updating, onClick: () => { setBusy(true); void startUpdate(client, [row.id], false).finally(() => setBusy(false)); } };
      fixBody = (
        <>
          <span>{info.fixHint}</span>
          <span className="type-code tabular-nums" data-testid="start-failure-update-versions">{row.installed} → {row.available}</span>
          {row.major ? <span data-testid="start-failure-update-major">{AGENT_UPDATES.major.badge}. {AGENT_UPDATES.major.hint}</span> : null}
          {row.status === 'updated' ? <span data-testid="start-failure-update-done">{C.updateDone(cliName)}</span> : null}
          {row.status === 'failed' && row.error ? <span data-testid="start-failure-update-failed">{C.updateFailed(row.error)}</span> : null}
        </>
      );
    }
  } else if (info.fix === 'start-over' && sessionId && cli === 'claude') {
    fix = { label: info.fixLabel, busy, onClick: () => { setBusy(true); void actions.startChatOver(sessionId).then(onRetry, () => undefined).finally(() => setBusy(false)); } };
    fixBody = <span>{info.fixHint}</span>;
  }

  if (checked && signInCheck === 'unknown') fix = { label: C.openAccounts, onClick: () => actions.openSettings('profiles') };

  // Switch: the other surface of this same chat, when it has one.
  let switchTo: FailureExit | null = null;
  if (!session && canSwitch && surface === 'terminal') switchTo = { label: C.switchToChat, onClick: () => actions.switchDraftToChat() };
  if (session && sessionId && canSwitch) {
    if (surface === 'terminal') switchTo = { label: C.switchToChat, onClick: () => void actions.returnToChat(sessionId) };
    else if (canStartInTerminal(profile) && chatTerminalToggle({ kind: session.kind, providerSessionId: session.providerSessionId, status: session.status, handedOff: false }, { inViewWindow: false }).state === 'offered') {
      switchTo = { label: C.switchToTerminal, onClick: () => void actions.openChatTerminal(sessionId) };
    }
  }

  // Choose another CLI: a new chat on it; this chat stays in the sidebar.
  const others = profiles.filter((p) => p.id !== profile?.id && !isMetered(p));
  const entries: MenuEntry[] = [{ kind: 'label', id: 'head', label: C.chooseCliHint }];
  for (const p of others) {
    const name = AGENT_CHOICE_LABEL[agentChoiceOf(p)];
    const needsTerminal = surface === 'terminal';
    const blocked = needsTerminal && !canStartInTerminal(p);
    entries.push({
      kind: 'item', id: p.id, label: p.label === name ? name : `${name} · ${p.label}`, ...(blocked ? { disabled: true, tag: CLI_CHIP.chatViewOnlyTag, description: CLI_CHIP.chatViewOnly(name), oneLine: true, tooltip: CLI_CHIP.chatViewOnly(name) } : {}),
      onSelect: () => { void (async () => { await actions.newSession(needsTerminal ? { as: 'terminal' } : {}); actions.setDraftProfile(p.id); })(); },
    });
  }
  const chooseCli = others.length > 0 ? (
    <DropdownMenu label={C.chooseCli} side="top" entries={entries}
      trigger={(p) => <Button {...p} size="sm" variant="secondary" data-exit="cli" data-testid="start-failure-cli">{C.chooseCli}<ChevronDown aria-hidden className="size-icon-sm" /></Button>} />
  ) : null;

  return (
    <StartFailureView kind={kind} copy={checked} message={message} cliName={cliName} retry={{ label: kind === 'ended' ? C.restart : C.retry, onClick: onRetry, busy: retrying }} fix={fix} fixBody={fixBody}
      switchTo={switchTo} chooseCli={chooseCli} back={back}
      extra={sessionId ? <Button size="sm" variant="quiet" data-testid="start-failure-remove" onClick={() => actions.archiveSession(sessionId)}>{C.removeChat}</Button> : null} />
  );
}
