// Ticket 1573: the account is its own control and the model picker is one list grouped by agent. What the suites read:
//   - the model tray, `[data-model-tray]`: a listbox of groups (Starred, then one group per agent with its mark, then "On this Mac");
//     a model row's DOM id ends in `-opt-<accountId>:<model>`, the chat's current row carries the "In use" check; an agent that is not set up
//     says so in `[data-not-ready-agent=<agent>]` ("Cursor: Not set up"); the effort levels are `[data-effort-panel] [role=radio]` (one line under the
//     list) for the highlighted model, and only models that take effort have them;
//   - the account control, `[data-account-chip]` or (ticket 1707) the Account picker word `[data-picker="account"]` (aria-label "Account: <name>"),
//     whose limit state is the plan figure in the folder row above the box (`[data-figure="plan"]`, `data-tone`); its menu
//     `[data-account-menu]` has one `[data-account-row=<id>]` (role radio in a radiogroup, aria-checked = in use, `[data-account-left]` its words)
//     per account, grouped by agent.
// Each export is a plain page function: suites pass it to M.eval as `(${fn})(args)`, and the renderer test runs the same function on the
// real picker (apps/renderer/src/composer/switcher/livePickerDom.test.tsx), so a later markup change fails a fast test, not only a live run.

/** The open tray's groups in order: heading, account ids of its rows, whether it holds the "In use" row, whether its first row is highlighted. */
export function trayGroups(inUseLabel) {
  const tray = document.querySelector('[data-model-tray]');
  const list = tray && tray.querySelector('[role=listbox]');
  if (!list) return [];
  const text = (e) => String(e.innerText ?? e.textContent ?? '').replace(/\s+/g, ' ').trim();
  return [...list.querySelectorAll('[role=group]')].map((g) => {
    const rows = [...g.querySelectorAll('[role=option]')];
    const ids = [...new Set(rows.map((o) => { const m = /-opt-([^:]+):/.exec(o.id || ''); return m ? m[1] : null; }).filter(Boolean))];
    return {
      label: g.getAttribute('aria-label') ?? '',
      accounts: ids,
      inUse: rows.some((o) => !!o.querySelector(`[aria-label="${inUseLabel}"]`)),
      firstSelected: rows[0]?.getAttribute('aria-selected') === 'true',
      rows: rows.map(text),
    };
  });
}

/** Ticket 1573: the open account menu: each account's id, short name, limit words, whether the chat uses it (`pressed` and `inUse` both say so). Empty while the menu is closed. */
export function accountRow() {
  const menu = document.querySelector('[data-account-menu]');
  if (!menu) return [];
  const text = (e) => String(e?.innerText ?? e?.textContent ?? '').replace(/\s+/g, ' ').trim();
  return [...menu.querySelectorAll('[data-account-row]')].map((b) => {
    const lim = b.querySelector('[data-account-left]');
    const on = b.getAttribute('aria-checked') === 'true';
    return { id: b.getAttribute('data-account-row'), name: text(b.querySelector('[data-account-name]')), limit: text(lim), hot: !!lim && /attn|danger/.test(lim.className), pressed: on, inUse: on };
  });
}

/**
 * Ticket 1573: the account control (null when there is none): its limit state and words. Ticket 1707: the control is the Account picker word and
 * the limit state is the plan figure in the folder row (`[data-figure="plan"]` `data-tone`); the harness mark sits on the Harness word.
 */
export function agentMark(agent) {
  const chip = document.querySelector('[data-picker="account"]') ?? document.querySelector('[data-account-chip]');
  if (!chip) return null;
  const marks = document.querySelector('[data-picker="harness"]') ?? chip;
  const mine = marks.querySelector(`[data-cli-mark="${agent}"]`) !== null || chip.querySelector(`[data-cli-mark="${agent}"]`) !== null;
  const fig = document.querySelector('[data-figure="plan"]');
  const tone = fig?.getAttribute('data-tone');
  const limit = fig ? (tone === 'reached' ? 'limited' : tone === 'near' ? 'near' : fig.hasAttribute('data-known') ? 'ok' : null)
    : chip.hasAttribute('data-reached') ? 'limited' : chip.hasAttribute('data-low') ? 'near' : null;
  return { pressed: false, limit, label: chip.getAttribute('aria-label') ?? '', agent: mine ? agent : null };
}

/**
 * Open the account menu (what the suites used to call narrowing the list to one agent: its accounts are then listed). The model tray is closed first.
 * True once the menu is open; call it again inside `until` when it returns false.
 */
export function showAgent(agent) {
  void agent;
  if (document.querySelector('[data-account-menu]')) return true;
  const tray = document.querySelector('[data-model-tray]');
  if (tray) { (tray.querySelector('[data-model-search]') ?? tray).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); return false; }
  const chip = document.querySelector('[data-picker="account"]') ?? document.querySelector('[data-account-chip]') ?? document.querySelector('[data-picker="all"]');
  if (!chip) return false;
  chip.click();
  return false;
}

/**
 * Ticket 1388: a pick keeps the menu open (the Effort row is next). Closes the open model tray with Esc, as a person would; nothing when it is already
 * gone (an account-move warning or a confirm took its place). True when it sent the key.
 */
export function closeTray() {
  const tray = document.querySelector('[data-model-tray]');
  if (!tray) return false;
  const target = tray.querySelector('[data-model-search]') ?? tray;
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  return true;
}

/**
 * One poll of "pick this row" in an open menu or the model tray. Returns true once a row was clicked (and the tray, which stays open after a pick, closed with Esc); call it again (inside `until`) when it
 * returns false.
 * - `account` ({ id, agent }): the first enabled model row of that account in the model tray when it lists one (an agent's account in view, or another agent's);
 *   else the account control's row for it (ticket 1573: the chip's menu is opened first; a started chat's move asks the account-move warning at once: that is the pick).
 * - else `re`: a menu row, account row or model row whose text matches; else the model group whose heading (the agent's name) matches, then its first enabled row.
 */
export function pickInTray(re, account) {
  // Ticket 1402: a page function is sent as its own source (`(${pickInTray})(…)`), so it cannot call closeTray: that call threw a
  // ReferenceError the suites' polls read as "not yet", and every pick timed out (live:claudeaccts "Work row", live:acctui, live:draft).
  const closeTray = () => {
    const open = document.querySelector('[data-model-tray]');
    if (!open) return false;
    (open.querySelector('[data-model-search]') ?? open).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    return true;
  };
  const tray = document.querySelector('[data-model-tray]');
  const enabled = (o) => o.getAttribute('aria-disabled') !== 'true';
  const text = (e) => String(e.innerText ?? e.textContent ?? '').trim();
  if (account) {
    const mine = tray ? [...tray.querySelectorAll('[role=option]')].find((o) => enabled(o) && (o.id || '').includes(`-opt-${account.id}:`)) : undefined;
    if (mine) { mine.click(); closeTray(); return true; }
    const menu = document.querySelector('[data-account-menu]');
    if (!menu) {
      if (tray) { closeTray(); return false; }
      (document.querySelector('[data-picker="account"]') ?? document.querySelector('[data-account-chip]') ?? document.querySelector('[data-picker="all"]'))?.click();
      return false;
    }
    const row = menu.querySelector(`[data-account-row="${account.id}"]`);
    if (!row) return false;
    if (row.getAttribute('aria-checked') === 'true') { menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; }
    row.click();
    return true;
  }
  const rx = new RegExp(re);
  // Ticket 1573: a new chat lists every agent, each with its own Default row: a text match prefers the rows of the account the chat (or its draft) is on.
  const st = window.__idxTest?.getState?.();
  const sid = st?.activeSessionByProject?.[st?.activeProjectId];
  const pid = (sid && st?.sessions?.[sid]?.profileId) || st?.draft?.profileId;
  const all = [...document.querySelectorAll('[role^=menuitem], [role=option], [data-account-row]')].filter((e) => enabled(e) && rx.test(text(e)));
  const hit = all.find((e) => pid && (e.id || '').includes(`-opt-${pid}:`)) ?? all[0];
  if (hit) { hit.click(); closeTray(); return true; }
  if (!tray) return false;
  const group = [...tray.querySelectorAll('[role=listbox] [role=group]')].find((g) => rx.test(g.getAttribute('aria-label') ?? ''));
  const first = group ? [...group.querySelectorAll('[role=option]')].find(enabled) : undefined;
  if (first) { first.click(); closeTray(); return true; }
  // Ticket 1573: a started chat lists only its own agent; another agent's models come with a search (which reaches every agent), picked on the next poll.
  const input = tray.querySelector('[data-model-search]');
  const needle = String(re).replace(/[\^$\\]/g, '');
  if (!group && input && needle && input.value !== needle) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, needle);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  return false;
}

/**
 * IDX-1433 (ticket 1388, #1345; ticket 1573): the open tray's effort panel (`[data-effort-panel]`) for the highlighted model (the model in use until the pointer or keys move). `none` = dimmed with "No effort setting for this model";
 * `levels` = the segments' labels in order; `current` = the picked one (null = the agent's default); `canReset` = the "Agent default" button is showing. Null when the tray is closed.
 */
export function effortRow() {
  const row = document.querySelector('[data-model-tray] [data-effort-panel]');
  // IDX-1657: a model with no effort draws no row at all (no empty pane): the open tray then reads as `none`.
  if (!row) return document.querySelector('[data-model-tray]') ? { none: true, levels: [], current: null, canReset: false } : null;
  const text = (e) => String(e?.innerText ?? e?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const radios = [...row.querySelectorAll('[role=radio]')];
  return {
    none: row.hasAttribute('data-effort-none') || radios.length === 0,
    levels: radios.map(text),
    current: text(radios.find((r) => r.getAttribute('aria-checked') === 'true')) || null,
    canReset: !!row.querySelector('[data-effort=default]'),
  };
}

/** IDX-1433: pick one effort level (by its label) in the open tray's Effort row, or `'default'` for the "Agent default" button. True when clicked. */
export function pickEffort(level) {
  const row = document.querySelector('[data-model-tray] [data-effort-panel]');
  if (!row) return false;
  if (level === 'default') { const b = row.querySelector('[data-effort=default]'); if (!b) return false; b.click(); return true; }
  const r = [...row.querySelectorAll('[role=radio]')].find((e) => String(e.innerText ?? e.textContent ?? '').replace(/\s+/g, ' ').trim() === level);
  if (!r) return false;
  r.click();
  return true;
}
