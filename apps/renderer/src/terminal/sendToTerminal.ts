import { RUN_SHELL } from '#config';
import type { HostClient } from '../host/rpc';
import type { Actions } from '../store/actions';
import type { IdxStore } from '../store/store';
import type { TerminalRegistry } from './terminal-registry';

/*
 * ticket 541: where a shell block's text goes. The project's own plain shells only (never a Claude / login / chat terminal, never a
 * tab restored from a relaunch that is not running): the one in front, else the drawer, else the newest tab. A shell that is
 * running a command (a server, a build) is skipped, so Run never types into a program. No usable shell: a new Terminal tab in the
 * project folder (`actions.openTerminal`), waited for until its shell has printed a prompt.
 */

export interface SentTo { ok: true; terminalId: string; name: string; drawer: boolean; run: boolean }
export interface NotSent { ok: false; message: string }

export interface SendDeps {
  store: IdxStore;
  actions: Pick<Actions, 'openTerminal' | 'closeTerminal'>;
  registry: Pick<TerminalRegistry, 'has' | 'exited' | 'front' | 'whenReady' | 'sendShell'>;
  client: Pick<HostClient, 'call'>;
}

/** The project's plain shell tabs, oldest first. */
function shellTabs(deps: SendDeps, projectId: string): string[] {
  const st = deps.store.getState();
  return (st.terminals[projectId] ?? []).filter((t) => t.inChat !== true && !t.launch && !t.restored).map((t) => t.id);
}

async function idle(deps: SendDeps, id: string): Promise<boolean> {
  const r = await deps.client.call('terminal.foreground', { terminalId: id }).catch(() => null);
  return r !== null && !r.command;
}

/** The terminal to use now, or null (open a new one). */
export async function pickTerminal(deps: SendDeps, projectId: string): Promise<{ id: string; drawer: boolean } | null> {
  const st = deps.store.getState();
  const drawerId = st.drawer.open ? st.drawerTerminals[projectId] : undefined;
  const tabs = shellTabs(deps, projectId);
  const mounted = [...tabs.map((id) => ({ id, drawer: false })), ...(drawerId ? [{ id: drawerId, drawer: true }] : [])].filter((c) => deps.registry.has(c.id) && !deps.registry.exited(c.id));
  const front = deps.registry.front();
  const order = [...mounted.filter((c) => c.id === front), ...mounted.filter((c) => c.id !== front).reverse()];
  for (const c of order) if (await idle(deps, c.id)) return c;
  return null;
}

/** How a terminal is named in "Sent to ...": its place among the project's panel tabs (the drawer has its own name). */
export function terminalName(deps: SendDeps, projectId: string, id: string): { name: string; drawer: boolean } {
  const st = deps.store.getState();
  if (st.drawerTerminals[projectId] === id) return { name: RUN_SHELL.copy.drawerName, drawer: true };
  const n = (st.terminals[projectId] ?? []).filter((t) => t.inChat !== true).findIndex((t) => t.id === id);
  return { name: RUN_SHELL.copy.terminalName(Math.max(0, n) + 1), drawer: false };
}

/** Sends `text` to a project terminal. `run` presses Return after it; otherwise the text waits at the prompt. */
export async function sendToTerminal(deps: SendDeps, text: string, run: boolean): Promise<SentTo | NotSent> {
  const projectId = deps.store.getState().activeProjectId;
  const C = RUN_SHELL.copy;
  if (!projectId || !deps.store.getState().projects[projectId]?.path) return { ok: false, message: C.noProject };
  let target = await pickTerminal(deps, projectId);
  if (!target) {
    const id = await deps.actions.openTerminal(undefined, { keys: false });
    if (!id) return { ok: false, message: C.noProject };
    target = { id, drawer: false };
    if (!(await deps.registry.whenReady(id, RUN_SHELL.terminalReadyMs))) {
      // A tab that never mounted (no panel to show it, as in a window without one) is taken away again; a slow shell keeps its tab.
      if (!deps.registry.has(id)) deps.actions.closeTerminal(projectId, id);
      return { ok: false, message: C.noShell };
    }
  }
  const r = deps.registry.sendShell(target.id, text, run);
  if (r === 'no-bracketed') return { ok: false, message: C.noBracketed };
  if (r !== 'sent') return { ok: false, message: C.failed };
  const { name, drawer } = terminalName(deps, projectId, target.id);
  return { ok: true, terminalId: target.id, name, drawer, run };
}
