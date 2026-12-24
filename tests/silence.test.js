// Old news never looks new (4.79.0, docs/home.md "When the server does not answer"): two misses in a row and one line says so,
// the green marks go grey and a button that sends says why it does not; the next good answer clears it all. One lost or slow
// request is not an outage. A section that breaks keeps its line, marked. A page nobody sees asks nothing, asks at once when it
// is seen again, and calls what it shows old when no quick answer comes.
const {BASE, check, page, noOverflow, shot, run} = require('./lib');
const API = /\/api\//, line = p => p.locator('#silence');
const heading = p => p.locator('#needs-h').textContent({timeout: 2000}).then(t => t.trim(), () => '');
const seen = async (p, sel, ms) => p.locator(sel).first().waitFor({timeout: ms}).then(() => true, () => false);
const json = (route, body) => route.fulfill({json: body});
// a page whose sections all have nothing to ask, so Today is calm
async function calm(p) {
  await p.route('**/api/state', async r => { const j = await (await r.fetch()).json(); Object.assign(j, {alerts: [], watch: [], needs: [], jobs: j.jobs.filter(x => x.state !== 'failed')}); await json(r, j); });
  await p.route('**/api/*/status', r => json(r, {line: 'All fine here', needs: false}));
}
const SILENT = /^The server does not answer\. What you see is from \d{1,2}:\d\d [AP]M\.$/, ASKING = /^What you see is from \d{1,2}:\d\d [AP]M\. Asking again…$/;
const hang = () => {};                                      // a route that takes the request and never answers it
// every text the line under the bar has had since this was called ('' while it is hidden)
const lines = p => p.evaluate(() => { const l = document.getElementById('silence'), all = window.lineSaid = []; new MutationObserver(() => all.push(l.hidden ? '' : l.textContent)).observe(l, {attributes: true, childList: true}); });
const linesSaid = p => p.evaluate(() => window.lineSaid.filter(Boolean));
const hide = (p, on) => p.evaluate(on => { Object.defineProperty(document, 'hidden', {configurable: true, get: () => on}); document.dispatchEvent(new Event('visibilitychange')); }, on);

// Today and Argus: the server goes away
async function silent(b, at, w, h) {
  const p = await page(b, w, h), name = `${at || 'today'} ${w}`;
  await p.goto(BASE + at); await p.waitForTimeout(2500);
  await p.evaluate(() => { window.turns = []; document.addEventListener('leafy-live', () => window.turns.push(live.ok)); });
  const good = await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ok'));
  await p.route(API, r => r.abort());
  await p.evaluate(() => refresh()); await p.waitForTimeout(300);
  check(!await line(p).isVisible().catch(() => false), `${name}: one miss says nothing yet`);
  check(await seen(p, '#silence', 35000), `${name}: the line is there within 35 s`);
  const said = await line(p).textContent().catch(() => '');
  check(SILENT.test(said), `${name}: it says so, and from when the page is: "${said}"`);
  check(await line(p).getAttribute('role').catch(() => '') === 'status', `${name}: a screen reader hears it`);
  await p.evaluate(() => scrollTo(0, 400)); await p.waitForTimeout(100);
  check(await line(p).evaluate(e => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }).catch(() => false), `${name}: it stays in sight on a scrolled page`);
  await p.evaluate(() => scrollTo(0, 0));
  check(await noOverflow(p), `${name}: no sideways scrolling`);
  check(good !== await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ok')), `${name}: the green marks are grey`);
  if (!at) check(/^\d+ things? needed you at \d{1,2}:\d\d [AP]M( · |$)/.test(await heading(p)), `${name}: the heading speaks of then ("${await heading(p)}")`);
  await shot(p, `silence-${at || 'today'}-${w}`);
  // a button that sends: off, in its place, and a press sends nothing and says why
  const b1 = p.locator(at ? '.card button[data-act=bolt]' : '#modePill button[data-mode-to]').first(), posts = [];
  p.on('request', r => { if (r.method() === 'POST') posts.push(r.url()); });
  check(await b1.getAttribute('aria-disabled') === 'true', `${name}: a button that sends is off`);
  await b1.focus(); await p.keyboard.press('Enter'); await p.waitForTimeout(200);
  check(posts.length === 0 && await p.locator('#toastText').textContent() === 'The server does not answer. Nothing was sent.' && await b1.evaluate(e => e === document.activeElement),
    `${name}: Enter on it sends nothing, says why and keeps the focus ("${await p.locator('#toastText').textContent()}")`);
  await b1.click({force: true, delay: 3300}); await p.waitForTimeout(200);
  check(posts.length === 0, `${name}: nor does a long press`);
  if (at) {
    await p.locator('#boltHome').click({force: true}); await p.waitForTimeout(100);
    check(await p.locator('#boltHome').getAttribute('aria-pressed') === 'false', `${name}: Zeus's bolt stays home`);
  }
  await p.unroute(API); await p.evaluate(() => refresh()); await p.waitForTimeout(1500);
  check(await line(p).isHidden() && await b1.getAttribute('aria-disabled') === null && good === await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ok')),
    `${name}: the next good answer takes the line away and gives the buttons and the colours back`);
  if (!at) check(/^\d+ things? needs? you$/.test(await heading(p)), `${name}: and the heading speaks of now ("${await heading(p)}")`);
  check(JSON.stringify(await p.evaluate(() => window.turns)) === '[false,true]', `${name}: plugins hear both changes (leafy-live)`);
  check(p.errors.length === 0, `${name}: no page errors ${p.errors.join(' | ')}`);
  await p.close();
}

// an error is not an answer: a 500 with a JSON body never becomes the page's state
async function errors(b) {
  const p = await page(b); await calm(p); await p.goto(BASE); await p.waitForTimeout(1500); await p.evaluate(() => refresh()); await p.waitForTimeout(1000);
  check(await heading(p) === 'Nothing needs you', `calm to begin with ("${await heading(p)}")`);
  await p.unroute('**/api/state'); await p.route('**/api/state', r => r.fulfill({status: 500, json: {ok: false, msg: 'server error'}}));
  await p.evaluate(() => refresh()); await p.waitForTimeout(300);
  check(await p.evaluate(() => Array.isArray(S.jobs)), 'a 500 is not taken as the state');
  check(await seen(p, '#silence', 35000) && /^Nothing needed you at \d{1,2}:\d\d [AP]M$/.test(await heading(p)), `and is a miss like silence ("${await heading(p)}")`);
  // a refusal is an answer: the page says what the server said, not that it is silent
  const msg = 'This page is private and someone@example.com is not on its list of people.';
  await p.unroute('**/api/state'); await p.route('**/api/state', r => r.fulfill({status: 403, json: {ok: false, msg}})); await p.evaluate(() => refresh());
  const said = await line(p).textContent();
  check(said.startsWith(`The server refused this page: ${msg} What you see is from `), `a refusal says what the server said ("${said}")`);
  check(p.errors.length === 0, 'errors: no page errors ' + p.errors.join(' | '));
  await p.close();
}

// sections that break while the server answers
async function parts(b) {
  const p = await page(b, 390, 844); await calm(p);
  await p.route('**/api/throne/status', r => json(r, {line: '1 deploy waiting', needs: true, action: 'Review app 9.9.9'}));
  await p.goto(BASE); await p.waitForTimeout(1500); await p.evaluate(() => refresh()); await p.waitForTimeout(800);
  check(await heading(p) === '1 thing needs you', `before: "${await heading(p)}"`);
  await p.route('**/api/throne/status', r => json(r, {line: null, needs: false, failed: true}));     // it threw, says the server
  await p.route('**/api/memory/status', r => r.abort());                                             // it did not answer at all
  await p.route('**/api/chiron/status', r => r.fulfill({status: 500, json: {ok: false}}));
  await p.route('**/api/mentor/status', r => r.abort());
  await p.route('**/api/mail/status', r => r.fulfill({status: 403, json: {error: 'Not for you'}}));  // an answer: nothing to say
  await p.evaluate(() => refresh()); await p.waitForTimeout(800);
  const row = (await p.locator('.need[data-key="needs-throne"]').textContent({timeout: 1000}).catch(() => '')).replace(/\s+/g, ' ');
  check(/Zeus did not answer\. ?Last said at \d{1,2}:\d\d [AP]M: 1 deploy waiting/.test(row) && /Open Zeus/.test(row), `the row that needed him stays and says what it last said: ${row}`);
  const news = id => p.locator(`.news .qline[data-id="${id}"] .qt`).textContent({timeout: 1000}).then(t => t.replace(/\u00a0/g, ' '), () => '');
  for (const [id, who] of [['memory', 'Mnemosyne'], ['chiron', 'Chiron'], ['mentor', 'Mentor']])
    check(new RegExp(`^${who} did not answer\\. Last said at \\d{1,2}:\\d\\d [AP]M: All fine here$`).test(await news(id)), `${who} keeps its line, marked: "${await news(id)}"`);
  check(await news('mail') === '', 'a section that refuses has nothing to say, and is not called silent');
  check(await heading(p) === '1 thing needs you · 3 parts did not answer', `the heading counts them, but not Mentor, who never needs him ("${await heading(p)}")`);
  check(await line(p).isHidden(), 'the server itself answers, so no line about it');
  await p.locator('#tabs [data-more]').click();
  check(/did not answer/.test(await p.locator('#moreList [data-id=memory]').textContent()), 'More says it too'); await p.keyboard.press('Escape');
  check(await noOverflow(p), 'parts: no sideways scrolling at 390 px'); await shot(p, 'silence-parts-390');
  await p.route('**/api/throne/status', r => json(r, {line: 'Nothing waits', needs: false}));
  await p.evaluate(() => refresh()); await p.waitForTimeout(800);
  check(await heading(p) === '2 parts did not answer' && await p.locator('.needs.calm').count() === 0, `never "Nothing needs you" while a part is silent ("${await heading(p)}")`);
  check(p.errors.length === 0, 'parts: no page errors ' + p.errors.join(' | '));
  await p.close();
}

// a server that takes every request and answers none, right after a press: the press waits, the news still gets old
async function hangs(b, at, press, still) {
  const p = await page(b), name = `hanging ${at || 'today'}`; await p.goto(BASE + at); await p.waitForTimeout(2500);
  await p.evaluate(() => refresh()); await p.waitForTimeout(500);
  const out = []; await p.route(API, r => { out.push(r); }); const t0 = Date.now(); await press(p);
  check(await still(p), `${name}: the press waits for its answer`);
  check(await seen(p, '#silence', 35000 - (Date.now() - t0)), `${name}: the line is there within 35 s, while the press still waits (${Math.round((Date.now() - t0) / 1000)} s)`);
  await p.waitForFunction(() => !live.ok, null, {timeout: Math.max(1, 35000 - (Date.now() - t0))}).catch(() => {});
  check(SILENT.test(await line(p).textContent()), `${name}: and says that the server does not answer`);
  check(await still(p), `${name}: the pressed button is the same one, not drawn again`);
  check(p.errors.length === 0, `${name}: no page errors ${p.errors.join(' | ')}`);
  await Promise.all(out.map(r => r.abort().catch(() => {})));   // a request still held when its page closes goes on to the server, and the press would run a task there
  await p.close();
}
const hold = async p => { const k = p.locator('#modePill button[data-mode-to]').first(); await k.evaluate(e => { window.pressed = e; }); await k.focus(); await p.keyboard.down('Enter'); await p.waitForTimeout(3300); await p.keyboard.up('Enter'); };
const held = p => p.evaluate(() => window.pressed.isConnected && window.pressed.getAttribute('aria-busy') === 'true');
const run1 = async p => { const k = p.locator('.card[data-canrun=true]:not([data-state=running]) button[data-act=bolt]').first(); await k.evaluate(e => { window.pressed = e; }); await k.click(); await p.waitForTimeout(1500); };
const struck = p => p.evaluate(() => window.pressed.isConnected && busy);

// one request that is slow, the next one fine: nobody is told of an outage
async function slowOne(b) {
  const p = await page(b); await p.goto(BASE); await p.waitForTimeout(1500); await p.evaluate(() => refresh()); await lines(p);
  let first = true, asked = 0; await p.route('**/api/state', r => { asked++; if (first) { first = false; return; } return r.continue(); });
  for (let i = 0; i < 40 && first; i++) await p.waitForTimeout(500);
  await p.waitForTimeout(11000);
  check(asked > 1 && !(await linesSaid(p)).length && await p.evaluate(() => live.ok), `one slow request (of ${asked}) is not an outage: ${JSON.stringify(await linesSaid(p))}`);
  await p.close();
}

// a page nobody sees asks nothing; seen again it asks at once
async function hidden(b) {
  const p = await page(b); await p.goto(BASE); await p.waitForTimeout(3000);
  let asked = 0; p.on('request', r => { if (API.test(r.url())) asked++; });
  await hide(p, true); await p.waitForTimeout(33000);
  check(asked === 0, `hidden for two rounds: nothing asked (${asked})`);
  await lines(p); await hide(p, false); await p.waitForTimeout(2500);
  check(asked > 0 && !(await linesSaid(p)).length, `seen again: it asks at once, and a quick answer says nothing: ${JSON.stringify(await linesSaid(p))}`);
  await p.close();
}
// seen again after a while: what shows is old until the answer comes, and only two misses are an outage
const away = async (b, on) => { const p = await page(b, 390, 844); await on?.(p); await p.goto(BASE); await p.waitForTimeout(1500); await p.evaluate(() => refresh()); await p.waitForTimeout(1500);
  await hide(p, true); await p.waitForTimeout(21000); await lines(p); return p; };
async function backHanging(b) {
  const p = await away(b); await p.route(API, hang); await hide(p, false); await p.waitForTimeout(2500);
  check(ASKING.test(await line(p).textContent()) && await line(p).isVisible(), `back, and no answer comes: what shows is old within 2.5 s ("${await line(p).textContent()}")`);
  check(/^\d+ things? needed you at \d{1,2}:\d\d [AP]M$/.test(await heading(p)), `and the heading speaks of then ("${await heading(p)}")`);
  check(await p.evaluate(() => live.ok) && await p.locator('#modePill button[data-mode-to]').first().getAttribute('aria-disabled') === null, 'the buttons stay on: nobody knows yet that the server is silent');
  await p.waitForFunction(() => !live.ok, null, {timeout: 20000}).catch(() => {});
  check(SILENT.test(await line(p).textContent()), `after two misses it says that the server does not answer ("${await line(p).textContent()}")`);
  await p.close();
}
async function backLostOne(b) {
  const p = await away(b); let n = 0; await p.route('**/api/state', r => n++ ? r.continue() : r.abort()); await hide(p, false); await p.waitForTimeout(4000);
  check(n > 1 && await line(p).isHidden() && !(await linesSaid(p)).some(t => /does not answer/.test(t)), `back, and one request is lost: no outage, and the next one a second later (${JSON.stringify(await linesSaid(p))})`);
  await p.close();
}
async function backPart(b) {
  const p = await away(b, calm); check(await heading(p) === 'Nothing needs you', 'calm before');
  await p.route('**/api/throne/status', hang); await hide(p, false); await p.waitForTimeout(2800);
  const zeus = (await p.locator('.news .qline[data-id=throne] .qt').textContent()).replace(/\u00a0/g, ' ');
  check(await heading(p) === 'Asking every section…', `back, and one section does not answer: not "Nothing needs you" ("${await heading(p)}")`);
  check(/^Last said at \d{1,2}:\d\d [AP]M: All fine here$/.test(zeus), `and its line says from when it is ("${zeus}")`);
  check(await line(p).isHidden(), 'the server itself answers, so no line about it');
  await p.waitForTimeout(11500);
  check(await heading(p) === '1 part did not answer', `then it did not answer ("${await heading(p)}")`);
  await p.close();
}
run(async b => {
  await Promise.all([silent(b, '', 1440, 900), silent(b, 'argus', 390, 844), errors(b), parts(b), hidden(b)]);
  await Promise.all([hangs(b, '', hold, held), hangs(b, 'argus', run1, struck), slowOne(b), backHanging(b), backLostOne(b), backPart(b)]);
});
