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
  check(p.errors.length === 0, 'no page errors ' + p.errors.join(' | '));
});
