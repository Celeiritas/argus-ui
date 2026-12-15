// refresh() must not redraw a button that is held (web/js/core.js, docs/fx.md): a hold that begins while the state request is
// still out used to lose its button, because only the start of refresh() asked "is something held?". The request is held back
// here until the hold has begun; then the answer arrives and the very same button must still be in the page and finish.
const {BASE, check, page, center, run} = require('./lib');
run(async b => {
  const p = await page(b);
  await p.goto(BASE + 'argus'); await p.waitForTimeout(800);
  await p.evaluate(() => {
    const e = document.createElement('button'); e.id = 'rh'; e.textContent = 'Send held thing'; $('#main').prepend(e);
    window.rhBtn = e; window.rhDone = 0; holdConfirm(e, async () => { window.rhDone++; });
  });
  let open, asked = false; const gate = new Promise(r => { open = r; });
  await p.route(/api\/state/, async route => { asked = true; await gate; await route.continue(); });
  await p.evaluate(() => { window.rhRefresh = refresh(); });                       // the request goes out and waits at the gate
  for (let i = 0; i < 50 && !asked; i++) await p.waitForTimeout(100);
  check(asked, 'refresh() has a state request out');
  const btn = p.locator('#rh'), [x, y] = await center(btn);
  await p.mouse.move(x, y); await p.mouse.down(); await p.waitForTimeout(400);
  check(await btn.evaluate(e => e.classList.contains('holding')), 'a hold began while the request was out');
  open();
  await p.evaluate(() => window.rhRefresh);                                           // the answer has arrived and refresh() is done
  check(await p.evaluate(() => window.rhBtn.isConnected && document.getElementById('rh') === window.rhBtn), 'the held button is the same element in the page, not a copy');
  check(await btn.evaluate(e => e.classList.contains('holding')) && /^Hold… [123]$/.test(await btn.locator('.hold-label').textContent()), 'and it is still counting down under the finger');
  await p.waitForTimeout(3200); await p.mouse.up(); await p.waitForTimeout(300);
  check(await p.evaluate(() => window.rhDone) === 1, 'the hold completes and sends once');
  await p.evaluate(() => refresh()); await p.waitForTimeout(300);
  check(await p.evaluate(() => !document.getElementById('rh')), 'after the hold, the next refresh draws the page again');
  // a power that begins and ends while a refresh is out (a quick strike, a slow phone link): the old answer is dropped,
  // even though busy is false again by the time it lands (#96 review 5)
  let open2, asked2 = false; const gate2 = new Promise(r => { open2 = r; });
  await p.unroute(/api\/state/);
  await p.route(/api\/state/, async route => { asked2 = true; await gate2; await route.continue(); });
  await p.evaluate(() => { window.rhRefresh = refresh(); });
  for (let i = 0; i < 50 && !asked2; i++) await p.waitForTimeout(100);
  check(asked2, 'a second refresh() has a state request out');
  await p.evaluate(() => { busy = true; strikes++; S = {...S, rhMark: 1}; busy = false; });   // the strike and its own refresh, done
  open2(); await p.evaluate(() => window.rhRefresh);
  check(await p.evaluate(() => S.rhMark === 1), 'the answer fetched before the strike began does not replace the newer state');
  await p.unroute(/api\/state/);
  await p.evaluate(() => refresh()); await p.waitForTimeout(300);
  check(await p.evaluate(() => S.rhMark === undefined), 'the next refresh takes the state again');
  check(p.errors.length === 0, 'no page errors ' + p.errors.join(' | '));
});
