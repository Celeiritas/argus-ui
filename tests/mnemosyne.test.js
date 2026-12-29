// Navigation through the actual shell. Only the configured library and its
// synthetic destination are intercepted. No user configuration is changed.
const {BASE, check, page, noOverflow, run} = require('./lib');

run(async b => {
  for (const width of [2752, 375]) {
    const p = await page(b, width, width === 375 ? 760 : 1040);
    const server = new URL(BASE).origin;
    let config = {configured: false};
    let redirect = false, followed = false;
    await p.route('**/api/mnemosyne-wall/config*', route => route.fulfill(redirect
      ? {status:302, headers:{location:BASE+'redirected-config'}} : {json: {ok: true, ...config}}));
    p.on('request', request => { if (request.url() === BASE+'redirected-config') followed = true; });
    await p.route('**/mnemosyne-stub/**', route => route.fulfill({
      contentType: 'text/html', body: '<main><h1>Walnut room</h1></main>',
    }));
    await p.goto(BASE + 'mnemosyne-wall');
    await p.locator('.mw .empty').waitFor();
    check(await p.locator('#moreList a[aria-current=page]').getAttribute('data-id') === 'memory' &&
      await p.locator('header h1').textContent() === 'Mnemosyne', 'the old bookmark and Sections identify the same library');
    check(/Not set up yet/.test(await p.locator('.mw .empty').textContent()), 'setup explained');
    redirect = true;
    const rejected = await p.evaluate(async () => {
      const original = window.fetch;
      let mode;
      window.fetch = (input, init) => {
        const request = new Request(input, init);
        if (request.url.endsWith('/api/mnemosyne-wall/config')) mode = request.redirect;
        return original(input, init);
      };
      try { const answer = await leafy.library(); return {mode, error:answer.error}; }
      finally { window.fetch = original; }
    });
    check(rejected.mode === 'error' && !followed && rejected.error === 'Library settings are unavailable.',
      'library settings refuse redirects ('+rejected.mode+')');
    redirect = false;
    const payload = '<b>unexpected config</b>';
    config = {configured: false, error: payload};
    await p.click('.mw-check');
    await p.locator('.empty.problem').waitFor();
    check(await p.locator('.empty.problem b').textContent() === payload && await p.locator('.empty.problem b b').count() === 0,
      'configuration problems render as text');
    config = {configured: true, mode: 'iframe', url: '/mnemosyne-stub/'};
    for (const section of ['memory', 'mnemosyne-wall']) {
      await p.goto(BASE + section);
      await p.waitForURL('**/mnemosyne-stub/room/**');
      const target = new URL(p.url());
      check(target.origin === server && target.searchParams.get('grove') === BASE + 'memory' &&
        !target.searchParams.has('embed') && await p.locator('iframe').count() === 0, section + ' opens one top-level room');
    }
    await p.goto(BASE + 'memory?view=research');
    await p.locator('#lib-search').waitFor();
    check(await p.locator('.library-nav').isVisible() && await p.locator('#lib-preview').isHidden(), 'research keeps a way back to the same room');
    check(await p.locator('.library-nav a[href*="view=activity"]').count() === 1 &&
      await p.locator('.library-nav a[href*="view=notes"]').count() === 1, 'activity and notes are reachable');
    check(await noOverflow(p) && await p.locator('#main').evaluate(el => el.clientWidth >= document.documentElement.clientWidth - 1),
      'plugin fills the ' + width + 'px viewport');
    await p.locator('#pluginTools [data-more]').click();
    check(await p.locator('#moreList a[href$="/memory"]').count() === 1 &&
      !await p.locator('#moreList a[href$="/mnemosyne-wall"]').count(), 'one Mnemosyne in the sections menu');
    await p.keyboard.press('Escape');
    config = {configured: true, own: {secure: false, port: 18443}, mode: 'tab'};
    await p.route('http://127.0.0.1:18443/**', route => route.fulfill({contentType: 'text/html', body: '<main>Room</main>'}));
    await p.goto(BASE + 'mnemosyne-wall');
    await p.waitForURL('http://127.0.0.1:18443/room/**');
    check(!new URL(p.url()).searchParams.has('embed'), 'separate port opens without an iframe');
    config = {configured: true, url: 'https://library.example/'};
    await p.goto(BASE + 'mnemosyne-wall');
    await p.locator('.mw-open').waitFor();
    check(await p.locator('.mw-open').getAttribute('href') === 'https://library.example/room/', 'another host needs an explicit click');
    check(p.errors.length === 0, 'no page errors ' + p.errors.join(' | '));
    await p.close();
  }
});
