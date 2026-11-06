import { DESKTOP_BROWSER } from '@idx/protocol/config-desktop-browser';

const C = DESKTOP_BROWSER.copy;

/**
 * Browser chat. Two columns, like Claude Code on the web: chats on the left
 * (Needs you first), the thread and the composer on the right. No token in the HTML.
 * The socket is same-origin and uses the pairing cookie.
 */
export function desktopPage(nonce: string): string {
  const ws = DESKTOP_BROWSER.wsPath;
  return `<!doctype html>
<html lang="en" data-idx-surface="browser">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${C.name}</title>
<style nonce="${nonce}">
  body { margin: 0; font: 15px/1.45 system-ui, sans-serif; background: #141413; color: #f4f1ea; }
  #shell { display: grid; grid-template-columns: 260px 1fr; min-height: 100vh; }
  aside { border-right: 1px solid #2c2a26; padding: 12px; }
  main { display: flex; flex-direction: column; min-width: 0; }
  #thread { flex: 1; overflow: auto; padding: 16px 20px 8px; max-width: 720px; }
  form { padding: 8px 20px 16px; max-width: 720px; }
  textarea { width: 100%; min-height: 64px; box-sizing: border-box; background: #1e1d1a; color: inherit; border: 1px solid #3a3832; border-radius: 10px; padding: 10px; }
  button { font: inherit; background: #2a2824; color: inherit; border: 1px solid #3a3832; border-radius: 8px; padding: 6px 10px; }
  button[aria-current="true"] { border-color: #e8c27a; }
  button:focus-visible, textarea:focus-visible { outline: 2px solid #e8c27a; outline-offset: 2px; }
  .chip { font-size: 12px; color: #e8c27a; margin-left: 6px; }
  .keys { color: #c8c2b6; font-size: 12px; }
  #status { color: #b7b2a8; font-size: 13px; margin: 0 0 8px; }
  .ask { display: flex; gap: 8px; align-items: center; margin: 8px 0; padding: 8px; border: 1px solid #d6a45a; border-radius: 10px; }
  @media (max-width: 700px) { #shell { grid-template-columns: 1fr; } aside { border-right: 0; border-bottom: 1px solid #2c2a26; } }
</style>
<body>
<div id="shell">
<aside>
  <p id="status" role="status">${C.connecting}</p>
  <p class="keys">${C.keys}</p>
  <ul id="chats"></ul>
</aside>
<main>
  <div id="thread"><p>${C.pick}</p></div>
  <form id="send" hidden>
    <textarea name="text" placeholder="${C.placeholder}" required></textarea>
    <p><button type="submit">${C.send}</button> <span id="note"></span></p>
  </form>
</main>
</div>
<script nonce="${nonce}">
const WS_PATH = ${JSON.stringify(ws)};
const COPY = ${JSON.stringify({ empty: C.empty, pick: C.pick, allow: C.allow, deny: C.deny, connecting: C.connecting, failed: C.failed, sent: C.sent, status: C.status })};
let sending = false;
let cursor = 0;
let refreshTimer = 0;
const chats = document.getElementById('chats');
const thread = document.getElementById('thread');
const form = document.getElementById('send');
const status = document.getElementById('status');
const note = document.getElementById('note');
let ws, next = 1, wait = new Map(), current = null, sessions = [], attempt = 0, timer = 0;
function rpc(method, params) {
  const id = next++;
  return new Promise((resolve, reject) => {
    wait.set(id, { resolve, reject });
    if (!ws || ws.readyState !== 1) { wait.delete(id); reject(new Error('closed')); return; }
    ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
  });
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
function rank(s) { return s === 'needs_you' ? 0 : s === 'working' ? 1 : s === 'error' ? 2 : 3; }
function chip(s) { return s === 'needs_you' || s === 'working' || s === 'error' ? (COPY.status[s] || '') : ''; }
function ordered(rows) {
  return rows.filter((r) => r && !r.archived).slice().sort((a, b) => rank(a.status) - rank(b.status) || (b.updatedAt || 0) - (a.updatedAt || 0));
}
function textOf(m) {
  const parts = m && Array.isArray(m.parts) ? m.parts : [];
  return parts.map((p) => (p && p.type === 'text' && typeof p.text === 'string' ? p.text : '')).join('');
}
function drawChats() {
  const rows = ordered(sessions);
  chats.innerHTML = rows.length ? rows.map((s, i) => '<li><button type="button" data-id="' + esc(s.id) + '" data-i="' + i + '"' + (s.id === current ? ' aria-current="true"' : '') + '>' + esc(s.title || 'Chat') + (chip(s.status) ? '<span class="chip">' + esc(chip(s.status)) + '</span>' : '') + '</button></li>').join('') : '<li>' + esc(COPY.empty) + '</li>';
  const on = chats.querySelector('[data-i="' + cursor + '"]');
  if (on && (!document.activeElement || document.activeElement.tagName !== 'TEXTAREA')) on.focus();
}
async function openChat(id) {
  current = id;
  form.hidden = false;
  note.textContent = '';
  drawChats();
  let messages = { messages: [], pendingPermissions: [] };
  try { messages = await rpc('session.messages', { id, limit: 40 }); } catch (e) { thread.textContent = e.message || COPY.failed; return; }
  const list = Array.isArray(messages) ? messages : (messages.messages || []);
  thread.innerHTML = list.map((m) => { const t = textOf(m); return t ? '<p>' + esc(t) + '</p>' : ''; }).join('') || '<p>' + esc(COPY.pick) + '</p>';
  for (const p of (messages.pendingPermissions || [])) {
    if (!p || !p.id) continue;
    const row = document.createElement('div');
    row.className = 'ask';
    const label = document.createElement('span');
    label.textContent = p.title || p.tool || 'Request';
    row.appendChild(label);
    for (const decision of ['allow', 'deny']) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = decision === 'allow' ? COPY.allow : COPY.deny;
      btn.addEventListener('click', async () => {
        try { await rpc('session.answerPermission', { id: current, permissionId: p.id, decision }); await openChat(current); }
        catch (e) { note.textContent = e.message || COPY.failed; }
      });
      row.appendChild(btn);
    }
    thread.appendChild(row);
  }
}
function connect() {
  status.textContent = attempt ? COPY.failed : COPY.connecting;
  ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + WS_PATH);
  ws.onmessage = (ev) => {
    let f; try { f = JSON.parse(ev.data); } catch { return; }
    if (f.id && wait.has(f.id)) {
      const w = wait.get(f.id); wait.delete(f.id);
      if (f.error) w.reject(new Error(f.error.message || COPY.failed)); else w.resolve(f.result);
      return;
    }
    if ((f.method === 'session.event' || f.method === 'attention.changed') && current) {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => { if (current) void openChat(current); }, 400);
    }
  };
  ws.onopen = async () => {
    attempt = 0; status.textContent = '';
    try { sessions = await rpc('session.list', {}); if (!Array.isArray(sessions)) sessions = []; } catch { sessions = []; }
    drawChats();
    if (current) void openChat(current);
  };
  ws.onclose = () => {
    for (const w of wait.values()) w.reject(new Error(COPY.failed));
    wait.clear();
    const delay = Math.min(8000, 400 * 2 ** attempt++);
    clearTimeout(timer);
    timer = setTimeout(connect, delay);
  };
}
function move(step) {
  const rows = ordered(sessions);
  if (!rows.length) return;
  cursor = (cursor + step + rows.length) % rows.length;
  drawChats();
}
document.addEventListener('keydown', (ev) => {
  const inField = document.activeElement && document.activeElement.tagName === 'TEXTAREA';
  if (ev.key === 'Enter' && inField && !ev.shiftKey) { ev.preventDefault(); form.requestSubmit(); return; }
  if (ev.key === 'Escape' && inField) { ev.preventDefault(); const b = chats.querySelector('button'); if (b) b.focus(); return; }
  if (inField || ev.metaKey || ev.ctrlKey || ev.altKey) return;
  if (ev.key === 'j' || ev.key === 'ArrowDown') { ev.preventDefault(); move(1); }
  else if (ev.key === 'k' || ev.key === 'ArrowUp') { ev.preventDefault(); move(-1); }
  else if (ev.key === 'Enter') { ev.preventDefault(); const rows = ordered(sessions); if (rows[cursor]) void openChat(rows[cursor].id); }
  else if ((ev.key === 'a' || ev.key === 'd') && thread.querySelector('.ask')) {
    ev.preventDefault();
    const btn = ev.key === 'a' ? thread.querySelector('.ask button') : thread.querySelector('.ask button:last-of-type');
    if (btn) btn.click();
  }
});
chats.addEventListener('click', (ev) => {
  const b = ev.target.closest('button[data-id]');
  if (!b) return;
  cursor = Number(b.dataset.i) || 0;
  void openChat(b.dataset.id);
});
form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (sending) return;
  if (!current) { note.textContent = COPY.pick; return; }
  const text = new FormData(form).get('text');
  if (typeof text !== 'string' || !text.trim()) return;
  sending = true;
  try { await rpc('session.send', { id: current, text }); form.reset(); note.textContent = COPY.sent; await openChat(current); }
  catch (e) { note.textContent = e.message || COPY.failed; }
  sending = false;
});
connect();
</script>`;
}
