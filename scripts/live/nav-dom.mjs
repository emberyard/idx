// IDX-1433: one way for live suites to get around the app. Suites used to click their way in by visible words ("^Accounts", a sidebar
// row, an "In:" row, a panel tablist); every rename or layout change broke a dozen suites at once and nobody noticed. These go through
// the Dev window's own store and actions (`window.__idxTest`, app/DevTestHook.tsx) and the stable data attributes, never through words.
//
// Each export is a SELF-CONTAINED plain page function (no module-level helpers: it runs as `(${fn})()` in the page), like picker-dom.mjs: a suite passes it to the renderer as `(${fn})(args)` (or uses the
// node-side wrappers in nav.mjs), and the renderer test apps/renderer/src/app/liveNavDom.test.tsx runs the same functions on the real
// app, so a change that would break a live run fails a fast unit test first.

/** Where the window is: its view, the Settings page, the project in front, the chat in front, which panes are open. Nothing is changed. */
export function where() {
  const t = window.__idxTest;
  if (!t) return { ready: false };
  const s = t.getState();
  return {
    ready: true,
    view: s.view,
    settingsSection: s.view === 'settings' ? s.settingsSection : null,
    projectId: s.activeProjectId ?? null,
    sessionId: (s.activeSessionByProject?.[s.activeProjectId ?? ''] ?? null),
    composer: !!document.querySelector('form[aria-label=Composer]'),
    settings: !!document.querySelector('[data-settings-layout]'),
    // ticket 1570: Changes, Agents and Work are rows of the More menu, so they are read from their panes.
    panes: [...document.querySelectorAll('[data-panel-toggle][aria-pressed=true]')].map((b) => b.getAttribute('data-panel-toggle')).concat(['diff', 'agents', 'work'].filter((name) => document.querySelector(`[data-pane="${name}"]`))),
  };
}

/**
 * Opens a chat by id, the way a sidebar row does (the store's openChat), wherever its row is or whether the sidebar is shown at all.
 * A chat of a project whose chats the window has not loaded yet needs its `projectId` (openChat loads them).
 */
export function goChat(sessionId, projectId) {
  const t = window.__idxTest; if (!t || typeof t.getState !== 'function') throw new Error('nav-dom: window.__idxTest is missing (not a Dev build, or the window is not ready)');
  const st = t.getState();
  const pid = st.sessions?.[sessionId]?.projectId ?? projectId ?? null;
  if (!pid && !st.sessions?.[sessionId]) return { ok: false, reason: `chat ${sessionId} is not in the store (pass its projectId)` };
  if (pid && !st.windowProjectIds.includes(pid)) t.setState({ windowProjectIds: [...st.windowProjectIds, pid] });
  void t.actions.openChat(pid, sessionId);
  return { ok: true, projectId: pid };
}

/** True once the chat is in front and drawn (a chat view has the composer; a terminal chat has its terminal). */
export function chatShown(sessionId) {
  const t = window.__idxTest;
  if (!t) return false;
  const s = t.getState();
  if (s.view !== 'chat' || (s.activeSessionByProject?.[s.activeProjectId ?? ''] ?? null) !== sessionId) return false;
  return !!document.querySelector('form[aria-label=Composer]') || !!document.querySelector('[data-terminal-id], .xterm');
}

/** Opens Settings on a target id (a SettingsTarget: 'profiles', 'rules', 'permissions', 'labs', 'general', ...; aliases resolve as in the app). */
export function goSettings(target, query) {
  const t = window.__idxTest; if (!t || typeof t.getState !== 'function') throw new Error('nav-dom: window.__idxTest is missing (not a Dev build, or the window is not ready)');
  t.actions.openSettings(target, query ? { query } : undefined);
  return { ok: true };
}

/** True once Settings is drawn on that section (the store's settingsSection, so a renamed page title never matters). */
export function settingsShown(section) {
  const t = window.__idxTest;
  if (!t) return false;
  const s = t.getState();
  return s.view === 'settings' && (!section || s.settingsSection === section) && !!document.querySelector('[data-settings-layout]');
}

/** Leaves Settings back to where it was opened from. */
export function leaveSettings() {
  const t = window.__idxTest; if (!t || typeof t.getState !== 'function') throw new Error('nav-dom: window.__idxTest is missing (not a Dev build, or the window is not ready)');
  if (t.getState().view === 'settings') t.actions.closeSettings();
  return { ok: true };
}

/** Opens a New chat draft, in a project (made the one in front) or with no project. Creates nothing on the host (a draft until the first send). */
export function goNewChat(projectId) {
  const t = window.__idxTest; if (!t || typeof t.getState !== 'function') throw new Error('nav-dom: window.__idxTest is missing (not a Dev build, or the window is not ready)');
  const st = t.getState();
  if (projectId && !st.projects?.[projectId]) return { ok: false, reason: `project ${projectId} is not in the store` };
  if (projectId && !st.windowProjectIds.includes(projectId)) t.setState({ windowProjectIds: [...st.windowProjectIds, projectId] });
  if (projectId) void t.actions.newChatInProject(projectId);
  else t.actions.placeNewChat(null);
  return { ok: true };
}

/** True once a New chat draft composer is on screen. */
export function newChatShown() {
  const t = window.__idxTest;
  if (!t) return false;
  const s = t.getState();
  return s.view === 'chat' && !(s.activeSessionByProject?.[s.activeProjectId ?? ''] ?? null) && !!document.querySelector('form[aria-label=Composer]');
}

/** Opens one right-side pane ('files', 'diff', 'terminal', 'browser', 'info', 'agents') by its toggle, closing the others first when `only`. */
export function openPane(pane, only = true) {
  if (only) for (const b of document.querySelectorAll('[data-panel-toggle][aria-pressed=true]')) if (b.getAttribute('data-panel-toggle') !== pane) b.click();
  // ticket 1570: Changes, Agents and Work are rows of the panel group's More menu, not toggle buttons: open them by the store's own action.
  if (['diff', 'agents', 'work'].includes(pane) && !document.querySelector(`[data-panel-toggle="${pane}"]`)) {
    const act = window.__idxTest?.actions;
    if (!act?.openPanel) return { ok: false, reason: 'no __idxTest.actions.openPanel' };
    act.openPanel(pane);
    return { ok: true };
  }
  const b = document.querySelector(`[data-panel-toggle="${pane}"]`);
  // ticket 1655: a narrow chat header keeps one "Panels" button and no toggles: open the pane the way a person does, by its menu row.
  const group = document.querySelector('[data-testid=panel-toggles][data-grouped] button');
  if (!b && group) {
    const name = { info: 'Details', terminal: 'Shell', files: 'Files', browser: 'Browser' }[pane];
    if (document.querySelector(pane === 'info' ? '[data-pane=info], [data-details-column]' : `[data-pane="${pane}"]`)) return { ok: true, grouped: true };
    group.click();
    return new Promise((done) => setTimeout(() => {
      const row = [...document.querySelectorAll('[role=menu] [role^=menuitem]')].find((x) => x.innerText.trim().startsWith(name));
      row?.click();
      done(row ? { ok: true, grouped: true } : { ok: false, reason: `no "${name}" row in the Panels menu` });
    }, 300));
  }
  if (!b) return { ok: false, reason: `no [data-panel-toggle=${pane}] (the chat header shows its pane toggles only on a chat)`, toggles: [...document.querySelectorAll('[data-panel-toggle]')].map((e) => e.getAttribute('data-panel-toggle')) };
  if (b.getAttribute('aria-pressed') !== 'true') b.click();
  return { ok: true };
}

/** Closes every open right-side pane. */
export function closePanes() {
  const open = [...document.querySelectorAll('[data-panel-toggle][aria-pressed=true]')];
  for (const b of open) b.click();
  let closed = open.length;
  // ticket 1570 / 1655: panes with no toggle on screen (rows of More, or a grouped narrow header) close with the panel's own action.
  if (['diff', 'agents', 'work', 'files', 'terminal', 'browser', 'info'].some((name) => document.querySelector(name === 'info' ? '[data-pane=info], [data-details-column]' : `[data-pane="${name}"]`) && !document.querySelector(`[data-panel-toggle="${name}"]`))) { window.__idxTest?.actions?.closePanel?.(); closed += 1; }
  return { closed };
}

/** Opens every listed project as a tab (IDX-415: the sidebar lists only those), keeps the one in front. Returns how many are open. */
export function openProjects() {
  const t = window.__idxTest; if (!t || typeof t.getState !== 'function') throw new Error('nav-dom: window.__idxTest is missing (not a Dev build, or the window is not ready)');
  const st = t.getState();
  const ids = Object.values(st.projects ?? {}).filter((p) => !p.archived && !(p.kind === 'sandbox' && p.quick !== false)).map((p) => p.id);
  t.setState({ windowProjectIds: [...new Set([...st.windowProjectIds, ...ids])] });
  return t.getState().windowProjectIds.length;
}
