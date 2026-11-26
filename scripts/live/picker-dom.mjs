// Ticket 1379 (#1335): the model picker is one compact column. The agent rail is gone, and with it one row per account
// (`[data-switch-account]`, `[data-switch-suggest]`, `[data-in-use]`, `[data-limit]`). What the suites read instead:
//   - a slim row of agent marks, `[data-model-tray] [data-switch-agent=<agent>]` (aria-label = the agent's name, aria-pressed when it
//     narrows the list), with a `[data-limit-mark=<tone>]` dot when one of its accounts is limited or low;
//   - ticket 1402: an agent with several accounts shows ONE model list, of the account in view, under an account row
//     (`[data-account-row]`, one `[data-account-pick=<id>]` button per account: its short name, `[data-account-limit]`, aria-pressed = in
//     view, `data-in-use` = the chat's own); Switch agent opens with the suggested account in view, its list under the heading
//     "Claude · Work · 80% left" and its first model highlighted (aria-selected);
//   - a model row's DOM id ends in `-opt-<accountId>:<model>`, and the chat's current row carries the "In use" check.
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

/** Ticket 1402: the open tray's account row: each account's id, short name, limit words, whether it is in view and whether the chat uses it. */
export function accountRow() {
  const row = document.querySelector('[data-model-tray] [data-account-row]');
  if (!row) return [];
  const text = (e) => String(e?.innerText ?? e?.textContent ?? '').replace(/\s+/g, ' ').trim();
  return [...row.querySelectorAll('[data-account-pick]')].map((b) => {
    const lim = b.querySelector('[data-account-limit]');
    return {
      id: b.getAttribute('data-account-pick'), name: text(b.querySelector('.font-medium')), limit: text(lim),
      hot: !!lim && /attn|danger/.test(lim.className), pressed: b.getAttribute('aria-pressed') === 'true', inUse: b.hasAttribute('data-in-use'),
    };
  });
}

/** An agent's mark in the open tray: pressed (it narrows the list) and its limit dot, or null when the tray has no mark for it. */
export function agentMark(agent) {
  const m = document.querySelector(`[data-model-tray] [data-switch-agent="${agent}"]`);
  return m ? { pressed: m.getAttribute('aria-pressed') === 'true', limit: m.querySelector('[data-limit-mark]')?.getAttribute('data-limit-mark') ?? null, label: m.getAttribute('aria-label') ?? '' } : null;
}

/** Narrow the open tray to one agent (its accounts become headings). True once it is narrowed. */
export function showAgent(agent) {
  const m = document.querySelector(`[data-model-tray] [data-switch-agent="${agent}"]`);
  if (!m) return false;
  if (m.getAttribute('aria-pressed') !== 'true') m.click();
  return true;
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
 * returns false: a click on an agent mark narrows the list first, and the row is picked on the next poll.
 * - `account` ({ id, agent }): the first enabled model row of that account (an account switch, or the account of a draft).
 * - else `re`: a menu row or model row whose text matches; else the agent mark whose name matches, then that agent's first enabled row.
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
    if (!tray) return false;
    const mine = [...tray.querySelectorAll('[role=option]')].find((o) => enabled(o) && (o.id || '').includes(`-opt-${account.id}:`));
    if (mine) { mine.click(); closeTray(); return true; }
    // Ticket 1402: the account row switches in one click (a started chat: the account-move warning takes the tray's place).
    const pick = tray.querySelector(`[data-account-row] [data-account-pick="${account.id}"]`);
    // A started chat's move asks the account-move warning at once: that is the pick. Anything else (a new chat takes the account, another
    // agent's account or the chat's own only comes into view) is followed by a row pick on the next poll, which closes the tray.
    if (pick && pick.getAttribute('aria-pressed') !== 'true') { const act = pick.getAttribute('data-account-act'); pick.click(); return act === 'move'; }
    if (pick) return false;
    const mark = tray.querySelector(`[data-switch-agent="${account.agent}"]`);
    if (mark && mark.getAttribute('aria-pressed') !== 'true') mark.click();
    return false;
  }
  const rx = new RegExp(re);
  const hit = [...document.querySelectorAll('[role^=menuitem], [role=option]')].find((e) => enabled(e) && rx.test(text(e)));
  if (hit) { hit.click(); closeTray(); return true; }
  if (!tray) return false;
  const mark = [...tray.querySelectorAll('[data-switch-agent]')].find((m) => rx.test(m.getAttribute('aria-label') ?? ''));
  if (!mark) return false;
  if (mark.getAttribute('aria-pressed') !== 'true') { mark.click(); return false; }
  const first = [...tray.querySelectorAll('[role=listbox] [role=option]')].find(enabled);
  if (first) { first.click(); closeTray(); return true; }
  return false;
}

/**
 * IDX-1433 (ticket 1388, #1345): the open tray's Effort row (`[data-switch-options]`) for the model in use. `none` = dimmed with "No effort setting for this model";
 * `levels` = the segments' labels in order; `current` = the picked one (null = the agent's default); `canReset` = the "Agent default" button is showing. Null when the tray is closed.
 */
export function effortRow() {
  const row = document.querySelector('[data-model-tray] [data-switch-options]');
  if (!row) return null;
  const text = (e) => String(e?.innerText ?? e?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const radios = [...row.querySelectorAll('[role=radio]')];
  return {
    none: row.hasAttribute('data-effort-none'),
    levels: radios.map(text),
    current: text(radios.find((r) => r.getAttribute('aria-checked') === 'true')) || null,
    canReset: !!row.querySelector('[data-effort=default]'),
  };
}

/** IDX-1433: pick one effort level (by its label) in the open tray's Effort row, or `'default'` for the "Agent default" button. True when clicked. */
export function pickEffort(level) {
  const row = document.querySelector('[data-model-tray] [data-switch-options]');
  if (!row) return false;
  if (level === 'default') { const b = row.querySelector('[data-effort=default]'); if (!b) return false; b.click(); return true; }
  const r = [...row.querySelectorAll('[role=radio]')].find((e) => String(e.innerText ?? e.textContent ?? '').replace(/\s+/g, ' ').trim() === level);
  if (!r) return false;
  r.click();
  return true;
}
