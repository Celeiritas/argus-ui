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

  // ---- calm pages: one still frame (battery, e-ink, a page that does not pull the eye)
  const p = await page(b);
  for (const [where, name] of [['home', 'Home'], ['argus', 'Watch'], ['mentor', 'Learn']]) {
    await p.goto(BASE + where + '?sky=clear&night=1'); await p.waitForTimeout(1200);
    check(await lit(p) > 0, `${name}: Lumina has drawn its light`);
    check(!await moving(p), `${name} on a clear night: Lumina holds one still frame`);
  }
  await shot(p, 'lumina-home-clear-night');
  await p.goto(BASE + 'home?sky=cloudy&night=0'); await p.waitForTimeout(1200);
  check(!await moving(p), 'Home on a cloudy day: still too (nothing falls)');

  // ---- weather that moves, and the playground: Lumina moves with them
  await p.goto(BASE + 'home?sky=rain'); await p.waitForTimeout(1200);
  check(await moving(p), 'Home in the rain: Lumina moves with the rain');
  await p.goto(BASE + 'olympus?sky=clear&night=0'); await p.waitForTimeout(1200);
  check(await moving(p), 'Olympus on a clear day: Lumina moves (the playground)');
  await shot(p, 'lumina-olympus-clear-day');
  check(p.errors.length === 0, 'no page errors ' + p.errors.join(' | '));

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
