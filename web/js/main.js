// Argus UI - start up.
render(); setInterval(refresh, 15000);
document.addEventListener('visibilitychange', refresh);   // seen again: ask at once (hidden, refresh() asks nothing)
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register(url('sw.js')).catch(() => {});
