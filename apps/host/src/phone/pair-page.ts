import { PHONE_REMOTE, PRODUCT_NAME } from '@idx/protocol/config';

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * The few shared colour roles this page needs, per theme. The host does not bundle @idx/tokens, and the app's own files are refused
 * before pairing, so the values are inlined here; `test/pairPage.test.ts` fails the moment they drift from @idx/tokens.
 */
export const PAIR_PAGE_COLORS = {
  light: { 'background': 'oklch(0.97 0.006 85)', 'card': 'oklch(1 0 85)', 'foreground': 'oklch(0.27 0.0075 85)', 'muted-foreground': 'oklch(0.425 0.012 85)', 'border': 'oklch(0.87 0.012 85)', 'field-border': 'oklch(0.62 0.012 85)', 'primary': 'oklch(0.27 0.0075 85)', 'primary-hover': 'oklch(0.36 0.008 85)', 'primary-foreground': 'oklch(0.985 0.004 85)', 'focus': 'oklch(0.46 0.072 240)', 'danger-text': 'oklch(0.49 0.19 24)' },
  dark: { 'background': 'oklch(0.1965 0.0026 68)', 'card': 'oklch(0.2228 0.0025 68)', 'foreground': 'oklch(0.9375 0.0058 85)', 'muted-foreground': 'oklch(0.7232 0.011 82)', 'border': 'oklch(0.97 0.004 85 / 0.12)', 'field-border': 'oklch(0.95 0.01 85 / 0.46)', 'primary': 'oklch(0.92 0.01 85)', 'primary-hover': 'oklch(0.85 0.01 85)', 'primary-foreground': 'oklch(0.2 0.0075 85)', 'focus': 'oklch(0.735 0.073 240)', 'danger-text': 'oklch(0.8 0.11 20)' },
} as const;
const vars = (theme: 'light' | 'dark'): string => Object.entries(PAIR_PAGE_COLORS[theme]).map(([r, v]) => `--${r}:${v}`).join(';');

/**
 * IDX-624: the only page an unpaired phone can load. No data, no app code: a code field (filled from the URL fragment of
 * the QR, which never reaches the server's request line), a name, and a POST to /api/pair. `nonce` admits the one inline
 * style and the one inline script. IDX-1256: the look is the app's (the shared colour roles from @idx/tokens, inlined here
 * because the app's own files are refused before pairing): the page surface, one raised card, the ink primary.
 */
export function pairPage(nonce: string): string {
  const c = PHONE_REMOTE.pairPage;
  const messages = JSON.stringify({ wrong: c.wrong, expired: c.expired, limited: c.limited, full: c.full, failed: c.failed, pairing: c.pairing });
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="color-scheme" content="light dark"><meta name="referrer" content="no-referrer">
<title>${esc(PRODUCT_NAME)} · ${esc(c.title)}</title>
<style nonce="${nonce}">
:root{${vars('light')}}
@media (prefers-color-scheme:dark){:root{${vars('dark')}}}
*{box-sizing:border-box}
body{margin:0;min-height:100dvh;font:16px/26px -apple-system,BlinkMacSystemFont,system-ui,sans-serif;background:var(--background);color:var(--foreground);-webkit-text-size-adjust:none}
main{max-width:420px;margin:0 auto;padding:max(48px,calc(env(safe-area-inset-top) + 32px)) 16px max(32px,env(safe-area-inset-bottom))}
.mark{display:grid;place-items:center;width:48px;height:48px;border-radius:12px;background:var(--card);border:1px solid var(--border);margin-bottom:20px}
.mark svg{width:24px;height:24px;stroke:var(--muted-foreground);fill:none;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
h1{font-size:28px;line-height:34px;font-weight:600;letter-spacing:-.022em;margin:0 0 8px}
p{margin:0 0 24px;color:var(--muted-foreground)}
form{background:var(--card);border:1px solid var(--border);border-radius:16px;padding:20px;box-shadow:0 8px 24px rgb(0 0 0 / .12)}
label{display:block;font-size:13px;line-height:18px;font-weight:600;color:var(--muted-foreground);margin:0 0 8px}
input{display:block;width:100%;min-height:48px;font:inherit;padding:10px 14px;border-radius:10px;border:1px solid var(--field-border);background:var(--background);color:var(--foreground);margin-bottom:20px}
input:focus{outline:2px solid var(--focus);outline-offset:1px;border-color:transparent}
#code{font:600 24px/1.2 ui-monospace,"SF Mono",Menlo,monospace;letter-spacing:.2em;text-transform:uppercase;text-align:center}
button{display:block;width:100%;min-height:48px;margin-top:4px;font:inherit;font-weight:600;padding:12px;border-radius:12px;border:0;background:var(--primary);color:var(--primary-foreground);cursor:pointer;transition:background-color 120ms cubic-bezier(.2,.8,.2,1)}
button:hover{background:var(--primary-hover)}button:active{background:var(--primary-hover);transform:scale(.98)}
button:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
#msg{margin-top:12px;font-size:14px;line-height:20px;color:var(--muted-foreground);text-align:center}#msg:empty{margin:0}
@media (min-width:768px) and (min-height:700px){main{padding-top:14vh}}
@media (prefers-reduced-motion:reduce){button{transition:none}button:active{transform:none}}
</style></head><body><main>
<div class="mark" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 18h2"/></svg></div>
<h1>${esc(c.title)}</h1><p>${esc(c.intro)}</p>
<form id="f"><label for="code">${esc(c.codeLabel)}</label>
<input id="code" name="code" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" maxlength="${PHONE_REMOTE.pairing.codeLength + 4}" required>
<label for="name">${esc(c.nameLabel)}</label>
<input id="name" name="name" value="${esc(c.defaultName)}" maxlength="${PHONE_REMOTE.pairing.deviceNameMaxChars}" required>
<button type="submit">${esc(c.submit)}</button><div id="msg" role="status" aria-live="polite"></div></form>
</main><script nonce="${nonce}">
(function(){var M=${messages};var f=document.getElementById('f'),code=document.getElementById('code'),msg=document.getElementById('msg');
var busy=false,btn=f.querySelector('button');
function fromHash(){var h=location.hash.replace(/^#/,'');if(!h)return false;history.replaceState(null,'',location.pathname);try{code.value=decodeURIComponent(h);}catch(_){msg.textContent=M.wrong;return false;}return true;}
function done(){busy=false;btn.disabled=false;}
f.addEventListener('submit',function(e){e.preventDefault();if(busy)return;busy=true;btn.disabled=true;msg.textContent=M.pairing;
fetch('/api/pair',{method:'POST',headers:{'content-type':'application/json'},credentials:'same-origin',body:JSON.stringify({code:code.value,name:document.getElementById('name').value})})
.then(function(r){return r.json().catch(function(){return {};}).then(function(b){if(r.ok){location.replace('/');return;}done();msg.textContent=M[b.error]||M.failed;});})
.catch(function(){done();msg.textContent=M.failed;});});
if(fromHash()){f.requestSubmit();}window.addEventListener('hashchange',function(){if(fromHash())f.requestSubmit();});})();
</script></body></html>`;
}

export function notBuiltPage(): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>${esc(PRODUCT_NAME)}</title></head><body><p>${esc(PHONE_REMOTE.pairPage.notBuilt)}</p></body></html>`;
}
