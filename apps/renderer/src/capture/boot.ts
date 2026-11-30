export {};
const wait = document.getElementById('capture-wait');
if (wait) wait.textContent = 'loading app';
try {
  await import('./main');
} catch (e) {
  const box = document.createElement('div');
  box.setAttribute('data-capture-error', '');
  box.style.cssText = 'position:fixed;inset:1em;z-index:var(--idx-layer-raised);overflow:auto;background:var(--idx-card);color:var(--idx-foreground);font:inherit;white-space:pre-wrap;padding:1em';
  box.textContent = String(e);
  document.body.appendChild(box);
}
