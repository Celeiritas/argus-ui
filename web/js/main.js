// Argus UI - start up.
render(); setInterval(refresh, 15000);
document.addEventListener('visibilitychange', refresh);   // seen again: say what is old and ask at once
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register(url('sw.js')).catch(() => {});
