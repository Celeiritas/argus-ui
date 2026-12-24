// The right page from the first moment (4.82.0, docs/home.md "The first moment"): the server writes who a section is into the
// page, so before any script runs the heading, the line under it, the medallion and the layout are the ones that stay. Nothing
// jumps when the scripts arrive (core.js comes late here, as on a slow link), and a press on the bar marks the place at once.
const {BASE, check, page, noOverflow, atRest, run} = require('./lib');
const PLACES = {'': 'LeafyGrove', argus: 'Argus', hermes: 'Argus', mentor: 'Mentor', throne: 'Zeus', memory: 'Mnemosyne', controllers: 'Daedalus', olympus: 'Olympus', phone: 'Phone alerts',
  mail: 'Mail', mealie: 'Mealie', 'mnemosyne-wall': "Mnemosyne's Library", 'demo-server': '', spartamelee: ''};     // '': whatever the test plugin calls itself
// what a reader sees at the top: the words and the medallion that show, and the layout they stand in
const top = p => p.evaluate(() => { const h = document.getElementById('hero'), seen = e => !!e.getClientRects().length;
  return {title: document.title, h1: document.querySelector('.title h1').textContent, line: document.getElementById('sub').textContent.replace(/updated .*/, ''),
    hero: seen(h) ? new URL(h.src).pathname : '', body: ['side', 'today', 'play'].filter(c => document.body.classList.contains(c)).join(' '), tools: seen(document.querySelector('.tools'))}; });

// every place at one size: before the scripts and after them, and how much moved in between
async function places(b, w, h, only = Object.keys(PLACES)) {
  for (const at of only) {
    const p = await page(b, w, h), name = `${at || 'today'} ${w}`; let go; const gate = new Promise(r => { go = r; });
    // how much moved in all, and because of what stands around the section's own part (#main fills as its answers come)
    await p.addInitScript(() => { window.moved = {all: 0, frame: 0}; new PerformanceObserver(l => l.getEntries().forEach(e => { if (e.hadRecentInput) return;
      moved.all += e.value; if (e.sources.some(s => s.node && !s.node.parentElement?.closest('#main'))) moved.frame += e.value; })).observe({type: 'layout-shift', buffered: true}); });
    await p.route('**/static/js/core.js*', async r => { await gate; await r.continue(); });
    await p.goto(BASE + at, {waitUntil: 'commit'}); await p.locator('#toastAct').waitFor({state: 'attached'});
    // what a reader sees first: the browser paints nothing before the styles are there, and on a slow link they come after the words
    await p.waitForFunction(() => performance.getEntriesByName('first-contentful-paint').length, null, {timeout: 15000, polling: 50}); await p.waitForTimeout(200);
    const first = await top(p); go(); await p.waitForFunction(() => document.querySelector('#main').childElementCount, null, {timeout: 15000}); await p.waitForTimeout(1200);
    const last = await top(p), moved = await p.evaluate(() => window.moved);
    // the heading is written by the server and the bar's word by the page, each by the same rule (word_of, wordOf)
    if (at) { const word = await p.evaluate(() => sections().find(e => e.on)?.word); check(word === last.h1, `${name}: the bar calls it what the heading does ("${word}", "${last.h1}")`); }
    if (!first.line.trim()) first.line = last.line;           // kept free for the page: Today greets by the reader's clock, Phone alerts names the device
    if (PLACES[at]) check(first.h1 === PLACES[at], `${name}: the page says ${PLACES[at]} before any script runs ("${first.h1}")`);
    check(JSON.stringify(first) === JSON.stringify(last), `${name}: and the top stays as it was when they have run ${JSON.stringify(first)}${JSON.stringify(first) === JSON.stringify(last) ? '' : ' -> ' + JSON.stringify(last)}`);
    check(moved.frame < .05 && (w !== 1440 || moved.all < .05), `${name}: nothing jumps (${moved.frame.toFixed(3)}, with the section's own part ${moved.all.toFixed(3)})`);
    check(p.errors.length === 0 && await noOverflow(p), `${name}: no page errors, no sideways scrolling ${p.errors.join(' | ')}`);
    await p.close();
  }
}

// a press on the bar while the next page is still on its way
async function press(b, w, h, bar) {
  const p = await page(b, w, h); await p.goto(BASE); await p.waitForTimeout(1500);
  const on = () => p.evaluate(bar => [...document.querySelectorAll(`${bar} .on`)].map(e => e.dataset.id).join(), bar);
  check(await on() === 'home', `${w}: on Today, Today is marked`);
  // the press, and then the way there is cut off: what shows is what a reader sees while the next page takes its time
  const go = (keys = {}) => p.evaluate(([bar, keys]) => { document.querySelector(`${bar} [data-id=mentor]`).dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, ...keys})); window.stop(); }, [bar, keys]);
  await go(); check(await on() === 'mentor', `${w}: pressed, Mentor is marked before its page is there (${await on()})`);
  await p.evaluate(() => { drawn.tabs = drawn.realms = null; drawNav(); });
  check(await on() === 'mentor', `${w}: and stays marked when the bar is drawn again (${await on()})`);
  if (bar === '#tabs') { await atRest(p, '#tabbar');
    check(await p.evaluate(() => { const c = s => { const r = document.querySelector(s).getBoundingClientRect(); return r.left + r.width / 2; }; return Math.abs(c('.tabmark') - c('#tabs [data-id=mentor]')); }) < 2, `${w}: the marker went with it`); }
  await p.locator(`${bar} [data-id=mentor]`).focus(); await p.waitForTimeout(5200); await p.evaluate(() => refresh()); await p.waitForTimeout(300);
  check(await on() === 'home', `${w}: its page did not come: Today is marked again, as a screen reader heard all along (${await on()})`);
  check(await p.evaluate(() => document.activeElement.dataset.id) === 'mentor', `${w}: and the keyboard is where it was`);
  await go(); check(await on() === 'mentor', `${w}: pressed again, Mentor is marked`);
  await p.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted: true})));
  check(await on() === 'home', `${w}: back on the page the browser kept, Today is marked again (${await on()})`);
  await go({ctrlKey: true}); check(await on() === 'home', `${w}: opened in a new tab, this page keeps its mark`);
  // a place that is on the strip only because you are on it: folded away when the strip was measured during the press, it comes back with its mark
  if (bar === '#realms') { await p.setViewportSize({width: 900, height: 900}); await p.goto(BASE + 'mail'); await p.waitForTimeout(1500);
    const there = () => p.locator('#realms [data-id=mail]').isVisible(), before = await there(); await go(); await p.evaluate(() => fitRealms()); const during = await there();
    await p.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted: true})));
    check(before && !during && await there() && await on() === 'mail', `${w}: the place you are on is in sight again (${before}, ${during}, ${await there()}, ${await on()})`); }
  if (bar === '#tabs') { await p.goto(BASE + 'mail'); await p.waitForTimeout(1500); await go(); const lit = await on(); await p.waitForTimeout(5200);
    check(lit === 'mentor' && await p.locator('#tabs .on').count() === 1 && await p.locator('#tabs .more.on').count() === 1, `${w}: on a place inside More, More is marked again`); }
  check(p.errors.length === 0, `${w}: no page errors ${p.errors.join(' | ')}`);
  await p.close();
}
run(async b => {
  await Promise.all([places(b, 1440, 900), places(b, 390, 844), places(b, 2560, 1080, ['', 'argus', 'mentor', 'throne', 'mail', 'olympus']), press(b, 1440, 900, '#realms'), press(b, 390, 844, '#tabs')]);
});
