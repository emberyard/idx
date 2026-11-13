import { PHONE_REMOTE, PRODUCT_NAME } from '@idx/protocol/config';

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * IDX-624: the only page an unpaired phone can load. No data, no app code: a code field (filled from the URL fragment of
 * the QR, which never reaches the server's request line), a name, and a POST to /api/pair. Colours are the browser's own
 * system colours (light and dark), so nothing here duplicates the design tokens. The button is the text colour, not the
 * system accent, so a blue OS accent does not shout on this one screen. `nonce` admits the one inline script.
 */
export function pairPage(nonce: string): string {
  const c = PHONE_REMOTE.pairPage;
  const messages = JSON.stringify({ wrong: c.wrong, expired: c.expired, limited: c.limited, full: c.full, failed: c.failed, pairing: c.pairing });
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="color-scheme" content="light dark"><meta name="referrer" content="no-referrer">
<title>${esc(PRODUCT_NAME)} · ${esc(c.title)}</title>
<style nonce="${nonce}">
body{margin:0;font:17px/1.45 -apple-system,system-ui,sans-serif;background:Canvas;color:CanvasText}
main{max-width:420px;margin:0 auto;padding:max(24px,env(safe-area-inset-top)) 20px max(32px,env(safe-area-inset-bottom))}
h1{font-size:24px;margin:8px 0}p{margin:0 0 20px;opacity:.8}
label{display:block;font-weight:600;margin:16px 0 6px}
input{box-sizing:border-box;width:100%;min-height:44px;font:inherit;padding:12px;border-radius:10px;border:1px solid GrayText;background:Field;color:FieldText}
#code{font:600 24px ui-monospace,Menlo,monospace;letter-spacing:.2em;text-transform:uppercase}
button{margin-top:24px;width:100%;min-height:44px;font:inherit;font-weight:600;padding:14px;border-radius:12px;border:0;background:CanvasText;color:Canvas}
#msg{margin-top:16px;min-height:1.5em}
</style></head><body><main>
<h1>${esc(c.title)}</h1><p>${esc(c.intro)}</p>
<form id="f"><label for="code">${esc(c.codeLabel)}</label>
<input id="code" name="code" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" maxlength="${PHONE_REMOTE.pairing.codeLength + 4}" required>
<label for="name">${esc(c.nameLabel)}</label>
<input id="name" name="name" value="${esc(c.defaultName)}" maxlength="${PHONE_REMOTE.pairing.deviceNameMaxChars}" required>
<button type="submit">${esc(c.submit)}</button><div id="msg" role="status" aria-live="polite"></div></form>
</main><script nonce="${nonce}">
(function(){var M=${messages};var f=document.getElementById('f'),code=document.getElementById('code'),msg=document.getElementById('msg');
function fromHash(){var h=location.hash.replace(/^#/,'');if(!h)return false;code.value=decodeURIComponent(h);history.replaceState(null,'',location.pathname);return true;}
f.addEventListener('submit',function(e){e.preventDefault();msg.textContent=M.pairing;
fetch('/api/pair',{method:'POST',headers:{'content-type':'application/json'},credentials:'same-origin',body:JSON.stringify({code:code.value,name:document.getElementById('name').value})})
.then(function(r){return r.json().catch(function(){return {};}).then(function(b){if(r.ok){location.replace('/');return;}msg.textContent=M[b.error]||M.failed;});})
.catch(function(){msg.textContent=M.failed;});});
if(fromHash()){f.requestSubmit();}window.addEventListener('hashchange',function(){if(fromHash())f.requestSubmit();});})();
</script></body></html>`;
}

export function notBuiltPage(): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>${esc(PRODUCT_NAME)}</title></head><body><p>${esc(PHONE_REMOTE.pairPage.notBuilt)}</p></body></html>`;
}
