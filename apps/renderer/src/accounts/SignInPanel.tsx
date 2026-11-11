import { ACCOUNTS, RENDERER } from '#config';
import { useEffect, useRef } from 'react';
import { preload } from '../host/preload';
import type { Profile } from '../host/rpc';
import { useClient } from '../store/context';
import { TerminalView, useOptionalTerminalRegistry } from '../terminal';
import { Button, toast } from '../ui';
import { checkNow, dismissSignIn, showTerminal, startSignIn, type SignInState } from './signin';

const PHASE_TEXT: Record<SignInState['phase'], string> = {
  running: 'Waiting for you to finish signing in…',
  checking: 'Checking…',
  'signed-in': 'Signed in',
  'signed-out': 'Signed out',
  failed: "Sign-in didn't finish",
};

/** Ticket 274: the sign-in terminal inside the account's row, with what to do, what is happening, and the way out. */
export function SignInPanel({ account, state, onDiagnose }: { account: Pick<Profile, 'id' | 'label' | 'provider' | 'folder'>; state: SignInState; onDiagnose(): void }) {
  const client = useClient();
  const root = useRef<HTMLDivElement>(null);
  const registry = useOptionalTerminalRegistry();
  const claude = account.provider === 'claude';
  const logout = state.mode === 'logout';
  const live = state.phase === 'running';
  const showTerm = state.shown && state.phase !== 'signed-in' && state.phase !== 'signed-out';
  // Keyboard-first: the panel scrolls into view and the terminal takes the keys, so a pasted code lands in it.
  useEffect(() => { root.current?.scrollIntoView?.({ block: 'nearest' }); }, [state.terminalId]);
  const copy = (link: string) => {
    void navigator.clipboard?.writeText(link).then(
      () => toast({ title: 'Link copied' }),
      () => toast({ title: "Couldn't copy the link", description: link, tone: 'error' }),
    );
  };
  return (
    <div ref={root} data-testid="signin-panel" data-phase={state.phase} data-terminal-id={state.terminalId} className="ml-7 flex flex-col gap-2 rounded-md border border-border bg-muted/40 p-3">
      <p className="text-xs text-foreground">
        {logout ? 'Signing out with the CLI\'s own sign-out. This window checks automatically when it finishes.' : claude ? ACCOUNTS.signIn.claudeInstruction : ACCOUNTS.signIn.geminiInstruction}
      </p>
      <p role="status" data-testid="signin-phase" className="text-xs font-medium text-foreground">
        {state.phase === 'signed-in' || state.phase === 'signed-out' || state.phase === 'failed' ? (state.message ?? PHASE_TEXT[state.phase]) : PHASE_TEXT[state.phase]}
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        {live && claude && !logout ? (
          <>
            <Button size="xs" variant="secondary" disabled={!state.link} onClick={() => state.link && void preload().openExternal(state.link)}>Open sign-in link in my browser</Button>
            <Button size="xs" variant="secondary" disabled={!state.link} onClick={() => state.link && copy(state.link)}>Copy link</Button>
          </>
        ) : null}
        {live ? <Button size="xs" variant="secondary" onClick={() => checkNow(client, account.id)}>Check now</Button> : null}
        {live ? (
          <button type="button" className="text-xs text-muted-foreground underline decoration-muted-foreground/50 underline-offset-2" onClick={() => showTerminal(account.id, !state.shown)}>
            {state.shown ? 'Hide terminal' : 'Show sign-in terminal'}
          </button>
        ) : null}
        {state.phase === 'failed' ? (
          <>
            <Button size="xs" onClick={() => { dismissSignIn(client, account.id); startSignIn(client, account, state.mode); }}>Retry</Button>
            <Button size="xs" variant="secondary" onClick={onDiagnose}>Diagnose</Button>
          </>
        ) : null}
        {!live && state.phase !== 'checking' ? <Button size="xs" variant="ghost" onClick={() => dismissSignIn(client, account.id)}>{state.phase === 'failed' ? 'Close' : 'Done'}</Button> : null}
        {live ? <Button size="xs" variant="ghost" onClick={() => dismissSignIn(client, account.id)}>Cancel</Button> : null}
      </div>
      {live && claude && !logout ? <p className="text-xs text-muted-foreground">{ACCOUNTS.signIn.claudeBrowserHint}</p> : null}
      {showTerm && registry ? (
        <div className="relative h-56 overflow-hidden rounded-md bg-well p-2">
          <TerminalView terminalId={state.terminalId} visible
            open={{ projectId: ACCOUNTS.signIn.terminalProjectId, cwd: account.folder ?? '~', ...RENDERER.terminalInitial, launch: { type: 'account-login', accountId: account.id, ...(logout ? { logout: true } : {}) } }} />
        </div>
      ) : null}
      <p className="text-xs text-muted-foreground">{ACCOUNTS.signIn.honestNote}</p>
    </div>
  );
}
