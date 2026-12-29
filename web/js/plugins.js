// LeafyPlugins (docs/leafy-plugin.md).
// A static plugin's section shows its page in a sandboxed frame: its own opaque origin, so it can't read Argus's state or use its powers.
// One with its own address (own-origin.json, 4.42.0) gets an Open button instead: a different origin can't read Argus's answers or
// pass its POST checks either, without the sandbox (it can set cookies for the host name, which Argus never reads).
// A server plugin is trusted code the owner installed: its page script runs inside this page and calls leafy.register(id, {show, refresh}).
const leafy = (() => {
  const mods = {}, loads = {};
  if (plugin) {
    const full = $('#pluginFull'), toggle = $('#pluginToggle');
    function fold(closed) {
      document.body.classList.toggle('plugin-folded', closed);
      toggle.setAttribute('aria-expanded', String(!closed));
      toggle.title = !closed ? 'Hide navigation' : $('.an-managed .an-map') ? 'Show navigation' : 'Show navigation or drag this tab sideways';
      toggle.setAttribute('aria-label', closed ? 'Show navigation' : 'Hide navigation');
      $('path', toggle).setAttribute('d', closed ? 'M5 9l7 7 7-7' : 'M5 15l7-7 7 7');
      if (closed) toggle.focus({preventScroll:true});
    }
    // A frame may put its own control under the tab. Slide it aside without
    // touching the plugin or storing a preference on this device.
    let startX, moved = false;
    toggle.onpointerdown = e => {
      moved = false;
      if (toggle.getAttribute('aria-expanded') === 'true' || e.button !== 0 || $('.an-managed .an-map')) return;
      startX = e.clientX;
      toggle.setPointerCapture(e.pointerId);
    };
    toggle.onpointermove = e => {
      if (toggle.getAttribute('aria-expanded') === 'true' || !toggle.hasPointerCapture(e.pointerId) ||
          (!moved && Math.abs(e.clientX - startX) < 6)) return;
      moved = true;
      toggle.style.setProperty('--grip', (100 * e.clientX / document.documentElement.clientWidth) + '%');
    };
    toggle.onclick = e => {
      if (moved && e.detail) return;
      const close = toggle.getAttribute('aria-expanded') === 'true';
      fold(close);
      if (!close) $('#pluginTools [data-more]').focus({preventScroll:true});
    };
    // Keep the notice and the switcher reachable as text wraps or a device rotates.
    let inset;
    const measure = new ResizeObserver(() => {
      const notice = $('#silence').offsetHeight;
      const next = notice + $('body>header').offsetHeight;
      if (inset === next) return;
      inset = next;
      document.body.style.setProperty('--notice-height', notice + 'px');
      document.documentElement.style.scrollPaddingTop = inset + 'px';
      // The managed map measures its available height on window resize. The
      // host bar and notice can also change it without a viewport resize.
      if (plugin.id === 'ariad-node' && $('.an-managed .an-map')) {
        requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
      }
    });
    measure.observe($('#silence'));
    measure.observe($('body>header'));
    full.hidden = !document.fullscreenEnabled;
    full.onclick = async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.documentElement.requestFullscreen();
      } catch { toast('Full screen is not available here'); }
    };
    document.addEventListener('fullscreenchange', () => {
      const active = document.fullscreenElement === document.documentElement;
      full.title = active ? 'Exit full screen' : 'Full screen';
      full.setAttribute('aria-label', full.title);
      $('span', full).textContent = full.title;
      fold(active);
    });
  }

  // The existing server configuration is the only source of the library origin.
  // Never pass a search, a work ID or anything from the catalog to another host.
  async function library() {
    const bridge = PLUGINS.find(p => p.id === 'mnemosyne-wall' && p.kind === 'server');
    if (!bridge) return {};
    // Only the configured bridge may choose a destination. Never follow a
    // redirect to a different source of library settings.
    const data = await fetch(url('api/mnemosyne-wall/config'), {cache:'no-store', redirect:'error'})
      .then(r => r.ok ? r.json() : null).catch(() => null);
    if (!data) return {error: 'Library settings are unavailable.'};
    if (!data.configured || data.error) return {error: data.error};
    try {
      let raw = data.url;
      if (!raw && data.own && Number.isInteger(data.own.port)) {
        const origin = data.own.secure ? 'https://' + location.hostname : 'http://127.0.0.1';
        raw = origin + ':' + data.own.port + '/';
      }
      if (!raw || /[\s"'<>\\`]/.test(raw) || raw.startsWith('//')) throw Error();
      const root = new URL(raw, location.origin);
      if (!['http:', 'https:'].includes(root.protocol) || root.username || root.password) throw Error();
      root.pathname = root.pathname.replace(/\/(?:room\/?|index\.html)?$/, '') + '/';
      const room = new URL('room/', root);
      const local = room.hostname === location.hostname && room.protocol === location.protocol;
      if (local && PLUGINS.some(p => p.id === 'memory')) {
        room.searchParams.set('grove', new URL(url('memory'), location.origin).href);
      }
      if (eink.on()) room.searchParams.set('eink', '1');
      const view = name => {
        const u = new URL('./', root);
        u.searchParams.set('view', name);
        if (eink.on()) u.searchParams.set('surface', 'eink');
        return u.href;
      };
      return {room: room.href, local, catalog: view('ledger'), notes: view('notes'), activity: view('activity')};
    } catch { return {error: 'Check the library address.'}; }
  }
  function show(p) {
    if (p.kind === 'server') return showServer(p);
    const main = $('#main');
    if (main.querySelector(`.plugin[data-id="${p.id}"]`)) return;   // the 15 s refresh must never restart a running game
    if (p.own) return showOwn(p, main);
    main.innerHTML = `<section class="plugin" data-id="${esc(p.id)}" aria-labelledby="plugin-h">
      <h2 class="sr" id="plugin-h">${esc(p.name)}</h2>
      <iframe class="plugin-frame" src="${esc(url(`plugins/${p.id}/`))}" title="${esc(p.name)}" aria-describedby="frameHelp"
        sandbox="allow-scripts allow-pointer-lock allow-popups" allow="gamepad; fullscreen; autoplay" allowfullscreen referrerpolicy="no-referrer"></iframe>
      <p id="frameHelp" class="sr">Click the frame or Tab into it to give ${esc(p.name)} the keyboard.${p.version ? ` v${esc(p.version)}` : ''}</p></section>`;
  }
  // A static plugin with its own address (own-origin.json on the server, 4.42.0): no frame, a button that opens it in its own
  // tab, where its cache, storage and downloads work, plus its extra pages. The server sends "own" only where this browser can
  // reach it: through tailscale serve (secure) it is this page's host name with the HTTPS port serve publishes it on; on the
  // server itself it is the local port at 127.0.0.1, the only place that listens. Anywhere else there is no "own" and the frame stays.
  function showOwn(p, main) {
    const base = p.own.secure ? `https://${location.hostname}:${p.own.port}/` : `http://127.0.0.1:${p.own.port}/`;
    const links = (p.own.links || []).map(l => `<a href="${esc(base + l.path)}" target="_blank" rel="noopener">${esc(l.name)}<span class="sr"> (opens in a new tab)</span></a>`).join('');
    main.innerHTML = `<section class="plugin plugin-own" data-id="${esc(p.id)}" aria-labelledby="plugin-h">
      <h2 class="sr" id="plugin-h">${esc(p.name)}</h2>
      <div class="plugin-own-card">
        <a class="plugin-open primary" href="${esc(base)}" target="_blank" rel="noopener">Open ${esc(p.name)}<span class="sr"> (opens in a new tab)</span></a>
        ${links ? `<nav class="plugin-links" aria-label="More of ${esc(p.name)}">${links}</nav>` : ''}
        <p>${esc(p.name)} opens in its own tab, at its own address, so it loads quickly after the first visit and keeps your notes.${p.version ? ` <span class="ver">v${esc(p.version)}</span>` : ''}</p>
      </div></section>`;
  }

  // What a server plugin's page gets: its own API (api/<id>/...), answers as {ok, status, data}, and LeafyGrove's helpers:
  // the shared effects (fx.js) and hold-to-confirm (hold.js), so every page gives the same feedback.
  function api(p) {
    const call = async (path, init) => {
      try { const r = await fetch(url(`api/${p.id}/${path}`), init); return {ok: r.ok, status: r.status, data: await r.json().catch(() => null)}; }
      catch (e) { return {ok: false, status: 0, data: null}; }                     // no answer: the server is down or the network is
    };
    return {plugin: p, url, esc, toast, fx, holdConfirm, haptic, argus: {react: look.react, watch: look.watch}, live,
      get: path => call(path, {cache: 'no-store'}),
      post: (path, body) => call(path, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body || {})})};
  }
  // the page script (and style) load once, versioned by the server; the script registers itself
  function load(p) {
    return loads[p.id] ||= new Promise((ok, fail) => {
      if (p.style) { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = url(p.style); document.head.append(l); }
      const s = document.createElement('script'); s.src = url(p.page);
      s.onload = () => mods[p.id] ? ok(mods[p.id]) : fail(new Error(`${p.page} did not call leafy.register('${p.id}', …)`));
      s.onerror = () => fail(new Error(`${p.page} did not load`));
      document.head.append(s);
    });
  }
  // The narrow map normally puts two complete panes below each other. Keep
  // the plugin's actual nodes, input state and handlers when changing panes.
  function mapViews(body) {
    const root = $('.an-root.an-managed', body), head = root && $('.an-head', root);
    if (!head || $('#grovePanes', head)) return;
    const main = $('#main'), views = document.createElement('div');
    views.id = 'grovePanes';
    views.setAttribute('role', 'group');
    views.setAttribute('aria-label', 'Project view');
    views.innerHTML = '<button type="button" aria-pressed="true">Overview</button><button type="button" aria-pressed="false">Map</button>';
    const [overview, map] = views.children;
    head.insertBefore(views, $('.an-acts', head));
    // A wrapped action row on the smallest phones is taller than one row.
    new ResizeObserver(() => {
      main.style.scrollPaddingTop = (head.offsetHeight + 4) + 'px';
    }).observe(head);
    function choose(wall) {
      root.toggleAttribute('data-grove-map', wall);
      overview.setAttribute('aria-pressed', String(!wall));
      map.setAttribute('aria-pressed', String(wall));
      main.scrollTop = 0;
    }
    overview.onclick = () => choose(false);
    map.onclick = () => choose(true);
    // The plugin gives newly opened details focus without scrolling the
    // window. Return to the same map position when the details close.
    let saved = 0, detail = !!$('.am-upright .am-main.am-open', root);
    const watch = new MutationObserver(changes => {
      if (!changes.some(r => r.target.matches('.am-main'))) return;
      const open = !!$('.am-upright .am-main.am-open', root);
      if (open === detail) return;
      if (open) saved = main.scrollTop;
      main.scrollTop = open ? 0 : saved;
      detail = open;
    });
    watch.observe(root, {attributes:true, attributeFilter:['class'], subtree:true});
  }
  function showServer(p) {
    const main = $('#main'), open = main.querySelector(`.plugin-server[data-id="${p.id}"]`);
    if (open) { if (open.dataset.ready && !live.old) mods[p.id].refresh?.(open.querySelector('.plugin-body'), api(p)); return; }   // the 15 s refresh: new data, same page; while the news is old the page keeps what it has
    main.innerHTML = `<section class="plugin plugin-server" data-id="${esc(p.id)}" aria-labelledby="plugin-h">
      <h2 class="sr" id="plugin-h">${esc(p.name)}</h2><div class="plugin-body" aria-busy="true"><p class="plugin-wait">Loading ${esc(p.name)}…</p></div></section>`;
    const sec = main.querySelector('.plugin-server'), body = $('.plugin-body', sec);
    if (p.id === 'ariad-node') body.setAttribute('data-opaque','');
    load(p).then(m => { body.innerHTML = ''; body.removeAttribute('aria-busy'); sec.dataset.ready = '1'; return m.show(body, api(p)); })
      .then(() => { if (p.id === 'ariad-node' && body.isConnected) mapViews(body); })
      .catch(e => { console.error(e); delete sec.dataset.ready; body.removeAttribute('aria-busy');
        body.innerHTML = `<div class="empty"><b>${esc(p.name)} didn't load</b>Reload the page to try again. If it keeps happening, check the plugin's page script on the server.</div>`; });
  }
  function register(id, mod) { mods[id] = mod; }
  return {show, register, library};
})();
