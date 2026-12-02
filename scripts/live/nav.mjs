// IDX-1433: node-side wrappers around nav-dom.mjs. Each call acts through the Dev window's store, then waits until the screen shows it,
// and fails with where the window actually is (view, Settings page, chat in front, panes) instead of a bare "timeout waiting for X".
// `c` is a renderer Cdp client (lib.mjs rendererFor). Use these instead of clicking visible words to get somewhere.
import { morePaneJs, until } from './lib.mjs';
import * as D from './nav-dom.mjs';

const call = (c, fn, ...args) => c.eval(`(${fn})(${args.map((a) => JSON.stringify(a ?? null)).join(', ')})`);

async function waitFor(c, what, test, ms) {
  try { await until(what, test, ms); } catch (err) {
    const at = await call(c, D.where).catch(() => null);
    throw new Error(`${err.message}; window is at ${JSON.stringify(at)}`);
  }
}

/** Where the window is now (see nav-dom `where`). */
export const where = (c) => call(c, D.where);

/** Opens a chat by id and waits until it is in front and drawn. Pass `projectId` for a chat whose project the window has not loaded. */
export async function chat(c, sessionId, { projectId, ms = 15000 } = {}) {
  await waitFor(c, 'window ready', () => c.eval('!!window.__idxTest'), ms);
  if (!projectId) await waitFor(c, `chat ${sessionId} in the store`, () => c.eval(`!!window.__idxTest.getState().sessions?.[${JSON.stringify(sessionId)}]`), ms);
  const r = await call(c, D.goChat, sessionId, projectId);
  if (!r?.ok) throw new Error(`nav.chat: ${r?.reason}`);
  await waitFor(c, `chat ${sessionId} on screen`, () => call(c, D.chatShown, sessionId), ms);
}

/** Opens Settings on a target id ('profiles' = Agents and accounts, 'rules', 'permissions', 'labs', 'general', 'data', ...) and waits. */
export async function settings(c, target, { section = target, query, ms = 10000 } = {}) {
  await call(c, D.goSettings, target, query);
  await waitFor(c, `Settings ${target}`, () => call(c, D.settingsShown, section), ms);
}

/** Leaves Settings. */
export async function leaveSettings(c, ms = 5000) {
  await call(c, D.leaveSettings);
  await waitFor(c, 'Settings closed', () => c.eval(`window.__idxTest.getState().view !== 'settings'`), ms);
}

/** Opens a New chat draft (in a project, or with no project) and waits for its composer. Creates nothing until the first send. */
export async function newChat(c, projectId = null, ms = 10000) {
  if (projectId) await waitFor(c, `project ${projectId} in the store`, () => c.eval(`!!window.__idxTest?.getState().projects?.[${JSON.stringify(projectId)}]`), ms);
  const r = await call(c, D.goNewChat, projectId);
  if (!r?.ok) throw new Error(`nav.newChat: ${r?.reason}`);
  await waitFor(c, 'New chat draft on screen', () => call(c, D.newChatShown), ms);
}

/** Opens one right-side pane ('files', 'diff', 'terminal', 'browser', 'info', 'agents'), the others closed, and waits for its toggle to read pressed. */
export async function pane(c, name, ms = 5000) {
  // IDX-1570: these three are rows of the More menu, not toggle buttons.
  const more = { diff: 'Changes', agents: 'Agents', work: 'Work' }[name];
  if (more) {
    await call(c, D.closePanes);
    if (!(await c.eval(morePaneJs(more, true)))) throw new Error(`nav.pane: no More row for ${name}`);
    await waitFor(c, `pane ${name} open`, () => c.eval(`!!document.querySelector('[data-pane="${name}"]')`), ms);
    return;
  }
  const r = await call(c, D.openPane, name, true);
  if (!r?.ok) throw new Error(`nav.pane: ${r?.reason} ${JSON.stringify(r?.toggles ?? [])}`);
  await waitFor(c, `pane ${name} open`, () => c.eval(`document.querySelector('[data-panel-toggle="${name}"]')?.getAttribute('aria-pressed') === 'true'`), ms);
}

/** Closes every right-side pane. */
export const closePanes = (c) => call(c, D.closePanes);

/** Opens every listed project as a tab once the projects have loaded. */
export async function projects(c, ms = 30000) {
  await waitFor(c, 'projects loaded', () => c.eval(`!!window.__idxTest && Object.keys(window.__idxTest.getState().projects).length > 0`), ms);
  return call(c, D.openProjects);
}
