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
  :root { color-scheme: dark; }
  body { margin: 0; font: 14px/1.45 ui-sans-serif, system-ui, sans-serif; background: #0e0e0c; color: #eceae4; }
  #shell { display: grid; grid-template-columns: 248px minmax(0, 1fr); min-height: 100vh; }
  aside { border-right: 1px solid #24221e; display: flex; flex-direction: column; min-height: 0; }
  #chats { list-style: none; margin: 0; padding: 4px; overflow: auto; flex: 1; }
  #chats button { width: 100%; text-align: left; background: transparent; border: 0; border-radius: 6px; padding: 7px 8px; display: flex; gap: 8px; align-items: baseline; color: inherit; }
  #chats button[aria-current="true"] { background: #1c1b17; }
  #chats button:hover { background: #171613; }
  .title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .when { color: #8d887e; font-size: 12px; font-variant-numeric: tabular-nums; }
  .mark { width: 6px; height: 6px; border-radius: 99px; background: #c4a574; flex: none; align-self: center; }
  .mark.work { background: #6f8f72; }
  .mark.bad { background: #c46b5a; }
  main { display: flex; flex-direction: column; min-width: 0; min-height: 100vh; }
  #thread { flex: 1; overflow: auto; padding: 28px 28px 12px; }
  .col { max-width: 640px; margin: 0 auto; }
  .msg { margin: 0 0 18px; }
  .who { display: block; font-size: 11px; letter-spacing: 0.04em; text-transform: uppercase; color: #8d887e; margin-bottom: 4px; }
  form { padding: 0 28px 18px; }
  textarea { width: 100%; min-height: 44px; max-height: 160px; resize: vertical; box-sizing: border-box; background: #161512; color: inherit; border: 1px solid #2e2c27; border-radius: 8px; padding: 10px 12px; font: inherit; }
  button { font: inherit; cursor: pointer; }
  #go { background: #eceae4; color: #141311; border: 0; border-radius: 8px; padding: 7px 12px; }
  #go:disabled { opacity: 0.45; }
  button:focus-visible, textarea:focus-visible { outline: 2px solid #c4a574; outline-offset: 2px; }
  .keys, #status { color: #8d887e; font-size: 12px; margin: 0; padding: 10px 12px; }
  #status { border-top: 1px solid #24221e; }
  .ask { display: flex; gap: 8px; align-items: center; margin: 12px 0; padding: 10px 12px; border: 1px solid #3a3428; border-radius: 8px; background: #16140f; }
  .ask .allow { background: #eceae4; color: #141311; border: 0; border-radius: 6px; padding: 6px 10px; }
  .ask .deny { background: transparent; color: inherit; border: 1px solid #3a3832; border-radius: 6px; padding: 6px 10px; }
  #note { color: #8d887e; font-size: 12px; min-height: 1.2em; }
  @media (max-width: 700px) {
    #shell { grid-template-columns: 1fr; }
    aside { border-right: 0; }
    #chats { display: flex; overflow: auto; flex: none; }
    #chats li { flex: none; max-width: 220px; }
    main { min-height: auto; }
  }
  @media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }
</style>
<body>
<div id="shell">
<aside>
  <p class="keys">${C.keys}</p>
  <ul id="chats" role="listbox" aria-label="${C.title}"></ul>
  <p id="status" role="status">${C.connecting}</p>
</aside>
<main>
  <div id="thread"><div class="col"><p>${C.pick}</p></div></div>
  <form id="send" hidden>
    <div class="col">
      <textarea name="text" placeholder="${C.placeholder}" required aria-label="${C.placeholder}"></textarea>
      <p><button id="go" type="submit">${C.send}</button></p>
      <p id="note" aria-live="polite"></p>
    </div>
  </form>
</main>
</div>
<script nonce="${nonce}">
const WS_PATH = ${JSON.stringify(ws)};
const COPY = ${JSON.stringify({ empty: C.empty, pick: C.pick, allow: C.allow, deny: C.deny, connecting: C.connecting, failed: C.failed, sent: C.sent, connected: C.connected, you: C.you, agent: C.agent, quiet: C.quiet, status: C.status })};
let sending = false;
let cursor = 0;
let focusList = false;
let refreshTimer = 0;
let openGen = 0;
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
function mark(s) {
  if (s === 'needs_you') return '<i class="mark" title="' + esc(COPY.status.needs_you) + '"></i>';
  if (s === 'working') return '<i class="mark work" title="' + esc(COPY.status.working) + '"></i>';
  if (s === 'error') return '<i class="mark bad" title="' + esc(COPY.status.error) + '"></i>';
  return '';
}
function when(t) {
  if (!t) return '';
  const d = Date.now() - t;
  if (d < 60000) return 'now';
  if (d < 3600000) return Math.floor(d / 60000) + 'm';
  if (d < 86400000) return Math.floor(d / 3600000) + 'h';
  return Math.floor(d / 86400000) + 'd';
}
function ordered(rows) {
  return rows.filter((r) => r && !r.archived).slice().sort((a, b) => rank(a.status) - rank(b.status) || (b.updatedAt || 0) - (a.updatedAt || 0));
}
function textOf(m) {
  const parts = m && Array.isArray(m.parts) ? m.parts : [];
  return parts.map((p) => (p && p.type === 'text' && typeof p.text === 'string' ? p.text : '')).join('');
}
function drawChats() {
  const rows = ordered(sessions);
  chats.innerHTML = rows.length ? rows.map((s, i) => '<li role="presentation"><button type="button" role="option" data-id="' + esc(s.id) + '" data-i="' + i + '"' + (s.id === current ? ' aria-current="true"' : '') + ' aria-selected="' + (i === cursor ? 'true' : 'false') + '">' + mark(s.status) + '<span class="title">' + esc(s.title || 'Chat') + '</span><span class="when">' + esc(when(s.updatedAt)) + '</span></button></li>').join('') : '<li>' + esc(COPY.empty) + '</li>';
  const on = chats.querySelector('[data-i="' + cursor + '"]');
  if (on && focusList) on.focus();
  focusList = false;
}
async function openChat(id) {
  current = id;
  const gen = ++openGen;
  form.hidden = false;
  note.textContent = '';
  drawChats();
  let messages = { messages: [], pendingPermissions: [] };
  try { messages = await rpc('session.messages', { id, limit: 40 }); } catch (e) {
    if (gen !== openGen) return;
    thread.textContent = e.message || COPY.failed;
    return;
  }
  if (gen !== openGen) return;
  const list = Array.isArray(messages) ? messages : (messages.messages || []);
  const body = list.map((m) => {
    const t = textOf(m);
    if (!t) return '';
    const who = m && m.role === 'user' ? COPY.you : COPY.agent;
    return '<p class="msg"><span class="who">' + esc(who) + '</span>' + esc(t) + '</p>';
  }).join('');
  thread.innerHTML = '<div class="col">' + (body || '<p>' + esc(COPY.quiet) + '</p>') + '</div>';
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
      btn.className = decision;
      btn.textContent = decision === 'allow' ? COPY.allow : COPY.deny;
      btn.addEventListener('click', async () => {
        try { await rpc('session.answerPermission', { id: current, permissionId: p.id, decision }); await openChat(current); }
        catch (e) { note.textContent = e.message || COPY.failed; }
      });
      row.appendChild(btn);
    }
    thread.querySelector('.col').appendChild(row);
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
    attempt = 0; status.textContent = COPY.connected; sending = false;
    try { sessions = await rpc('session.list', {}); if (!Array.isArray(sessions)) sessions = []; } catch { sessions = []; }
    drawChats();
    if (current) void openChat(current);
  };
  ws.onclose = () => {
    sending = false;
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
  focusList = true;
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
  document.getElementById('go').disabled = true;
  try { await rpc('session.send', { id: current, input: { text } }); form.reset(); note.textContent = COPY.sent; await openChat(current); }
  catch (e) { note.textContent = e.message || COPY.failed; }
  sending = false;
  document.getElementById('go').disabled = false;
});
connect();
</script>`;
}
