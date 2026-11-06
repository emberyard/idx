const wait = document.getElementById('capture-wait');
if (wait) wait.textContent = 'loading app';
await import('./main');
