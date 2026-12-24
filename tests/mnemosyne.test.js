// Library Wall (docs/mnemosyne.md): the bundled mnemosyne-wall server plugin reads ARGUS_MNEMOSYNE_WALL
// (FIXTURES/mnemosyne/mnemosyne.json), which is absent by default until this test writes it and is set aside
// in finally so every other check sees "Not set up yet". Checks Today's line before and after config,
// iframe mount with ?embed=argus, iframe preservation across refresh(), Open full tab link, tab/own mode,
// XSS text escaping, and 375 px phone width with zero horizontal overflow and 44 px hit targets.
const {BASE, check, page, noOverflow, shot, run} = require('./lib');
const fs = require('fs'), path = require('path');

const DIR = path.join(process.env.FIXTURES, 'mnemosyne');
const CONF = path.join(DIR, 'mnemosyne.json');
let n = 0;
const aside = f => { if (fs.existsSync(f)) fs.renameSync(f, `${f}.set-aside-${Date.now()}-${++n}`); };
const writeCfg = obj => { fs.mkdirSync(DIR, {recursive: true}); fs.writeFileSync(CONF, JSON.stringify(obj)); };

run(async b => {
  aside(CONF);
  try {
    const p = await page(b);
    await p.route('**/mnemosyne-stub/**', r => r.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><title>Standalone Library</title><main><h1>Standalone Library Wall</h1></main>',
    }));

    const st = await (await p.request.get(BASE + 'api/state')).json();
    const pl = st.plugins.find(x => x.id === 'mnemosyne-wall');
    check(pl && pl.kind === 'server' && pl.name === "Mnemosyne's Library" && pl.icon === 'icon.png' && !pl.agent,
      "Mnemosyne's Library is a bundled server plugin with icon.png and its own section, no agent collision");

    const status = async () => (await (await p.request.get(BASE + 'api/mnemosyne-wall/status')).json());

    // 1. Unconfigured: Today's line says Not set up yet, never Needs you; section shows plain-English setup instructions
    check(JSON.stringify(await status()) === JSON.stringify({
      line: 'Not set up yet: add a library address', needs: false, action: '', news: false,
    }), 'unconfigured: status says "Not set up yet" and needs is false');

    await p.goto(BASE + 'home');
    const tile = p.locator('.news a.qline[data-id="mnemosyne-wall"]');
    await p.locator('.news [data-today=still]').click(); const still = p.locator('#todayBody .srow[data-id="mnemosyne-wall"]');
    check(await tile.count() === 0 && /Not set up yet/.test(await still.textContent()) && await still.locator('b').textContent() === "Mnemosyne's Library", "Today: nothing new, so Mnemosyne's Library is in the list behind the last line (4.86.0)");
    await p.keyboard.press('Escape');
    check(await p.locator('.need', {hasText: "Mnemosyne's Library"}).count() === 0, 'and no row in "Needs you"');

    await p.goto(BASE + 'mnemosyne-wall');
    await p.locator('.mw .empty').waitFor({timeout: 5000});
    check(/Not set up yet/.test(await p.locator('.mw .empty b').textContent())
      && /mnemosyne\.json/.test(await p.locator('.mw .empty').textContent()),
      'unconfigured section: plain-English setup instructions');

    // 2. Configured in iframe mode: Today says Library ready, section mounts ?embed=argus iframe + Open full tab
    writeCfg({url: '/mnemosyne-stub/', mode: 'iframe'});
    check((await status()).line === 'Library ready', 'configured: status says "Library ready"');

    await p.goto(BASE + 'home');
    await p.locator('.news [data-today=still]').click();
    check(/Library ready/.test(await still.textContent()), 'Today: its line in that list updates to "Library ready"'); await p.keyboard.press('Escape');

    await p.goto(BASE + 'mnemosyne-wall');
    const frame = p.locator('.mw iframe.mw-frame');
    await frame.waitFor({timeout: 5000});
    const src = await frame.getAttribute('src');
    const openHref = await p.locator('.mw a.mw-open').getAttribute('href');
    const openTarget = await p.locator('.mw a.mw-open').getAttribute('target');
    check(/\/mnemosyne-stub\/\?embed=argus$/.test(src), `iframe src carries ?embed=argus (${src})`);
    check(/\/mnemosyne-stub\/$/.test(openHref) && !/embed=/.test(openHref) && openTarget === '_blank',
      `Open full tab links cleanly without embed=argus (${openHref})`);

    // 3. Iframe is preserved untouched across argus-ui's 15 s refresh()
    await frame.evaluate(el => { el.__keepMounted = 'stay'; });
    await p.evaluate(() => refresh());
    await p.waitForTimeout(400);
    const preserved = await frame.evaluate(el => el.__keepMounted);
    check(preserved === 'stay' && await p.locator('.mw iframe.mw-frame').count() === 1,
      'mounted iframe is preserved across refresh() without reloading');

    // e-ink mode (docs/eink.md): the library is told in its address, and asked again when the mode changes
    await p.evaluate(() => eink.save({eink: 'on'}));
    const told = [await frame.getAttribute('src'), await p.locator('.mw a.mw-open').getAttribute('href')];
    await p.evaluate(() => eink.save({eink: 'auto'}));
    check(/\?embed=argus&surface=eink$/.test(told[0]) && /\/\?surface=eink$/.test(told[1]) && await frame.getAttribute('src') === src, `e-ink mode: the library shows its own e-ink look, here and in its tab (${told.join(' ')})`);

    // 4. Tab mode with own origin
    writeCfg({mode: 'tab', own: {secure: false, port: 18443}});
    await p.goto(BASE + 'mnemosyne-wall');
    await p.locator('.mw .mw-card').waitFor({timeout: 5000});
    const tabHref = await p.locator('.mw a.mw-open').getAttribute('href');
    check(tabHref === 'http://127.0.0.1:18443/' && await p.locator('.mw iframe.mw-frame').count() === 0
      && await p.locator('.mw .mw-inline').count() === 1,
      `tab mode with own origin opens http://127.0.0.1:18443/ with Embed here option (${tabHref})`);
    // what shows now is what e-ink mode draws again: the library opened here stays open, and a setting that broke stays told
    const turn = on => p.evaluate(on => eink.save({eink: on}), on);
    await p.locator('.mw .mw-inline').click(); await turn('on');
    check(await frame.count() === 1 && /surface=eink$/.test(await frame.getAttribute('src')), 'e-ink mode leaves the library open that was opened with Embed here'); await turn('auto');
    await p.reload(); await p.locator('.mw .mw-card').waitFor(); writeCfg({mode: 'tab'});
    await p.evaluate(() => refresh()); await p.locator('.mw .empty').waitFor({timeout: 5000}); await turn('on');
    check(await p.locator('.mw .empty').count() === 1, 'and the setup text stays when the address is gone'); await turn('auto');

    // 5. XSS text escaping on error message
    const xss = await page(b);
    const payload = '<img src=x onerror=alert(1)> <b>bad</b>';
    await xss.route('**/api/mnemosyne-wall/config*', r => r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ok: true, configured: false, url: '', mode: 'iframe', own: null, error: payload}),
    }));
    await xss.goto(BASE + 'mnemosyne-wall');
    await xss.locator('.mw .empty.problem').waitFor({timeout: 5000});
    const errHeading = await xss.locator('.mw .empty.problem b').textContent();
    check(errHeading === payload && await xss.locator('.mw .mw-body img').count() === 0,
      'markup in config error is escaped as text, never injected as HTML');

    // 6. 375 px phone width: zero horizontal overflow and >= 44 px hit targets
    writeCfg({url: '/mnemosyne-stub/', mode: 'iframe'});
    const ph = await page(b, 375, 760);
    await ph.route('**/mnemosyne-stub/**', r => r.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><title>Standalone Library</title><main><h1>Standalone Library Wall</h1></main>',
    }));
    await ph.goto(BASE + 'mnemosyne-wall');
    await ph.locator('.mw iframe.mw-frame').waitFor({timeout: 5000});
    const openBox = await ph.locator('.mw a.mw-open').evaluate(e => [e.offsetWidth, e.offsetHeight]);
    const fullBox = await ph.locator('.mw .mw-full').evaluate(e => [e.offsetWidth, e.offsetHeight]);
    check(await noOverflow(ph) && openBox[1] >= 44 && fullBox[0] >= 44 && fullBox[1] >= 44,
      `375 px: zero horizontal overflow, Open full tab ${openBox.join('x')} px, Show full screen ${fullBox.join('x')} px`);
    await shot(ph, 'mnemosyne-phone');

    check(p.errors.length === 0 && xss.errors.length === 0 && ph.errors.length === 0,
      'no page errors ' + p.errors.concat(xss.errors, ph.errors).join(' | '));
  } finally {
    aside(CONF);
  }
});
