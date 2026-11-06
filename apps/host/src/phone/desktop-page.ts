import { DESKTOP_BROWSER } from '@idx/protocol/config-desktop-browser';

const C = DESKTOP_BROWSER.copy;

/** The browser chat page. No token in the HTML. The socket is same-origin and uses the pairing cookie. */
export function desktopPage(nonce: string): string {
  const ws = DESKTOP_BROWSER.wsPath;
  return `<!doctype html>
<html lang="en" data-idx-surface="browser">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${C.name}</title>
<style nonce="${nonce}">
  body { font: 16px/1.4 system-ui, sans-serif; margin: 0; background: #161616; color: #f2f2f2; }
  header, main, form { padding: 12px 16px; }
  button, textarea { font: inherit; }
  ul { list-style: none; padding: 0; margin: 0; }
  li { padding: 8px 0; border-bottom: 1px solid #333; }
  .row { display: flex; gap: 8px; margin-top: 8px; }
  textarea { width: 100%; min-height: 72px; }
</style>
<body>
<header><strong>${C.title}</strong></header>
<main id="app">${C.empty}</main>
<form id="send">
  <textarea name="text" placeholder="${C.placeholder}" required></textarea>
  <div class="row"><button type="submit">${C.send}</button></div>
</form>
<script nonce="${nonce}">
const WS_PATH = ${JSON.stringify(ws)};
const COPY = ${JSON.stringify({ empty: C.empty, allow: C.allow, deny: C.deny })};
const app = document.getElementById('app');
const form = document.getElementById('send');
let ws, next = 1, wait = new Map(), current = null;
function rpc(method, params) {
  const id = next++;
  return new Promise((resolve, reject) => {
    wait.set(id, { resolve, reject });
    ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
  });
}
function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
function textOf(m) {
  if (!m || typeof m !== 'object') return '';
  const parts = Array.isArray(m.parts) ? m.parts : [];
  return parts.map((p) => (p && p.type === 'text' && typeof p.text === 'string' ? p.text : '')).join('');
}
function draw(sessions, messages) {
  const items = Array.isArray(sessions) ? sessions : (sessions && sessions.sessions) || [];
  const lines = items.map((s) => '<li><button type="button" data-id="' + esc(s.id) + '">' + esc(s.title || 'Chat') + '</button></li>').join('');
  const msgs = (Array.isArray(messages) ? messages : (messages && messages.messages) || []).map((m) => {
    const t = textOf(m);
    return t ? '<p>' + esc(t) + '</p>' : '';
  }).join('');
  app.innerHTML = (lines ? '<ul>' + lines + '</ul>' : '<p>' + COPY.empty + '</p>') + msgs;
}
ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + WS_PATH);
ws.onmessage = (ev) => {
  const f = JSON.parse(ev.data);
  if (f.id && wait.has(f.id)) {
    const w = wait.get(f.id);
    wait.delete(f.id);
    if (f.error) w.reject(new Error(f.error.message || 'failed'));
    else w.resolve(f.result);
  }
};
ws.onopen = async () => {
  const sessions = await rpc('session.list', {});
  draw(sessions, []);
};
app.addEventListener('click', async (ev) => {
  const b = ev.target.closest('button');
  if (!b) return;
  if (b.dataset.id) {
    current = b.dataset.id;
    const messages = await rpc('session.messages', { id: current, limit: 40 });
    const sessions = await rpc('session.list', {});
    draw(sessions, messages);
    const pending = (messages && messages.pendingPermissions) || [];
    for (const p of pending) {
      if (!p || !p.id) continue;
      const row = document.createElement('div');
      row.className = 'row';
      const label = document.createElement('span');
      label.textContent = p.title || p.tool || 'Request';
      row.appendChild(label);
      for (const decision of ['allow', 'deny']) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = decision === 'allow' ? COPY.allow : COPY.deny;
        btn.addEventListener('click', () => rpc('session.answerPermission', { id: current, permissionId: p.id, decision }));
        row.appendChild(btn);
      }
      app.appendChild(row);
    }
  }
});
form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (!current) return;
  const text = new FormData(form).get('text');
  if (typeof text !== 'string' || !text.trim()) return;
  await rpc('session.send', { id: current, text });
  form.reset();
});
</script>`;
}
