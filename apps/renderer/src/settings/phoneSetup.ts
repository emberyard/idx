import { PHONE_REMOTE } from '#config';
import type { PhoneRemoteStatus } from '@idx/protocol/schemas';

const T = PHONE_REMOTE.tailscale;
const S = PHONE_REMOTE.copy.setup;

export type SetupStepId = keyof typeof S.stepTitle;
export type SetupState = keyof typeof S.stateWord;

export interface SetupStep {
  id: SetupStepId;
  state: SetupState;
  help: string;
  /** Exact text to copy; the app never runs it. */
  command?: string;
  link?: { label: string; url: string };
}

/**
 * Ticket 1684: the six steps to use this Mac from a phone away from home, each read from the one read-only Tailscale probe
 * (`status --json`, `serve status --json`). A step the probe could not read is `unknown`, never `done`; a step that needs an
 * earlier one says so (`waiting`). The only step the Mac cannot see is the phone itself: it is done once a phone has connected
 * over Tailscale, else it is `yours`.
 */
export function setupSteps(s: PhoneRemoteStatus): SetupStep[] {
  const ts = s.tailscale;
  const bin = T.binWord(ts.cliPath);
  const up = ts.running;
  const wait = (id: SetupStepId): SetupStep => ({ id, state: 'waiting', help: '' });

  const installed: SetupStep = ts.installed
    ? { id: 'installed', state: 'done', help: '' }
    : { id: 'installed', state: 'todo', help: S.installedTodo, link: { label: S.installedGet, url: T.downloadUrl } };

  let signedIn: SetupStep;
  if (!ts.installed) signedIn = wait('signedIn');
  else if (up) signedIn = { id: 'signedIn', state: 'done', help: '' };
  else if (ts.backendState === undefined) signedIn = { id: 'signedIn', state: 'unknown', help: S.signedInUnknown };
  else if (ts.backendState === 'Stopped') signedIn = { id: 'signedIn', state: 'todo', help: S.signedInStopped, command: T.upCommand(bin) };
  else signedIn = { id: 'signedIn', state: 'todo', help: S.signedInTodo, command: T.loginCommand(bin) };

  let https: SetupStep;
  if (!up) https = wait('https');
  else if (ts.serving === true || ts.httpsCerts === true) https = { id: 'https', state: 'done', help: '' };
  else if (ts.httpsCerts === false) https = { id: 'https', state: 'todo', help: S.httpsTodo, link: { label: S.httpsOpen, url: T.adminDnsUrl } };
  else https = { id: 'https', state: 'unknown', help: S.httpsUnknown };

  const serveCommand = T.serveCommand(s.port, bin);
  let serving: SetupStep;
  if (!up) serving = wait('serving');
  else if (ts.serving === true) serving = { id: 'serving', state: 'done', help: '' };
  else if (ts.serving === false) serving = { id: 'serving', state: 'todo', help: S.servingTodo, command: serveCommand };
  else serving = { id: 'serving', state: 'unknown', help: S.servingUnknown, command: serveCommand };

  let known: SetupStep;
  if (!up) known = wait('known');
  else if (ts.selfLogin) known = { id: 'known', state: 'done', help: S.knownDone(ts.selfLogin) };
  else known = { id: 'known', state: 'unknown', help: S.knownTodo };

  let phone: SetupStep;
  if (!up) phone = wait('phone');
  else if (s.devices.some((d) => d.lastVia === 'tailscale')) phone = { id: 'phone', state: 'done', help: S.phoneDone };
  else phone = { id: 'phone', state: 'yours', help: ts.selfLogin ? S.phoneTodo(ts.selfLogin) : S.phoneTodoNoAccount };

  return [installed, signedIn, https, serving, known, phone];
}
