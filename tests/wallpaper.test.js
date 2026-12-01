// 4.72.0 the owner's wallpaper (web/js/wallpaper.js; the presets' data in web/js/wallpapers.js). Dax: "the background is
// incredibly boring and slow. i want a way to toggle the wallpaper on my own". His Lumina Loop presets are drawn on #lumina
// at about 30 frames a second (each loops seamlessly), the weather look stays the default, Speed, Brightness and Amount tune
// either, a tuned preset can be kept as one of his own, and the choice is kept per device (localStorage, like Mute sounds).
// The light's measures (lit, stir, shade) are shared with lumina.test.js through lib.js.
const {BASE, check, page, shot, run, noOverflow, lit, stir, shade} = require('./lib');
run(async b => {
  const KEY = 'argus-wallpaper';
  const look = p => p.evaluate(() => ({id: document.documentElement.dataset.wallpaper, stars: getComputedStyle(document.getElementById('stars')).display}));
  // how far the picture moves in 1.5 s: the mean change of every sampled pixel's colour (0-255)
  const drift = p => p.evaluate(async () => {
    const c = document.getElementById('lumina'), g = c.getContext('2d'), snap = () => g.getImageData(0, 0, c.width, c.height).data;
    const a = snap(); await new Promise(r => setTimeout(r, 1500)); const z = snap();
    let s = 0, n = 0; for (let i = 0; i < a.length; i += 4 * 31) { s += Math.abs(a[i] - z[i]) + Math.abs(a[i + 1] - z[i + 1]) + Math.abs(a[i + 2] - z[i + 2]); n += 3; }
    return +(s / n).toFixed(2); });

  // ---- the default is today's weather look, as in 4.71.0, with its stars
  const p = await page(b);
  await p.goto(BASE + 'home?sky=clear&night=1'); await p.waitForTimeout(1000);
  const ids = await p.evaluate(() => wallpaper.list().map(x => x.id));
  check(ids.length === 10 && new Set(ids).size === 10, `ten presets, each its own id (${ids.join(' ')})`);
  const d0 = await look(p), pr0 = await p.evaluate(() => wallpaper.prefs());
  check(d0.id === 'weather' && d0.stars !== 'none' && pr0.speed === 1 && pr0.bright === 1 && pr0.amount === 1 && pr0.mine.length === 0,
    'nothing saved: the weather look at Speed, Brightness and Amount 100 %, its stars shown ' + JSON.stringify({d0, pr0}));
  check(p.errors.length === 0, 'no page errors ' + p.errors.join(' | '));

  // ---- every preset, on a desktop and a phone: drawn, moving, the weather's stars hidden behind it (the mountain stays)
  for (const [w, h] of [[1440, 900], [375, 812]]) {
    const q = await page(b, w, h);
    await q.goto(BASE + 'home?sky=clear&night=1'); await q.waitForTimeout(1000);
    for (const id of ids) {
      await q.evaluate(id => wallpaper.set({pick: id}), id); await q.waitForTimeout(300);
      const d = await look(q), l = await lit(q), s = await stir(q);
      check(d.id === id && d.stars === 'none' && l > 0 && s >= 5, `${w}: ${id} is drawn and moves (${s} % of its picture changes in 1.5 s), the stars hidden ` + JSON.stringify(d));
      await shot(q, `wallpaper-${id}-${w}`);
    }
    const mount = await q.evaluate(() => +getComputedStyle(document.querySelector('#scene .olympus')).opacity);
    check(mount > 0, `${w}: the mountain stays in front of a preset (opacity ${mount})`);
    check(q.errors.length === 0, `${w}: no page errors ` + q.errors.join(' | '));
    await q.close();
  }

  // ---- a broken or old saved choice falls back to the weather look instead of breaking the page
  for (const bad of ['x', '{"pick":"gone"}', '{"speed":99}', '{"pick":"mine:3","mine":[]}', '[]', '{"amount":"2"}', '{"mine":[{"base":"gone"}],"pick":"mine:0"}']) {
    const q = await page(b);
    await q.addInitScript(([k, v]) => { try { localStorage.setItem(k, v); } catch (e) {} }, [KEY, bad]);
    await q.goto(BASE + 'home?sky=clear'); await q.waitForTimeout(800);
    const pr = await q.evaluate(() => wallpaper.prefs()), d = await look(q);
    check(pr.pick === 'weather' && pr.speed === 1 && pr.amount === 1 && d.id === 'weather' && await lit(q) > 0 && q.errors.length === 0,
      `saved ${bad}: the weather look, drawn, no page errors ` + JSON.stringify(pr) + q.errors.join(' | '));
    await q.close();
  }

  // ---- kept per device: a choice survives a reload; a tuned preset kept as his own comes back with its values
  const k = await page(b);
  await k.goto(BASE + 'home?sky=clear'); await k.waitForTimeout(800);
  const saved = await k.evaluate(() => { wallpaper.set({pick: 'jade-mist-pools', speed: 2, bright: 1.2, amount: 1.5}); return wallpaper.save(); });
  await k.reload(); await k.waitForTimeout(800);
  const kp = await k.evaluate(() => wallpaper.prefs());
  check(saved === 0 && kp.pick === 'mine:0' && kp.speed === 2 && kp.bright === 1.2 && kp.amount === 1.5 && kp.mine.length === 1 && kp.mine[0].base === 'jade-mist-pools',
    'a tuned preset kept as his own is still picked, with its values, after a reload ' + JSON.stringify(kp));
  check((await look(k)).id === 'jade-mist-pools', 'and the page shows its preset');
  const mv = await k.evaluate(() => { wallpaper.set({amount: .5}); return wallpaper.prefs(); });
  check(mv.pick === 'jade-mist-pools' && mv.mine[0].amount === 1.5, 'moving a slider on a kept one tunes its preset; the kept one stays as it was ' + JSON.stringify(mv));
  const rm = await k.evaluate(() => { wallpaper.set({pick: 'mine:0'}); wallpaper.remove(0); return wallpaper.prefs(); });
  check(rm.pick === 'jade-mist-pools' && rm.mine.length === 0 && rm.speed === 2, 'removing the kept one being shown keeps its preset and values on screen ' + JSON.stringify(rm));
  const six = await k.evaluate(ids => { const out = [];
    for (let i = 0; i < 7; i++) { wallpaper.set({pick: ids[i]}); out.push(wallpaper.save()); }
    wallpaper.remove(5); wallpaper.set({pick: 'mine:0'}); out.push(wallpaper.save());   // room again, but showing a kept one: nothing new
    wallpaper.set({pick: 'weather'}); out.push(wallpaper.save());                         // nor is the weather look
    return out; }, ids);
  check(six.join() === '0,1,2,3,4,5,-1,-1,-1', 'at most six kept; a kept one or the weather look is not kept again ' + six.join());
  check(k.errors.length === 0, 'no page errors ' + k.errors.join(' | '));
  await k.close();

  // ---- the sliders: Amount doubles the pieces, Brightness lightens, Speed moves the picture faster
  const s = await page(b);
  await s.goto(BASE + 'home?sky=clear&night=1'); await s.waitForTimeout(800);
  const n1 = await s.evaluate(() => { wallpaper.set({pick: 'deep-moss-fern', amount: 1}); return wallpaper.stats().pieces; });
  const n2 = await s.evaluate(() => { wallpaper.set({amount: 2}); return wallpaper.stats().pieces; });
  check(n1 > 0 && n2 >= n1 * 1.9, `Amount 200 % draws about twice the pieces of 100 % (deep-moss-fern: ${n2} against ${n1})`);
  const nMost = await s.evaluate(ids => Math.max(...ids.map(id => { wallpaper.set({pick: id, amount: 2}); return wallpaper.stats().pieces; })), ids);
  check(nMost <= 400, `no preset draws more than 400 pieces, even at Amount 200 % (most ${nMost})`);
  await s.evaluate(() => wallpaper.set({pick: 'open-canopy-shaft', amount: 1, bright: .5})); await s.waitForTimeout(400);
  const dim = await shade(s);
  await s.evaluate(() => wallpaper.set({bright: 1.5})); await s.waitForTimeout(400);
  const bright = await shade(s);
  check(bright > dim + 8, `Brightness 150 % is clearly lighter than 50 % (average ${Math.round(bright)} against ${Math.round(dim)})`);
  await s.evaluate(() => wallpaper.set({bright: 1, speed: .25})); await s.waitForTimeout(300);
  const slow = await drift(s);
  await s.evaluate(() => wallpaper.set({speed: 3})); await s.waitForTimeout(300);
  const fast = await drift(s);
  check(fast > slow * 1.5, `Speed 300 % moves the picture further in 1.5 s than 25 % (mean change ${fast} against ${slow})`);
  await shot(s, 'wallpaper-open-canopy-fast');
  check(s.errors.length === 0, 'no page errors ' + s.errors.join(' | '));
  await s.close();

  // ---- each preset loops seamlessly: just before its loop ends looks like just after it starts (drawn off-screen at
  // 320 by 180), while half a loop later is a different picture
  const z = await page(b);
  await z.goto(BASE + 'home?sky=clear'); await z.waitForTimeout(800);
  const seam = await z.evaluate(ids => ids.map(id => {
    wallpaper.set({pick: id, amount: 1, speed: 1, bright: 1});
    const T = wallpaper.preset().loop, c = document.createElement('canvas'); c.width = 320; c.height = 180; const g = c.getContext('2d');
    const at = t => { wallpaper.draw(g, 320, 180, t); return g.getImageData(0, 0, 320, 180).data; };
    const diff = (a, z) => { let s = 0; for (let i = 0; i < a.length; i += 4) s += Math.abs(a[i] - z[i]) + Math.abs(a[i + 1] - z[i + 1]) + Math.abs(a[i + 2] - z[i + 2]); return s / (a.length / 4 * 3); };
    const a = at(T - .001), z0 = at(.001), half = at(T / 2);
    return {id, seam: +diff(a, z0).toFixed(2), half: +diff(z0, half).toFixed(2)};
  }), ids);
  check(seam.every(x => x.seam < 1 && x.half > Math.max(1, x.seam * 5)), 'every preset meets itself at the end of its loop (mean change across the seam under 1, half a loop on far more) ' + JSON.stringify(seam));
  check(z.errors.length === 0, 'no page errors ' + z.errors.join(' | '));
  await z.close();

  // ---- reduced motion: a preset is one still frame too
  const r = await page(b); await r.emulateMedia({reducedMotion: 'reduce'});
  await r.addInitScript(([k, v]) => { try { localStorage.setItem(k, v); } catch (e) {} }, [KEY, '{"pick":"sakura-moonlight-breeze"}']);
  await r.goto(BASE + 'home?sky=clear'); await r.waitForTimeout(1000);
  check((await look(r)).id === 'sakura-moonlight-breeze' && await lit(r) > 0 && await stir(r) === 0, 'reduced motion: a preset is one still frame');
  await r.evaluate(() => wallpaper.set({pick: 'ginkgo-sunlit-sanctuary'})); await r.waitForTimeout(300);
  check((await look(r)).id === 'ginkgo-sunlit-sanctuary' && await lit(r) > 0 && await stir(r) === 0, 'reduced motion: picking another preset draws its still frame, and it stays still');
  check(r.errors.length === 0, 'no page errors ' + r.errors.join(' | '));
  await r.close();

  // ---- a phone turned or a window narrowed: the preset fills the new size, no sideways scroll
  const v = await page(b);
  await v.addInitScript(([k, v]) => { try { localStorage.setItem(k, v); } catch (e) {} }, [KEY, '{"pick":"nordic-willow-aurora"}']);
  await v.goto(BASE + 'home?sky=clear'); await v.waitForTimeout(800);
  await v.setViewportSize({width: 375, height: 812}); await v.waitForTimeout(600);
  const vs = await stir(v), size = await v.evaluate(() => { const c = document.getElementById('lumina'); return [c.width, c.height]; });
  check(await lit(v) > 0 && vs >= 5 && size[0] <= 375 && await noOverflow(v), `1440 to 375: the preset is redrawn at the new size (${size.join('×')}), moving (${vs} %), no sideways scroll`);
  check(v.errors.length === 0, 'no page errors ' + v.errors.join(' | '));
  await v.close();

  // ---- battery: a preset draws about 30 times a second too (its one gradient buffer, 240 px wide, onto #lumina), and
  // nothing while the tab is hidden
  const f = await page(b);
  await f.addInitScript(([k, v]) => {
    try { localStorage.setItem(k, v); } catch (e) {}
    window.lumDraws = 0; window.__hide = false;
    const di = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (img, ...r) { if (this.canvas.id === 'lumina' && img.width === 240) lumDraws++; return di.call(this, img, ...r); };
    Object.defineProperty(Document.prototype, 'hidden', {get: () => !!window.__hide, configurable: true});
  }, [KEY, '{"pick":"autumn-kyoto-twilight"}']);
  const draws = async (ms, hide = false) => { await f.evaluate(h => { window.__hide = h; window.lumDraws = 0; }, hide); await f.waitForTimeout(ms); return f.evaluate(() => window.lumDraws); };
  await f.goto(BASE + 'home?sky=clear'); await f.waitForTimeout(1000);
  const calm = await draws(2000), hid = await draws(1000, true), back = await draws(1000);
  check(calm >= 10 && calm <= 72, `a preset draws about 30 times a second (${calm} in 2 s; every frame would be 120)`);
  check(hid === 0 && back >= 5, `a hidden tab draws no wallpaper, and it comes back when shown (${hid} while hidden, ${back} in the next second)`);
  check(f.errors.length === 0, 'no page errors ' + f.errors.join(' | '));
});
