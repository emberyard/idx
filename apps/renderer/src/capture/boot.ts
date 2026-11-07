export {};
const wait = document.getElementById('capture-wait');
if (wait) wait.textContent = 'loading app';
try {
  await import('./main');
} catch (e) {
  const box = document.createElement('div');
  box.setAttribute('data-capture-error', '');
  box.style.cssText = 'position:fixed;inset:12px;z-index:999999;overflow:auto;background:#fff;color:#111;font:13px/1.4 ui-sans-serif,system-ui,sans-serif;white-space:pre-wrap;padding:12px';
  box.textContent = String(e);
  document.body.appendChild(box);
}
