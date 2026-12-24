// Old news never looks new (4.79.0, docs/home.md "When the server does not answer"): two misses in a row and one line says so,
// the green marks go grey and a button that sends says why it does not; the next good answer clears it all. One lost or slow
// request is not an outage. A section that breaks keeps its line, marked, and a slow one never hides what another just said. A
// page nobody sees asks for the state alone, once a minute, and Argus still chimes; seen again, it says at once that its news is old.
const {BASE, check, page, needRow, noOverflow, shot, run} = require('./lib');
const API = /\/api\//, line = p => p.locator('#silence');
const heading = p => p.locator('#needs-h').textContent({timeout: 2000}).then(t => t.trim(), () => '');
const seen = async (p, sel, ms) => p.locator(sel).first().waitFor({timeout: ms}).then(() => true, () => false);
const json = (route, body) => route.fulfill({json: body});
// a page whose sections all have nothing to ask, so Today is calm
async function calm(p) {
  await p.route('**/api/state', async r => { const j = await (await r.fetch()).json(); Object.assign(j, {alerts: [], watch: [], needs: [], unseen: [], jobs: j.jobs.filter(x => x.state !== 'failed')}); await json(r, j); });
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
  await p.evaluate(() => { live.since -= 864e5; return refresh(); });
  check(/^The server does not answer\. What you see is from \w{3}, \w{3} \d+, /.test(await line(p).textContent()), `${name}: the next day the line names the day ("${await line(p).textContent()}")`);
  if (!at) check(await p.evaluate(() => { drawn.modePill = ''; drawModes(); return $('#modePill button').getAttribute('aria-disabled'); }) === 'true', `${name}: the mode button drawn again is still off`);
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

// a check Argus has no answer about: he is a part too, and his line says which one
async function unseen(b) {
  const p = await page(b, 390, 844); await calm(p); let titles = ['Media player', 'Book server'], needs = [];
  await p.route('**/api/state', async r => { const j = await (await r.fetch()).json(); await json(r, {...j, alerts: [], watch: [], needs, unseen: titles}); });
  const now = async () => { await p.evaluate(() => refresh()); await p.waitForTimeout(800); return heading(p); };
  const news = () => p.locator('.news .qline[data-id=argus]').textContent({timeout: 1000}).then(t => t.replace(/\s+/g, ' '), () => '');
  await p.goto(BASE); await p.waitForTimeout(1500);
  check(await now() === '1 part did not answer' && await p.locator('.needs.calm').count() === 0, `never "Nothing needs you" while Argus could not look ("${await heading(p)}")`);
  check(/Argus has no answer about Media player, Book server\./.test(await news()), `his line says about what: "${await news()}"`);
  needs = [needRow('task-hermes-rename', 'Hermes rename failed')];
  check(await now() === '1 thing needs you · 1 part did not answer' && await news() !== '', `also beside a thing that is broken ("${await heading(p)}")`);
  check(await noOverflow(p), 'unseen: no sideways scrolling at 390 px'); await shot(p, 'silence-unseen-390');
  titles = []; needs = [];
  check(await now() === 'Nothing needs you' && await news() === '', `and nothing of it once he knows ("${await heading(p)}")`);
  check(p.errors.length === 0, 'unseen: no page errors ' + p.errors.join(' | ')); await p.close();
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
const hold = async p => { const k = p.locator('#modePill button[data-mode-to]').first(); await k.evaluate(e => { window.pressed = e; }); await k.focus(); await p.keyboard.down('Enter');
  await p.waitForFunction(() => window.pressed.getAttribute('aria-busy') === 'true', null, {timeout: 9000}).catch(() => {}); await p.keyboard.up('Enter'); };   // held until it is sent: 3 s of a slow page are longer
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

// the page's clock runs on, its 15 s timers with it
const later = async (p, mins) => { const now = () => p.evaluate(() => Date.now()), end = await now() + mins * 60000; while (await now() < end) { await p.clock.fastForward(15000); await p.waitForTimeout(100); } };
// a page nobody sees asks for the state alone, once a minute; what fails meanwhile sounds the chime, and is drawn when it is seen again
async function hidden(b) {
  const p = await page(b); await p.clock.install(); await calm(p); await p.goto(BASE); await p.waitForTimeout(1500); await p.evaluate(() => refresh()); await p.waitForTimeout(1500);
  await p.evaluate(() => { window.chimes = 0; alarmChime = () => { window.chimes++; }; });
  const asked = []; p.on('request', r => { if (API.test(r.url())) asked.push(new URL(r.url()).pathname.replace(/^.*\/api\//, '')); });
  await p.unroute('**/api/state'); await p.route('**/api/state', async r => { const j = await (await r.fetch()).json(); await json(r, {...j, watch: [], jobs: [], needs: [needRow('alert-x', 'A disk is gone')], alerts: [{file: 'x', job: 'argus-x', level: 'alert', message: 'A disk is gone', since: '', link: ''}]}); });
  const main = await p.locator('#main').innerHTML(); await hide(p, true); await later(p, 21);
  check(asked.length >= 15 && asked.length <= 22 && asked.every(a => a === 'state'), `hidden for 21 minutes: the state alone, about once a minute (${asked.length}: ${[...new Set(asked)]})`);
  check(await p.evaluate(() => window.chimes) === 1, `what failed meanwhile chimed once (${await p.evaluate(() => window.chimes)})`);
  check(await p.locator('#main').innerHTML() === main, 'and nothing was drawn');
  asked.length = 0; await p.route(API, hang); await hide(p, false); await p.waitForTimeout(300);
  check(/A disk is gone/.test(await p.locator('#main').textContent()), 'seen again: what it heard meanwhile is there before any new answer');
  check(asked.includes('state') && asked.includes('sky'), `and it asks at once, for the weather too (${asked})`);
  await p.close();
}
// seen again after three hours in which nothing was heard (a locked phone runs no page): what shows is old, said at once, and
// only two misses are an outage
const away = async (b, on) => { const p = await page(b, 390, 844); await on?.(p); await p.goto(BASE); await p.waitForTimeout(1500); await p.evaluate(() => refresh()); await p.waitForTimeout(1500);
  await hide(p, true); await p.evaluate(() => { const now = Date.now; Date.now = () => now() + 3 * 3600000; }); await lines(p); return p; };
async function backQuick(b) {
  const p = await away(b); await hide(p, false); await p.waitForTimeout(2500); const said = await linesSaid(p);
  check(said.length === 1 && ASKING.test(said[0]) && await line(p).isHidden() && /^\d+ things? needs? you$/.test(await heading(p)), `back, and an answer comes: old for that moment, then the news of now (${JSON.stringify(said)}, "${await heading(p)}")`);
  await p.close();
}
async function backHanging(b) {
  const p = await away(b); await p.route(API, hang); await hide(p, false); await p.waitForTimeout(100);
  check(ASKING.test(await line(p).textContent()) && await line(p).isVisible(), `back, and no answer comes: what shows is old, at once ("${await line(p).textContent()}")`);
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
// a question asked before the sleep is answered after it, and the one asked at once does not come: that answer is as old as its question
const answered = p => p.waitForFunction(() => !live.old, null, {timeout: 12000}).catch(() => {});   // the server's answer is in: on GitHub it can take seconds with ten pages open
async function backLate(b) {
  const p = await page(b, 390, 844); await p.goto(BASE); await p.waitForTimeout(1500); await p.evaluate(() => refresh()); await p.waitForTimeout(1500);
  const out = []; await p.route('**/api/state', r => { out.push(r); }); await p.evaluate(() => { refresh(); }); await p.waitForTimeout(300);
  await p.evaluate(() => { const now = Date.now; Date.now = () => now() + 3 * 3600000; }); await hide(p, false); await p.waitForTimeout(300);
  check(out.length === 2 && ASKING.test(await line(p).textContent()), `awake, and asked again (${out.length} on their way)`);
  await out[0].continue(); await p.waitForTimeout(1500);
  check(ASKING.test(await line(p).textContent()) && await line(p).isVisible() && await p.evaluate(() => live.old), `the answer from before the sleep is old news ("${await line(p).textContent()}")`);
  check(/^\d+ things? needed you at \d{1,2}:\d\d [AP]M/.test(await heading(p)), `and the heading speaks of then ("${await heading(p)}")`);
  await out[1].continue(); await answered(p);
  check(await line(p).isHidden() && /^\d+ things? needs? you/.test(await heading(p)), `the next answer is the news of now ("${await heading(p)}")`);
  await p.close();
}
// two questions on the way, the newer one answered first: the older answer (or its loss) says nothing any more
async function outOfOrder(b) {
  const p = await page(b); await calm(p); await p.goto(BASE); await p.waitForTimeout(1500); await p.evaluate(() => refresh()); await p.waitForTimeout(1000);
  const out = []; await p.unroute('**/api/state'); await p.route('**/api/state', r => { out.push(r); });
  await p.evaluate(() => { refresh(); refresh(); refresh(); }); await p.waitForTimeout(300);
  const say = async (r, needs) => { const j = await (await r.fetch()).json(); await json(r, {...j, alerts: [], watch: [], unseen: [], needs}); await p.waitForTimeout(500); };
  await say(out[2], []); check(await heading(p) === 'Nothing needs you', `the newest answer first ("${await heading(p)}")`);
  await say(out[0], [needRow('task-hermes-rename', 'Hermes rename failed')]); check(await heading(p) === 'Nothing needs you', `an older answer never replaces it ("${await heading(p)}")`);
  await out[1].abort(); await p.waitForTimeout(1500); check(out.length === 3 && await p.evaluate(() => live.ok && !missed), `nor is an older question that was lost a miss (${out.length} asked)`);
  await p.unrouteAll({behavior: 'ignoreErrors'}); await p.close();
}
// the device's clock is put back two hours: what shows is from a time that has not come yet, so nobody can say how old it is
async function clockBack(b) {
  const p = await page(b); await calm(p); await p.goto(BASE); await p.waitForTimeout(1500); await p.evaluate(() => refresh()); await p.waitForTimeout(1000);
  await p.evaluate(() => { const now = Date.now; Date.now = () => now() - 2 * 3600000; }); await p.route(API, r => r.abort()); await p.evaluate(() => refresh()); await p.waitForTimeout(300);
  check(await line(p).isVisible(), `clock put back: old at once ("${await line(p).textContent()}")`);
  await p.waitForFunction(() => !live.ok, null, {timeout: 6000}).catch(() => {}); check(SILENT.test(await line(p).textContent()), `and two misses are an outage ("${await line(p).textContent()}")`);
  await p.unroute(API); await p.evaluate(() => refresh()); await p.waitForTimeout(1500);
  check(await line(p).isHidden() && await p.evaluate(() => live.ok && Math.abs(Date.now() - live.since) < 10000), 'the next answer counts from the new time');
  await p.evaluate(() => { const now = Date.now; Date.now = () => now() - 2 * 3600000; window.told = 0; const f = window.fetch; window.fetch = (...a) => { window.told++; return f(...a); }; }); await hide(p, true); await p.evaluate(() => refresh()); await p.waitForTimeout(300);
  check(await p.evaluate(() => window.told) > 0, 'and a page nobody sees goes on asking');
  await p.unrouteAll({behavior: 'ignoreErrors'}); await p.close();   // its last question may still be on the way through calm()
}
async function backPart(b) {
  const p = await away(b, calm); check(await heading(p) === 'Nothing needs you', 'calm before');
  await p.route('**/api/throne/status', hang); await hide(p, false); await answered(p); await p.waitForTimeout(500);
  const zeus = (await p.locator('.news .qline[data-id=throne] .qt').textContent()).replace(/\u00a0/g, ' ');
  check(await heading(p) === 'Asking every section…', `back, and one section does not answer: not "Nothing needs you" ("${await heading(p)}")`);
  check(/^Last said at \d{1,2}:\d\d [AP]M: All fine here$/.test(zeus), `and its line says from when it is ("${zeus}")`);
  check(await line(p).isHidden(), 'the server itself answers, so no line about it');
  await p.waitForFunction(() => /did not answer/.test(document.getElementById('needs-h').textContent), null, {timeout: 20000}).catch(() => {});
  check(await heading(p) === '1 part did not answer', `then it did not answer ("${await heading(p)}")`);
  await p.close();
}
// one slow section never holds back what the others just said, and an answer that is no answer is silence, asked again next time
async function slowPart(b) {
  const p = await page(b); await calm(p); await p.goto(BASE); await p.waitForTimeout(1500); await p.evaluate(() => refresh()); await p.waitForTimeout(1000);
  const out = []; await p.route('**/api/mealie/status', r => { out.push(r); }); await p.route('**/api/throne/status', r => json(r, {line: '1 deploy waiting', needs: true}));
  await p.evaluate(() => refresh()); await p.waitForTimeout(1000);
  check(await heading(p) === '1 thing needs you', `Zeus answers while Mealie hangs: said at once ("${await heading(p)}")`);
  await p.waitForTimeout(12500); check(await heading(p) === '1 thing needs you · 1 part did not answer', `Mealie is given up after 12 s ("${await heading(p)}")`);
  await p.unroute('**/api/mealie/status'); await Promise.all(out.map(r => r.abort().catch(() => {}))); await p.waitForTimeout(300); await p.route('**/api/throne/status', r => json(r, null)); await p.evaluate(() => refresh()); await p.waitForTimeout(1000);
  check(await heading(p) === '1 thing needs you · 1 part did not answer' && /Zeus did not answer/.test(await p.locator('[data-key="needs-throne"]').textContent()), `an empty answer is no answer ("${await heading(p)}")`);
  await p.route('**/api/throne/status', r => json(r, {line: 'Nothing waits', needs: false})); await p.evaluate(() => refresh()); await p.waitForTimeout(1000);
  check(await heading(p) === 'Nothing needs you', `and the next one counts ("${await heading(p)}")`);
  for (const empty of [null, {}, {ok: true}]) {
    await p.route('**/api/state', r => json(r, empty)); await p.evaluate(() => refresh()); await p.waitForTimeout(2500);
    check(SILENT.test(await line(p).textContent()), `a state that is ${JSON.stringify(empty)} is no answer either ("${await line(p).textContent()}")`);
    await p.unroute('**/api/state'); await calm(p); await p.route('**/api/throne/status', r => json(r, {line: 'Nothing waits', needs: false})); await p.evaluate(() => refresh()); await p.waitForTimeout(1000);
    check(await line(p).isHidden(), 'and the next good one is');
  }
  check(p.errors.length === 0, 'slow part: no page errors ' + p.errors.join(' | '));
  await p.close();
}
// a section's own page while the server is silent: its script is left alone, and its buttons that send are off
async function onPlugin(b) {
  const p = await page(b), n = () => p.locator('.plugin-body').getAttribute('data-refreshes'); await p.goto(BASE + 'demo-server'); await p.waitForTimeout(1500);
  await p.evaluate(() => refresh()); const was = +await n(); check(was > 0, `a plugin hears every refresh (${was})`);
  await p.route(API, r => r.abort()); await p.evaluate(() => refresh()); await p.waitForTimeout(1500); check(await line(p).isVisible(), 'plugin: silent');
  const at = await n(); await p.evaluate(() => refresh()); check(await n() === at, 'a plugin hears none while the server is silent');
  await p.close();
}
const off = async (p, sel, name) => { const posts = [], on = r => { if (r.method() === 'POST') posts.push(r.url()); }, b1 = p.locator(sel).first(); p.on('request', on);
  const was = await b1.getAttribute('aria-disabled'); await b1.click({force: true}); await p.waitForTimeout(200); p.off('request', on);
  check(was === 'true' && !posts.length && /does not answer\. Nothing was sent\.$/.test(await p.locator('#toastText').textContent()), `${name}: off, and a press says why ("${await p.locator('#toastText').textContent()}", ${posts.length} sent)`); };
const goSilent = async p => { await p.route(API, r => r.abort()); await p.evaluate(() => refresh()); await p.waitForTimeout(1500); };
async function sends(b) {
  const p = await page(b); await p.goto(BASE + 'mentor'); await p.waitForTimeout(2000); await p.locator('#shelf summary').click();
  await goSilent(p); await off(p, '#mpanel [data-pin]', "Mentor's Pin"); await p.unroute(API);
  // nothing typed: a hint is offered first; the offer stays while the server is silent
  await p.evaluate(() => { localStorage.setItem('mentor-view', 'practice'); }); await p.reload(); await p.waitForTimeout(1500);
  await p.selectOption('#mdeck', 'psych-design'); await p.waitForTimeout(500); await p.locator('#checkBtn').click(); await p.locator('#offer').waitFor({timeout: 3000});
  await goSilent(p); await off(p, '#offerHint', "Mentor's Show a hint"); await off(p, '#offerAns', "Mentor's Show the answer");
  check(await p.locator('#offer').isVisible(), 'and the offer stays, for when the server is back'); await p.unroute(API);
  await p.goto(BASE + 'memory'); await p.waitForTimeout(2000); await p.locator('#lib-bin').click(); await p.waitForTimeout(500);
  await goSilent(p); await off(p, '#bin-upload', "the bin's Upload files"); await p.unroute(API);
  await p.goto(BASE); await p.waitForTimeout(1500); await p.evaluate(() => { window.undone = 0; toast('Marked.', {label: 'Undo', fn: () => { window.undone++; }}); });
  await goSilent(p); await off(p, '#toastAct', 'Undo');
  check(await p.locator('#toastAct').isVisible() && !await p.evaluate(() => window.undone), 'and Undo stays, for when the server is back');
  await p.unroute(API); await p.evaluate(() => refresh()); await p.locator('#toastAct').click({timeout: 2000}).catch(() => {}); check(await p.evaluate(() => window.undone) === 1, 'then it works');
  await p.close();
}
run(async b => {
  await Promise.all([silent(b, '', 1440, 900), silent(b, 'argus', 390, 844), errors(b), parts(b), unseen(b), hidden(b), sends(b)]);
  await Promise.all([hangs(b, '', hold, held), hangs(b, 'argus', run1, struck), slowOne(b), backQuick(b), backHanging(b), backLostOne(b), backLate(b), backPart(b), slowPart(b), onPlugin(b)]);
  await Promise.all([outOfOrder(b), clockBack(b)]);   // apart: more pages at once than this, and an answer takes longer than the checks wait
});
