// E-ink mode on every page (docs/eink.md, web/js/eink.js, web/css/eink.css): a Boox gets it by itself and before anything is painted,
// a phone never does, the choice under More > Settings is kept for every page, and each section here is still, black on white and
// large enough to read. Sections of other repositories are not in this package: look at those after an install.
const {BASE, check, noOverflow, atRest, shot, units, run} = require('./lib');
const PLACES = ['', 'argus', 'hermes', 'mentor', 'memory', 'controllers', 'olympus', 'phone', 'mail', 'mealie', 'mnemosyne-wall', 'demo-server'];
const ua = (device, chrome = 120) => `Mozilla/5.0 (Linux; Android 13; ${device}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chrome}.0 Mobile Safari/537.36`;
const BOOX = ua('NoteAir3C Build/2023');
const isOn = p => p.evaluate(() => document.documentElement.classList.contains('eink'));
async function open(b, at, {userAgent = BOOX, w = 1072, h = 1448, before} = {}) {
  const ctx = await b.newContext({viewport: {width: w, height: h}, userAgent}), p = await ctx.newPage();
  p.errors = []; p.on('pageerror', e => p.errors.push(String(e))); if (before) await before(p);
  await p.goto(BASE + at); await p.waitForFunction(() => document.querySelector('#main').childElementCount, null, {timeout: 15000}); await p.waitForTimeout(1200);
  return p;
}
// every word that shows: its size, and its contrast against the nearest solid colour behind it, at the strength it is drawn with
const unreadable = p => p.evaluate(() => {
  const rgba = s => { const [r, g, b, a = 1] = s.match(/[\d.]+/g).map(Number); return [r, g, b, a]; };
  const lin = v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4, lum = c => .2126 * lin(c[0]) + .7152 * lin(c[1]) + .0722 * lin(c[2]);
  const over = (top, under, a) => top.slice(0, 3).map((v, i) => v * a + under[i] * (1 - a)), bad = new Set(), root = document.querySelector('dialog[open]') || document.body;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n; (n = walk.nextNode());) {
    const e = n.parentElement, words = n.textContent.trim(); if (!words || e.closest('script,style,option,svg')) continue;
    const r = document.createRange(); r.selectNodeContents(n); const box = r.getBoundingClientRect(), cs = getComputedStyle(e);
    if (box.width < 2 || box.height < 2 || !e.checkVisibility({opacityProperty: true, visibilityProperty: true}) || e.closest('.sr')) continue;
    let strength = 1, picture = ''; const under = [];
    for (let x = e; x; x = x.parentElement) { const s = getComputedStyle(x), c = rgba(s.backgroundColor); strength *= +s.opacity;
      if (!under.some(u => u[3] === 1)) { under.push(c); if (s.backgroundImage !== 'none') picture = ' on a picture'; } }
    // a number on a medallion: the picture is beside the words in the page, and under them on the screen
    for (const x of document.elementsFromPoint(Math.min(innerWidth - 1, box.left + box.width / 2), box.top + box.height / 2)) {
      if (x.matches('img,svg,svg *,canvas,video')) { picture = ' on a picture'; break; } if (rgba(getComputedStyle(x).backgroundColor)[3] === 1) break; }
    const bg = under.reverse().reduce((a, c) => over(c, a, c[3]), [255, 255, 255]), ink = rgba(cs.color), fg = over(ink, bg, ink[3] * strength), l = [lum(fg), lum(bg)];
    const ratio = (Math.max(...l) + .05) / (Math.min(...l) + .05), size = parseFloat(cs.fontSize);
    if (ratio < 4.5 || size < 16 || picture) bad.add(`"${words.slice(0, 24)}" ${size}px ${ratio.toFixed(1)}:1${picture} (${e.tagName.toLowerCase()}.${e.className})`);
  }
  return [...bad];
});
const moving = p => p.evaluate(() => document.getAnimations().filter(a => a.playState === 'running').map(a => `${a.animationName || a.transitionProperty || 'animate()'} on ${a.effect.target?.id || a.effect.target?.className || a.effect.target?.tagName}`));
// what a mark around or behind something says in numbers: its contrast against the white page
const onWhite = rgb => { const l = rgb.match(/[\d.]+/g).slice(0, 3).map(v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return 1.05 / (.2126 * l[0] + .7152 * l[1] + .0722 * l[2] + .05); };
const eyes = p => p.evaluate(() => [...document.querySelectorAll('#argus .iris')].map(e => e.getAttribute('transform')).join());

// ---- found by itself, before the first paint
async function found(b) {
  const early = {}, p = await open(b, '', {before: p => p.route('**/static/css/argus.css*', async r => { early.on = await p.waitForFunction(() => document.documentElement.classList.contains('eink'), null, {timeout: 5000, polling: 50}).then(() => true, () => false); await r.continue(); })});
  check(early.on === true, 'a Boox: the mode is on before the first style is there'); await p.context().close();
  for (const [name, device, want] of [['a phone', 'Pixel 8', false], ['a phone called nova 9', 'nova 9', false], ['a Boox Palma', 'Palma2 Build/1', true], ['an Onyx', 'ONYX Leaf3', true]]) {
    const q = await open(b, 'mail', {userAgent: ua(device), w: 412, h: 915}); check(await isOn(q) === want, `${name}: ${want ? 'e-ink' : 'the usual colours'}`); await q.context().close(); }
}

// ---- every section here
async function places(b, list) {
  for (const at of list) {
    const p = await open(b, at), name = at || 'today'; await atRest(p);
    check(await isOn(p), `${name}: e-ink mode is on`);
    const still = await moving(p); check(still.length === 0, `${name}: nothing moves ${still.slice(0, 4).join(' | ')}`);
    const bad = await unreadable(p); check(bad.length === 0, `${name}: every word is 16 px or more and 4.5:1 or more ${bad.slice(0, 8).join(' | ')}`);
    check(await p.evaluate(() => getComputedStyle(document.documentElement).backgroundColor === 'rgb(255, 255, 255)' && !document.querySelector('#scene').getClientRects().length), `${name}: white, with no scene behind it`);
    const here = await p.evaluate(() => { const e = document.querySelector('#realms .on, #realmMore.on'); if (!e) return null; const s = getComputedStyle(e); return [s.backgroundColor, getComputedStyle(e.querySelector('b') || e).color].join(); });
    check(here === 'rgb(0, 0, 0),rgb(255, 255, 255)', `${name}: its place on the bar is white on black (${here})`);
    check(p.errors.length === 0 && await noOverflow(p), `${name}: no page errors, no sideways scrolling ${p.errors.join(' | ')}`);
    await shot(p, `eink-${name}`); await p.context().close();
  }
}

// ---- what needs him, More, and his hand on the page
async function hands(b) {
  let was; units(u => { was = {...u['hermes-media']}; Object.assign(u['hermes-media'], {Result: 'exit-code', ActiveState: 'failed'}); });
  try {
    const p = await open(b, '');
    check(await p.locator('.need').count() > 0 && (await unreadable(p)).length === 0, `what needs him is as readable ${(await unreadable(p)).slice(0, 6).join(' | ')}`); await shot(p, 'eink-needs');
    const at0 = await eyes(p); await p.mouse.move(60, 1300); await p.waitForTimeout(400); await p.mouse.move(900, 200); await p.waitForTimeout(400);
    check(await eyes(p) === at0, "Argus's eyes do not follow a finger");
    // the green mode switch, held for a moment and let go: nothing is sent
    const held = p.locator('#modePill .hold'); await held.hover(); await p.mouse.down(); await p.waitForTimeout(500);
    check(/^Hold… 3$/.test(await held.innerText()) && !await held.locator('.hold-ring').isVisible(), `a button to hold counts in words, with no gap for the ring that is not drawn ("${await held.innerText()}")`); await p.mouse.up();
    await p.goto(BASE + 'argus'); await p.locator('.tblock').first().waitFor(); await atRest(p); await p.waitForTimeout(600);
    check((await unreadable(p)).length === 0 && (await moving(p)).length === 0, `and on Argus's page ${[...await unreadable(p), ...await moving(p)].slice(0, 6).join(' | ')}`); await shot(p, 'eink-trouble');
    // The compact overview can fit the entire list. Expand the tasks and use
    // a shorter window so the alarm actually leaves the screen.
    if (await p.locator('#tasksToggle').isVisible()) await p.locator('#tasksToggle').click();
    await p.setViewportSize({width:1072, height:720});
    await atRest(p);
    const back = p.locator('#satEdge'); let shows = false;
    for (let y = 300; y <= 1500 && !shows; y += 150) { await p.evaluate(y => scrollTo(0, y), y); await p.waitForTimeout(250); shows = await back.isVisible(); }
    check(shows && await back.evaluate(e => getComputedStyle(e).backgroundColor) === 'rgb(255, 255, 255)', `"See what needs a look" covers what it lies over (${shows ? await back.evaluate(e => getComputedStyle(e).backgroundColor) : 'it never showed'})`);
    await shot(p, 'eink-back'); await p.evaluate(() => scrollTo(0, 0));
    await p.setViewportSize({width:1072, height:1448});
    // a power in his hand: the next tap on a card uses it, so the page must say so for as long as it lasts
    await p.locator('#medusaHome').click(); const tool = p.locator('#medusaHome[aria-pressed=true]'); await tool.waitFor();
    const ring = await tool.evaluate(e => { const s = getComputedStyle(e), h = getComputedStyle(e.querySelector('.hint')); return {width: parseFloat(s.outlineWidth), colour: s.outlineColor, words: h.color, under: h.backgroundColor}; });
    check(ring.width >= 2 && onWhite(ring.colour) >= 3, `a power in hand has a ring he can see (${ring.width}px ${ring.colour}, ${onWhite(ring.colour).toFixed(1)}:1)`);
    check(ring.words === 'rgb(255, 255, 255)' && ring.under === 'rgb(0, 0, 0)', `and its name is white on black, like all that is chosen (${ring.words} on ${ring.under})`);
    check((await unreadable(p)).length === 0, `with every word readable ${(await unreadable(p)).slice(0, 6).join(' | ')}`); await shot(p, 'eink-armed'); await p.keyboard.press('Escape');
    await p.locator('#realmMore').click(); await p.locator('#moreSheet').waitFor(); await atRest(p);
    check((await unreadable(p)).length === 0, `More too ${(await unreadable(p)).slice(0, 6).join(' | ')}`); await shot(p, 'eink-more');
    check(p.errors.length === 0, `no page errors ${p.errors.join(' | ')}`); await p.context().close();
  } finally { units(u => { u['hermes-media'] = was; }); }
}

// ---- the one switch, More > Settings
async function choose(b, w, h) {
  const p = await open(b, '', {userAgent: ua('Pixel 8'), w, h}), more = () => p.locator(w < 600 ? '#tabbar [data-more]' : '#realmMore').click();
  const say = () => p.locator('#einkSay').textContent(), mode = p.getByLabel('E-ink mode');
  await more(); check(await mode.inputValue() === 'auto' && /not an e-ink screen/.test(await say()), `${w}: Automatic, and it says what it found (${await say()})`);
  check(await mode.evaluate(e => e.getBoundingClientRect().height) >= 44, `${w}: the switch is 44 px high`);
  await mode.selectOption('on'); check(await isOn(p), `${w}: On, at once`);
  for (const at of ['', 'mail', 'memory']) { await p.goto(BASE + at); check(await isOn(p), `${w}: and on ${at || 'today'} after loading it`); }
  await p.waitForTimeout(800); await p.getByText('Reading settings', {exact: true}).click(); await p.getByRole('button', {name: 'Change e-ink mode'}).click();
  check(await p.locator('#moreSheet').isVisible() && await mode.inputValue() === 'on', `${w}: the Library leads to the same switch`);
  await p.evaluate(() => { Storage.prototype.setItem = () => { throw new Error('denied'); }; });
  await mode.selectOption('off'); check(!await isOn(p) && /could not keep/.test(await say()), `${w}: a browser that keeps nothing says so (${await say()})`);
  check(p.errors.length === 0 && await noOverflow(p), `${w}: no page errors, no sideways scrolling ${p.errors.join(' | ')}`); await p.context().close();
  const old = await open(b, 'mail', {before: p => p.addInitScript(() => localStorage.setItem('mnemosyne-reading-settings-v1', '{"eink":"off","vibrate":true}'))});
  check(!await isOn(old), `${w}: a choice made in the Library before still counts, also on a Boox`);
  await old.evaluate(() => eink.save({eink: 'on'})); check(await old.evaluate(() => JSON.parse(localStorage.getItem('mnemosyne-reading-settings-v1')).vibrate) === true, `${w}: and the vibration beside it is kept`);
  await old.context().close();
  // a link with ?eink=1 holds for its page only, also when something else is kept there
  const link = await open(b, 'memory?eink=1', {userAgent: ua('Pixel 8'), w, h}); check(await isOn(link), `${w}: a link can ask for the mode`);
  await link.evaluate(() => eink.save({vibrate: true})); check(await isOn(link), `${w}: keeping the vibration there leaves the page as it is`);
  await link.goto(BASE + 'mail'); check(!await isOn(link) && await link.evaluate(() => eink.settings().vibrate), `${w}: the next page has the vibration and the usual colours`); await link.context().close();
}

run(async b => {
  await found(b); await Promise.all([places(b, PLACES.filter((_, i) => i % 2)), places(b, PLACES.filter((_, i) => !(i % 2)))]);
  await hands(b); await choose(b, 1440, 900); await choose(b, 390, 844);
});
