import { errorMessage } from '../lib/useAsync';
import { ACCOUNTS } from '#config';
import { rememberSignInUrl } from '../links/classify';
import { create } from 'zustand';
import type { AccountStatus, HostClient, Profile } from '../host/rpc';
import { uid } from '../lib/uid';
import { rememberStatus } from './meta';

/**
 * Ticket 274: one sign-in (or sign-out) per account, run in a terminal that sits inside the account's row in
 * Settings ▸ Accounts. The CLI's own login runs there; this module only watches it: it learns the sign-in link from the
 * terminal output (for the "Open in my browser" fallback), sees the process exit, and then checks the account on its
 * own. It never sees a token. State lives here (not in the row) so leaving Settings and coming back finds the sign-in
 * where it was, and the check after a finished login still happens.
 */
export type SignInPhase = 'running' | 'checking' | 'signed-in' | 'signed-out' | 'failed';
export interface SignInState {
  accountId: string;
  mode: 'login' | 'logout';
  terminalId: string;
  phase: SignInPhase;
  startedAt: number;
  endedAt?: number | undefined;
  exitCode?: number | null | undefined;
  /** The sign-in link the CLI printed, if any. */
  link?: string | undefined;
  /** Whether the terminal is open in the row ("Show sign-in terminal" brings it back). */
  shown: boolean;
  /** The plain sentence for the end state. */
  message?: string | undefined;
  status?: AccountStatus | undefined;
}

interface SignInStore { byAccount: Record<string, SignInState> }
export const useSignIn = create<SignInStore>(() => ({ byAccount: {} }));

const patch = (id: string, p: Partial<SignInState>): void =>
  useSignIn.setState((s) => (s.byAccount[id] ? { byAccount: { ...s.byAccount, [id]: { ...s.byAccount[id]!, ...p } } } : s));

const URL_PATTERN = /https:\/\/[^\s"'<>\u001b\u0007]+/;
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(\u0007|\u001b\\)/g;
/** The first https link in a chunk of terminal output (escape codes removed), or undefined. */
export const linkIn = (text: string): string | undefined => URL_PATTERN.exec(text.replace(ANSI, ''))?.[0];

const watched = new WeakMap<object, Set<string>>();

/** Asks the host for a check and turns the answer into the end sentence. */
async function finish(client: Pick<HostClient, 'call'>, accountId: string): Promise<void> {
  const cur = useSignIn.getState().byAccount[accountId];
  if (!cur) return;
  patch(accountId, { phase: 'checking' });
  try {
    const st = await client.call('account.status', { id: accountId, patient: true });
    rememberStatus(st);
    const now = Date.now();
    const exit = useSignIn.getState().byAccount[accountId]?.exitCode;
    const code = exit === undefined || exit === null ? '' : ` (code ${exit})`;
    if (cur.mode === 'logout') {
      patch(accountId, st.state === 'not-signed-in'
        ? { phase: 'signed-out', status: st, endedAt: now, message: 'Signed out.', shown: false }
        : { phase: 'failed', status: st, endedAt: now, message: `Sign-out did not finish${code}. The agent still says this account is signed in.` });
    } else if (st.state === 'signed-in') {
      patch(accountId, { phase: 'signed-in', status: st, endedAt: now, shown: false, message: `Signed in as ${st.details?.email ?? st.detail ?? 'this account'}` });
    } else if (st.problem) {
      patch(accountId, { phase: 'failed', status: st, endedAt: now, message: st.detail ?? 'The check could not finish.' });
    } else {
      patch(accountId, { phase: 'failed', status: st, endedAt: now, message: `The sign-in ended${code} but the agent still says not signed in. Look at what it printed below, then Retry.` });
    }
  } catch (e) {
    patch(accountId, { phase: 'failed', endedAt: Date.now(), message: errorMessage(e) });
  }
  // A finished sign-in leaves no terminal behind (its record would come back as "Run again" after a relaunch).
  const end = useSignIn.getState().byAccount[accountId];
  if (end && (end.phase === 'signed-in' || end.phase === 'signed-out')) void client.call('terminal.close', { terminalId: end.terminalId }).catch(() => undefined);
}

/** One listener per client and terminal: the exit starts the automatic check; output is scanned for the link. */
function watch(client: Pick<HostClient, 'call' | 'on'>, accountId: string, terminalId: string): void {
  const seen = watched.get(client) ?? new Set<string>();
  watched.set(client, seen);
  if (seen.has(terminalId)) return;
  seen.add(terminalId);
  let tail = '';
  const offData = client.on('terminal.data', (p) => {
    if (p.terminalId !== terminalId) return;
    tail = (tail + p.data).slice(-ACCOUNTS.signIn.linkScanChars);
    const link = linkIn(tail);
    const cur = useSignIn.getState().byAccount[accountId];
    if (link && cur?.terminalId === terminalId && cur.link !== link) { rememberSignInUrl(link); patch(accountId, { link }); }
  });
  const offExit = client.on('terminal.exit', (p) => {
    if (p.terminalId !== terminalId) return;
    offData(); offExit(); seen.delete(terminalId);
    const cur = useSignIn.getState().byAccount[accountId];
    if (!cur || cur.terminalId !== terminalId || cur.phase !== 'running') return;
    if (p.closed) return; // closed by the user (Close): nothing to check
    patch(accountId, { exitCode: p.exitCode });
    void finish(client, accountId);
  });
}

/** Starts a sign-in (or sign-out). One per account: pressing it again just brings the running one back into view. */
export function startSignIn(client: Pick<HostClient, 'call' | 'on'>, account: Pick<Profile, 'id'>, mode: 'login' | 'logout' = 'login'): void {
  const cur = useSignIn.getState().byAccount[account.id];
  if (cur && (cur.phase === 'running' || cur.phase === 'checking')) { patch(account.id, { shown: true }); return; }
  const terminalId = uid('term');
  useSignIn.setState((s) => ({ byAccount: { ...s.byAccount, [account.id]: { accountId: account.id, mode, terminalId, phase: 'running', startedAt: Date.now(), shown: true } } }));
  watch(client, account.id, terminalId);
}

export const showTerminal = (accountId: string, shown: boolean): void => patch(accountId, { shown });

/** "Check now" while the terminal is still open (for example Gemini, which stays open until you close it). */
export function checkNow(client: Pick<HostClient, 'call'>, accountId: string): void { void finish(client, accountId); }

/** Close: ends the terminal (if it still runs) and forgets the sign-in. */
export function dismissSignIn(client: Pick<HostClient, 'call'>, accountId: string): void {
  const cur = useSignIn.getState().byAccount[accountId];
  if (!cur) return;
  void client.call('terminal.close', { terminalId: cur.terminalId }).catch(() => undefined);
  useSignIn.setState((s) => { const { [accountId]: _gone, ...rest } = s.byAccount; return { byAccount: rest }; });
}

/** An account that no longer exists takes its sign-in with it (no terminal left saying "Unknown profile"). */
export function dropSignInsExcept(client: Pick<HostClient, 'call'>, existing: ReadonlySet<string>): void {
  for (const id of Object.keys(useSignIn.getState().byAccount)) if (!existing.has(id)) dismissSignIn(client, id);
}
