// Compatibility for an existing library bookmark. The room must be a top-level
// document. Its frame-ancestors policy and local storage stay intact.
leafy.register('mnemosyne-wall', {
  async show(el, api) {
    const links = await leafy.library();
    if (!el.isConnected) return;
    if (links.local) {
      location.replace(links.room);
      return;
    }
    el.innerHTML = `<div class="mw"><div class="mw-body"></div></div>`;
    const body = el.querySelector('.mw-body');
    if (links.room) {
      body.innerHTML = `<a class="mw-open primary" href="${api.esc(links.room)}" rel="noreferrer">Open walnut room</a>`;
    } else {
      body.innerHTML = `<div class="empty${links.error ? ' problem' : ''}"><b>${api.esc(links.error || 'Not set up yet')}</b>
        Check the library address in <code>mnemosyne.json</code> on the server.</div>
        <button class="mw-check" type="button">Check again</button>`;
      body.querySelector('button').onclick = () => this.show(el, api);
    }
  },
});
