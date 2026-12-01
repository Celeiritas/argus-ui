// 4.70.0 Smoked Obsidian Glass: Lumina, the light behind the scene (web/js/scene.js drawLumina, docs/scene.md), and the
// LeafyHaptics bridge (web/js/core.js `haptic`). Lumina holds one still frame on calm pages and moves on the Olympus
// playground and while the weather moves; with reduced motion it is always still. The bridge calls window.LeafyHaptics
// when the LeafyLauncher app provides it, and breaks nothing when it is missing (every other test) or when it throws.
const {BASE, check, page, center, shot, run} = require('./lib');
run(async b => {
  const frame = p => p.evaluate(() => document.getElementById('lumina').toDataURL());
  const lit = p => p.evaluate(() => { const c = document.getElementById('lumina'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0; for (let i = 3; i < d.length; i += 4 * 97) if (d[i]) n++; return n; });
  const moving = async p => { const a = await frame(p); await p.waitForTimeout(700); return a !== await frame(p); };
  // how light Lumina's picture is on average (0-255 luma): its sky is the CSS sky, day or night
  const shade = p => p.evaluate(() => { const c = document.getElementById('lumina'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let s = 0, n = 0; for (let i = 0; i < d.length; i += 4 * 101) { s += .2126 * d[i] + .7152 * d[i + 1] + .0722 * d[i + 2]; n++; } return s / n; });
  // the contrast of the title and the line under it against Lumina's own pixels right behind their words (WCAG 2 formula);
  // the brightest 5 % of those pixels are left out, so a dust mote drifting past does not decide it
  const behind = p => p.evaluate(() => {
    const c = document.getElementById('lumina'), k = c.width / innerWidth, g = c.getContext('2d');
    const lin = v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4, lum = a => .2126 * lin(a[0]) + .7152 * lin(a[1]) + .0722 * lin(a[2]);
    return ['.title h1', '.title .sub'].map(s => {
      const e = document.querySelector(s), r = document.createRange(); r.selectNodeContents(e); const bx = r.getBoundingClientRect();
      if (!bx.width || !bx.height) return {s, ratio: 0, why: 'no words to measure'};
      const d = g.getImageData(Math.floor(bx.left * k), Math.floor(bx.top * k), Math.ceil(bx.width * k), Math.ceil(bx.height * k)).data, ls = [];
      for (let i = 0; i < d.length; i += 4) ls.push(lum([d[i], d[i + 1], d[i + 2]]));
      ls.sort((x, y) => x - y); const bg = ls[Math.floor(ls.length * .95)], fg = lum(getComputedStyle(e).color.match(/[\d.]+/g).map(Number));
      return {s, ratio: +((Math.max(fg, bg) + .05) / (Math.min(fg, bg) + .05)).toFixed(2)};
    });
  });
  // the worst of three moments, since Olympus's light sways
  const words = async p => { let worst = null;
    for (let i = 0; i < 3; i++) { const r = await behind(p); worst = worst ? worst.map((x, j) => r[j].ratio < x.ratio ? r[j] : x) : r; await p.waitForTimeout(500); }
    return worst; };

  // ---- calm pages: one still frame (battery, e-ink, a page that does not pull the eye)
  const p = await page(b);
  // the land under the light: ground, trees, the mountain's foot and the temple on its summit
  const land = p => p.evaluate(() => { const o = s => getComputedStyle(document.querySelector('#scene ' + s));
    return {ground: +o('.ground').opacity, trees: +o('.trees').opacity, mount: +o('.olympus').opacity, foot: o('.olympus').bottom, temple: o('.temple').display, glow: o('.templeglow').display}; });
  let nightShade = 0;
  for (const [where, name] of [['home', 'Home'], ['argus', 'Watch'], ['mentor', 'Learn']]) {
    await p.goto(BASE + where + '?sky=clear&night=1'); await p.waitForTimeout(1200);
    check(await lit(p) > 0, `${name}: Lumina has drawn its light`);
    check(!await moving(p), `${name} on a clear night: Lumina holds one still frame`);
    if (where === 'home') { nightShade = await shade(p); await shot(p, 'lumina-home-clear-night'); }
    const l = await land(p);
    check(l.temple === 'none' && l.glow === 'none' && l.mount > 0 && l.mount < 1, `${name}: the mountain is dimmed and its temple is not shown off Olympus ` + JSON.stringify(l));
    if (where === 'argus') check(l.ground > 0 && l.ground < 1 && l.trees > 0 && l.trees < 1 && l.foot !== '0px', `Watch keeps the land, dimmed: ground and trees shown, the mountain standing on the ground ` + JSON.stringify(l));
    else check(l.ground === 0 && l.trees === 0 && l.foot === '0px', `${name}: a bare horizon, ground and trees hidden and the mountain at the bottom ` + JSON.stringify(l));
  }
  await p.goto(BASE + 'home?sky=cloudy&night=0'); await p.waitForTimeout(1200);
  check(!await moving(p), 'Home on a cloudy day: still too (nothing falls)');
  await p.goto(BASE + 'home?sky=clear&night=0'); await p.waitForTimeout(1200);
  const homeDay = await shade(p);

  // ---- weather that moves, and the playground: Lumina moves with them
  await p.goto(BASE + 'home?sky=rain'); await p.waitForTimeout(1200);
  check(await moving(p), 'Home in the rain: Lumina moves with the rain');
  await p.goto(BASE + 'olympus?sky=clear&night=0'); await p.waitForTimeout(1200);
  check(await moving(p), 'Olympus on a clear day: Lumina moves (the playground)');
  const ol = await land(p);
  check(ol.temple !== 'none' && ol.glow !== 'none' && ol.ground === 1 && ol.mount === 1, 'Olympus: the whole land and the temple on the summit ' + JSON.stringify(ol));
  const dayShade = await shade(p);
  check(dayShade > nightShade + 20, `a clear day is clearly lighter than a clear night (Lumina's average ${Math.round(dayShade)} against ${Math.round(nightShade)})`);
  // Olympus's clear day is brighter than the calm pages' (4.70.0 review), and its words on the open sky still pass 4.5:1
  check(dayShade > homeDay + 15, `Olympus on a clear day is lighter than Home's clear day (Lumina's average ${Math.round(dayShade)} against ${Math.round(homeDay)})`);
  const ow = await words(p);
  check(ow.every(x => x.ratio >= 4.5), 'Olympus on a clear day: the title and the line under it are at least 4.5:1 against the light behind them ' + JSON.stringify(ow));
  const dh = await p.locator('#dockHelp').evaluate(e => getComputedStyle(e).backgroundColor);
  check((a => a.length === 4 && a[3] >= .85 && a[0] < 40 && a[1] < 40 && a[2] < 50)(dh.match(/[\d.]+/g).map(Number)), 'the dock hint sits on dark glass, like the pills above it ' + dh);
  await shot(p, 'lumina-olympus-clear-day');
  check(p.errors.length === 0, 'no page errors ' + p.errors.join(' | '));
  const op = await page(b, 375, 812); await op.goto(BASE + 'olympus?sky=clear&night=0'); await op.waitForTimeout(1200);
  const opw = await words(op);
  check(opw.every(x => x.ratio >= 4.5), 'phone 375, Olympus on a clear day: the title and the line under it are at least 4.5:1 ' + JSON.stringify(opw));
  await shot(op, 'lumina-olympus-clear-day-phone');
  check(op.errors.length === 0, 'no page errors on the phone ' + op.errors.join(' | '));

  // ---- reduced motion: always one still frame
  const q = await page(b); await q.emulateMedia({reducedMotion: 'reduce'});
  await q.goto(BASE + 'olympus?sky=rain'); await q.waitForTimeout(1200);
  check(await lit(q) > 0 && !await moving(q), 'reduced motion: even on Olympus in the rain, Lumina is one still frame');
  check(q.errors.length === 0, 'no page errors ' + q.errors.join(' | '));

  // ---- the LeafyHaptics bridge, with a stand-in for the launcher's window.LeafyHaptics
  const h = await page(b);
  await h.addInitScript(() => {
    window.felt = []; window.prog = [];
    window.LeafyHaptics = Object.fromEntries(['tick', 'confirm', 'holdProgress', 'heavySnap', 'modeShift'].map(k => [k, v => { felt.push(k); if (k === 'holdProgress') prog.push(v); }]));
  });
  const take = () => h.evaluate(() => ({f: felt.splice(0), pr: prog.splice(0)}));
  await h.goto(BASE + 'argus'); await h.waitForTimeout(800);
  await h.locator('#tabs .tab').first().dispatchEvent('pointerdown', {button: 0});
  check((await take()).f.join() === 'tick', 'pressing an agent tab: one light tick');
  await h.evaluate(() => document.querySelector('main').dispatchEvent(new PointerEvent('pointerdown', {bubbles: true})));
  check((await take()).f.length === 0, 'pressing the page itself: nothing');
  await h.evaluate(() => { haptic.shift(); haptic.snap(); });
  check((await take()).f.join() === 'modeShift,heavySnap', 'haptic.shift() and haptic.snap() reach modeShift and heavySnap');

  await h.goto(BASE + 'demo-server'); const btn = h.locator('#demo-hold'); await btn.waitFor();
  const [x, y] = await center(btn);
  await h.mouse.move(x, y); await h.mouse.down(); await h.waitForTimeout(800); await h.mouse.up(); await h.waitForTimeout(300);
  let r = await take();
  check(r.f[0] === 'tick' && r.f.at(-1) === 'tick' && !r.f.includes('heavySnap') && !r.f.includes('confirm'),
    `let go early: a tick to start, a tick to say nothing was sent, no snap (${r.f.join(' ')})`);
  await h.mouse.down(); await h.waitForTimeout(3300); await h.mouse.up();
  await h.locator('#demo-held', {hasText: 'held echo 1'}).waitFor({timeout: 3000});
  r = await take();
  const rising = r.pr.every((v, i) => v > 0 && v <= 1 && (!i || v > r.pr[i - 1]));
  check(r.f[0] === 'tick' && r.pr.length >= 10 && rising, `held to the end: the hold builds in rising steps (${r.pr.map(v => v.toFixed(2)).join(' ')})`);
  check(r.f.filter(k => k === 'heavySnap').length === 1 && r.f.filter(k => k === 'confirm').length === 1 && r.f.indexOf('heavySnap') < r.f.indexOf('confirm'),
    `then one heavy snap, then one confirm when it was sent (${r.f.filter(k => k !== 'holdProgress').join(' ')})`);
  check(h.errors.length === 0, 'no page errors ' + h.errors.join(' | '));

  // a launcher whose motor throws: the page goes on as if there were no bridge
  const t = await page(b);
  await t.addInitScript(() => { window.LeafyHaptics = new Proxy({}, {get: () => () => { throw new Error('motor busy'); }}); });
  await t.goto(BASE + 'demo-server'); const tb = t.locator('#demo-hold'); await tb.waitFor();
  await t.locator('#realms a.realm').first().dispatchEvent('pointerdown', {button: 0});
  const [tx, ty] = await center(tb); await t.mouse.move(tx, ty); await t.mouse.down(); await t.waitForTimeout(3300); await t.mouse.up();
  await t.locator('#demo-held', {hasText: 'held echo 1'}).waitFor({timeout: 3000});
  check(true, 'a bridge that throws: the hold still sends');
  check(t.errors.length === 0, 'and no page errors ' + t.errors.join(' | '));
});
