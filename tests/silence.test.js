// Old news never looks new (4.79.0, docs/home.md "When the server does not answer"): two rounds without a good answer and one line
// says since when, the green marks go grey and a button that sends says why it does not; the next good answer clears it all. A
// section that breaks keeps its line, marked. A page nobody sees asks nothing, and asks at once when it is seen again.
const {BASE, check, page, noOverflow, shot, run} = require('./lib');
const API = /\/api\//, line = p => p.locator('#silence');
const heading = p => p.locator('#needs-h').textContent({timeout: 2000}).then(t => t.trim(), () => '');
const seen = async (p, sel, ms) => p.locator(sel).first().waitFor({timeout: ms}).then(() => true, () => false);
const json = (route, body) => route.fulfill({json: body});
// a page whose sections all have nothing to ask, so Today is calm
async function calm(p) {
  await p.route('**/api/state', async r => { const j = await (await r.fetch()).json(); Object.assign(j, {alerts: [], watch: [], jobs: j.jobs.filter(x => x.state !== 'failed')}); await json(r, j); });
  await p.route('**/api/*/status', r => json(r, {line: 'All fine here', needs: false}));
}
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
  check(/^The server has not answered since \d{1,2}:\d\d [AP]M\. What you see is from then\.$/.test(said), `${name}: it says since when: "${said}"`);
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
  check(posts.length === 0 && /^The server has not answered since .*, so nothing was sent\.$/.test(await p.locator('#toastText').textContent()) && await b1.evaluate(e => e === document.activeElement),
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

// a page nobody sees
async function hidden(b) {
  const p = await page(b); await p.goto(BASE); await p.waitForTimeout(3000);
  let asked = 0; p.on('request', r => { if (API.test(r.url())) asked++; });
  await hide(p, true); await p.waitForTimeout(33000);
  check(asked === 0, `hidden for two rounds: nothing asked (${asked})`);
  await p.route('**/api/state', r => r.abort()); await hide(p, false);
  check(await seen(p, '#silence', 2000), 'seen again and no answer: the old news is marked at the first miss');
  await p.unroute('**/api/state'); await hide(p, true); asked = 0; await hide(p, false); await p.waitForTimeout(1500);
  check(asked > 0 && await line(p).isHidden(), 'seen again: it asks at once');
  await p.close();
}
run(b => Promise.all([silent(b, '', 1440, 900), silent(b, 'argus', 390, 844), errors(b), parts(b), hidden(b)]));
