// Library Wall: thin host bridge to a standalone Mnemosyne server (docs/mnemosyne.md).
// Mounts the configured server with ?embed=argus in iframe mode alongside an Open full tab link,
// or offers a clean launch card in tab mode. In e-ink mode (docs/eink.md) the address also says surface=eink.
// Once an iframe is mounted, argus-ui's 15 s refresh()
// leaves it untouched so reading, audio playback, and 3D inspection are never interrupted.
leafy.register('mnemosyne-wall', (() => {
  function safeUrl(raw) {
    const s = String(raw || '').trim();
    if (!s || /[\x00-\x1f\x7f\s"'<>\\`]/.test(s) || s.startsWith('//')) return '';
    try {
      const u = new URL(s, location.origin);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
      return u.href;
    } catch (e) {
      return '';
    }
  }

  function ownUrl(own) {
    if (!own || typeof own !== 'object') return '';
    const port = Number(own.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return '';
    const host = own.secure ? location.hostname : '127.0.0.1';
    const scheme = own.secure ? 'https:' : 'http:';
    return `${scheme}//${host}:${port}/`;
  }

  function withEmbed(baseHref, embed) {
    const u = new URL(baseHref, location.origin);
    if (embed) u.searchParams.set('embed', embed);
    else u.searchParams.delete('embed');
    if (eink.on()) u.searchParams.set('surface', 'eink');
    else u.searchParams.delete('surface');
    return u.href;
  }

  function resolveTarget(d) {
    if (!d || typeof d !== 'object') return null;
    const direct = safeUrl(d.url);
    if (direct) return {baseHref: direct, mode: d.mode === 'tab' ? 'tab' : 'iframe'};
    const own = ownUrl(d.own);
    if (own) return {baseHref: own, mode: d.mode === 'tab' ? 'tab' : 'iframe'};
    return null;
  }

  // e-ink mode went on or off: a library that shows is asked for the other look
  let asked = 0, again = () => {};
  document.addEventListener('leafy-eink', () => again());

  function renderSetup(el, api, errText) {
    again = () => {};
    const body = el.querySelector('.mw-body');
    const sum = el.querySelector('.mw-sum');
    const acts = el.querySelector('.mw-acts');
    const esc = api.esc;
    el.dataset.mwState = errText ? 'error' : 'setup';
    sum.textContent = errText || 'Not set up yet';
    acts.innerHTML = '<button type="button" class="mw-check">Check again</button>';
    el.querySelector('.mw-check').onclick = () => draw(el, api, true);
    if (errText) {
      body.innerHTML = `<div class="empty problem"><b>${esc(errText)}</b>Check <code>~/.config/argus-ui/mnemosyne.json</code> on the server. It should hold a relative path such as <code>{"url": "/mnemosyne/", "mode": "iframe"}</code>, an <code>http://</code> or <code>https://</code> address, or an <code>own</code> origin with <code>secure</code> and <code>port</code>.</div>`;
      return;
    }
    body.innerHTML = `<div class="empty"><b>Not set up yet</b>Add <code>~/.config/argus-ui/mnemosyne.json</code> on the server pointing at your standalone library address, for example <code>{"url": "/mnemosyne/", "mode": "iframe"}</code> or <code>{"mode": "tab", "own": {"secure": true, "port": 18443}}</code>. No restart is needed: press Check again once the file is in place.</div>`;
  }

  function renderMounted(el, api, target) {
    again = () => renderMounted(el, api, target);
    const body = el.querySelector('.mw-body');
    const sum = el.querySelector('.mw-sum');
    const acts = el.querySelector('.mw-acts');
    const esc = api.esc;
    const fullHref = withEmbed(target.baseHref, '');
    const embedHref = withEmbed(target.baseHref, 'argus');

    sum.textContent = 'Library ready';

    if (target.mode === 'tab') {
      el.dataset.mwState = 'tab';
      acts.innerHTML = `<a class="mw-open primary" href="${esc(fullHref)}" target="_blank" rel="noopener noreferrer">Open full tab<span class="sr"> (opens in a new tab)</span></a>
        <button type="button" class="mw-inline">Embed here</button>`;
      body.innerHTML = `<div class="mw-card"><p>Configured to open in its own tab so browser storage, PWA install, and e-ink reading stay on its own origin.</p></div>`;
      el.querySelector('.mw-inline').onclick = () => renderMounted(el, api, {...target, mode: 'iframe'});
      return;
    }

    el.dataset.mwState = 'iframe';
    el.dataset.mwSrc = embedHref;
    acts.innerHTML = `<a class="mw-open" href="${esc(fullHref)}" target="_blank" rel="noopener noreferrer">Open full tab<span class="sr"> (opens in a new tab)</span></a>
      <button type="button" class="mw-full">Show full screen</button>`;
    body.innerHTML = `<div class="mw-wrap"><iframe class="mw-frame" src="${esc(embedHref)}" title="Mnemosyne's Library"
      allow="fullscreen" allowfullscreen referrerpolicy="no-referrer" loading="eager"></iframe></div>`;
    const frame = el.querySelector('.mw-frame');
    el.querySelector('.mw-full').onclick = () => {
      const req = frame && frame.requestFullscreen ? frame.requestFullscreen() : Promise.reject();
      Promise.resolve(req).catch(() => api.toast('Full screen is not available here'));
    };
  }

  async function draw(el, api, force) {
    // Never disturb a live mounted iframe across argus-ui's 15 s refresh cycle.
    if (!force && el.querySelector('iframe.mw-frame')) return;
    const n = ++asked;
    const {ok, data: d} = await api.get('config');
    if (n !== asked) return;
    if (!force && el.querySelector('iframe.mw-frame')) return;
    if (!ok || !d) {
      renderSetup(el, api, 'No answer from the server');
      return;
    }
    if (d.error) {
      renderSetup(el, api, d.error);
      return;
    }
    const target = d.configured ? resolveTarget(d) : null;
    if (!target) {
      renderSetup(el, api, '');
      return;
    }
    renderMounted(el, api, target);
  }

  return {
    async show(el, api) {
      el.innerHTML = `<div class="mw panel">
        <div class="mw-head"><div><h3>Mnemosyne's Library</h3><p class="mw-sum" aria-live="polite"></p></div>
          <div class="mw-acts"></div></div>
        <div class="mw-body"></div></div>`;
      await draw(el, api, true);
    },
    refresh(el, api) {
      if (el.querySelector('iframe.mw-frame')) return;
      return draw(el, api, false);
    },
  };
})());
