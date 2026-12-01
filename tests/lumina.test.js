// 4.70.0 Smoked Obsidian Glass: Lumina, the light behind the scene (web/js/scene.js drawLumina, docs/scene.md), and the
// LeafyHaptics bridge (web/js/core.js `haptic`). Since 4.71.0 Lumina moves on every page (Dax: livelier, battery-aware):
// about 20 frames a second, nothing while the tab is hidden or in e-ink mode, one still frame with reduced motion (also
// when it is switched on mid-visit), and the header's words
// stay readable over the moving light. The bridge calls window.LeafyHaptics when the LeafyLauncher app provides it, and
// breaks nothing when it is missing (every other test) or when it throws.
const {BASE, check, page, center, shot, run} = require('./lib');
run(async b => {
  const frame = p => p.evaluate(() => document.getElementById('lumina').toDataURL());
  const lit = p => p.evaluate(() => { const c = document.getElementById('lumina'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0; for (let i = 3; i < d.length; i += 4 * 97) if (d[i]) n++; return n; });
  const moving = async p => { const a = await frame(p); await p.waitForTimeout(700); return a !== await frame(p); };
  // how much of the picture moves: the share (%) of sampled pixels (every 53rd) whose colour changes by 3 or more in 1.5 s
  const stir = p => p.evaluate(async () => {
    const c = document.getElementById('lumina'), g = c.getContext('2d'), snap = () => g.getImageData(0, 0, c.width, c.height).data;
    const a = snap(); await new Promise(r => setTimeout(r, 1500)); const z = snap();
    let n = 0, m = 0; for (let i = 0; i < a.length; i += 4 * 53) { m++; if (Math.max(Math.abs(a[i] - z[i]), Math.abs(a[i + 1] - z[i + 1]), Math.abs(a[i + 2] - z[i + 2])) >= 3) n++; }
    return +(n / m * 100).toFixed(1); });
  // how light Lumina's picture is on average (0-255 luma): its sky is the CSS sky, day or night
  const shade = p => p.evaluate(() => { const c = document.getElementById('lumina'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let s = 0, n = 0; for (let i = 0; i < d.length; i += 4 * 101) { s += .2126 * d[i] + .7152 * d[i + 1] + .0722 * d[i + 2]; n++; } return s / n; });
  // the contrast of the title and the line under it against Lumina's own pixels right behind their words (WCAG 2 formula),
  // seen through the title's plate of glass where it has one (each pixel under the plate's colour at its alpha; the blur
  // only evens them out, so leaving it out is the stricter reading); the brightest 5 % are left out, so a leaf drifting past
  // does not decide it
  const behind = p => p.evaluate(() => {
    const c = document.getElementById('lumina'), k = c.width / innerWidth, g = c.getContext('2d');
    const lin = v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4, lum = a => .2126 * lin(a[0]) + .7152 * lin(a[1]) + .0722 * lin(a[2]);
    const [pr, pg, pb, pa = 1] = getComputedStyle(document.querySelector('.title')).backgroundColor.match(/[\d.]+/g).map(Number);
    const over = (v, q) => q * pa + v * (1 - pa);
    return ['.title h1', '.title .sub'].map(s => {
      const e = document.querySelector(s), r = document.createRange(); r.selectNodeContents(e); const bx = r.getBoundingClientRect();
      if (!bx.width || !bx.height) return {s, ratio: 0, why: 'no words to measure'};
      const d = g.getImageData(Math.floor(bx.left * k), Math.floor(bx.top * k), Math.ceil(bx.width * k), Math.ceil(bx.height * k)).data, ls = [];
      for (let i = 0; i < d.length; i += 4) ls.push(lum([over(d[i], pr), over(d[i + 1], pg), over(d[i + 2], pb)]));
      ls.sort((x, y) => x - y); const bg = ls[Math.floor(ls.length * .95)], fg = lum(getComputedStyle(e).color.match(/[\d.]+/g).map(Number));
      return {s, ratio: +((Math.max(fg, bg) + .05) / (Math.min(fg, bg) + .05)).toFixed(2)};
    });
  });
  // the worst of three moments, since Olympus's light sways
  const words = async p => { let worst = null;
    for (let i = 0; i < 3; i++) { const r = await behind(p); worst = worst ? worst.map((x, j) => r[j].ratio < x.ratio ? r[j] : x) : r; await p.waitForTimeout(500); }
    return worst; };

  // ---- every page: the light moves (4.71.0, Dax: "rather static" when 4.70.0 held one still frame off Olympus)
  const p = await page(b);
  // the land under the light: ground, trees, the mountain's foot and the temple on its summit
  const land = p => p.evaluate(() => { const o = s => getComputedStyle(document.querySelector('#scene ' + s));
    return {ground: +o('.ground').opacity, trees: +o('.trees').opacity, mount: +o('.olympus').opacity, foot: o('.olympus').bottom, temple: o('.temple').display, glow: o('.templeglow').display}; });
  let nightShade = 0;
  for (const [where, name] of [['home', 'Home'], ['argus', 'Watch'], ['mentor', 'Learn']]) {
    await p.goto(BASE + where + '?sky=clear&night=1'); await p.waitForTimeout(1200);
    check(await lit(p) > 0, `${name}: Lumina has drawn its light`);
    const st = await stir(p);
    check(st >= 2, `${name} on a clear night: Lumina moves (${st} % of its picture changes in 1.5 s)`);
    if (where === 'home') { nightShade = await shade(p); await shot(p, 'lumina-home-clear-night'); }
    const l = await land(p);
    check(l.temple === 'none' && l.glow === 'none' && l.mount > 0 && l.mount < 1, `${name}: the mountain is dimmed and its temple is not shown off Olympus ` + JSON.stringify(l));
    if (where === 'argus') check(l.ground > 0 && l.ground < 1 && l.trees > 0 && l.trees < 1 && l.foot !== '0px', `Watch keeps the land, dimmed: ground and trees shown, the mountain standing on the ground ` + JSON.stringify(l));
    else check(l.ground === 0 && l.trees === 0 && l.foot === '0px', `${name}: a bare horizon, ground and trees hidden and the mountain at the bottom ` + JSON.stringify(l));
  }
  await p.goto(BASE + 'home?sky=cloudy&night=0'); await p.waitForTimeout(1200);
  const cl = await stir(p);
  check(cl >= 2, `Home on a cloudy day: Lumina moves (${cl} % of its picture changes in 1.5 s)`);
  await p.goto(BASE + 'home?sky=clear&night=0'); await p.waitForTimeout(1200);
  const homeDay = await shade(p);
  await p.goto(BASE + 'home?sky=rain'); await p.waitForTimeout(1200);
  check(await moving(p), 'Home in the rain: Lumina moves');
  await p.goto(BASE + 'olympus?sky=clear&night=0'); await p.waitForTimeout(1200);
  const os = await stir(p);
  check(os >= 2, `Olympus on a clear day: Lumina moves (${os} % of its picture changes in 1.5 s)`);
  const ol = await land(p);
  check(ol.temple !== 'none' && ol.glow !== 'none' && ol.ground === 1 && ol.mount === 1, 'Olympus: the whole land and the temple on the summit ' + JSON.stringify(ol));
  const dayShade = await shade(p);
  check(dayShade > nightShade + 20, `a clear day is clearly lighter than a clear night (Lumina's average ${Math.round(dayShade)} against ${Math.round(nightShade)})`);
  // Olympus's clear day is a real day blue (4.70.0 review round 3): its title and line sit on a plate of dark glass and still
  // pass 4.5:1 through it
  check(dayShade > homeDay + 40, `Olympus on a clear day is far lighter than Home's clear day (Lumina's average ${Math.round(dayShade)} against ${Math.round(homeDay)})`);
  const darkGlass = c => (a => a.length === 4 && a[3] >= .85 && a[0] < 40 && a[1] < 40 && a[2] < 50)(c.match(/[\d.]+/g).map(Number));
  const tp = await p.locator('.title').evaluate(e => { const s = getComputedStyle(e), r = e.getBoundingClientRect(), h = e.parentElement.getBoundingClientRect();
    return {bg: s.backgroundColor, blur: (s.backdropFilter || s.webkitBackdropFilter || '').includes('blur'), w: Math.round(r.width), row: Math.round(h.width)}; });
  check(darkGlass(tp.bg) && tp.blur && tp.w < tp.row * .7, 'Olympus: the title and its line sit on a plate of dark glass, as wide as its words ' + JSON.stringify(tp));
  const ow = await words(p);
  check(ow.every(x => x.ratio >= 4.5), 'Olympus on a clear day: the title and the line under it are at least 4.5:1 through their glass ' + JSON.stringify(ow));
  const dh = await p.locator('#dockHelp').evaluate(e => getComputedStyle(e).backgroundColor);
  check(darkGlass(dh), 'the dock hint sits on dark glass, like the pills above it ' + dh);
  await shot(p, 'lumina-olympus-clear-day');
  check(p.errors.length === 0, 'no page errors ' + p.errors.join(' | '));
  const op = await page(b, 375, 812); await op.goto(BASE + 'olympus?sky=clear&night=0'); await op.waitForTimeout(1200);
  const opw = await words(op);
  check(opw.every(x => x.ratio >= 4.5), 'phone 375, Olympus on a clear day: the title and the line under it are at least 4.5:1 ' + JSON.stringify(opw));
  await shot(op, 'lumina-olympus-clear-day-phone');
  check(op.errors.length === 0, 'no page errors on the phone ' + op.errors.join(' | '));

  // ---- by day the season's leaves drift on the weather canvas (4.70.0 review round 3): on Olympus, in the lower half of Watch,
  // never on Home, none in winter. And the trees are five kinds, each in its own leaves; a spring cherry is in blossom
  const wxLit = (p, a = 0, z = 1) => p.evaluate(([a, z]) => { const c = document.getElementById('wx'), y0 = Math.floor(c.height * a);
    const d = c.getContext('2d').getImageData(0, y0, c.width, Math.max(1, Math.floor(c.height * z) - y0)).data;
    let n = 0; for (let i = 3; i < d.length; i += 4 * 7) if (d[i]) n++; return n; }, [a, z]);
  const wxFrame = p => p.evaluate(() => document.getElementById('wx').toDataURL());
  const grove = p => p.$$eval('#trees .tree', ts => ts.map(t => ({kind: t.dataset.kind, top: t.dataset.top,
    blossom: t.querySelectorAll('circle[fill="#fff0f4"]').length, falling: t.querySelectorAll('.leaf').length})));
  await p.goto(BASE + 'olympus?sky=clear&night=0&season=spring'); await p.waitForTimeout(1200);
  const wa = await wxFrame(p); await p.waitForTimeout(700);
  check(await wxLit(p) > 0 && wa !== await wxFrame(p), 'Olympus on a clear spring day: petals drift on the weather canvas');
  const spring = await grove(p), cherries = spring.filter(t => t.kind === 'cherry');
  check(new Set(spring.map(t => t.kind)).size >= 4 && spring.every(t => /^\d+$/.test(t.top)), 'Olympus: trees of at least four kinds, each saying where its crown starts (for the owls) ' + JSON.stringify(spring.map(t => t.kind + ':' + t.top)));
  check(cherries.length > 0 && cherries.every(t => t.blossom > 0 && t.falling > 0), 'spring: every cherry is in blossom and lets petals fall ' + JSON.stringify(cherries));
  await shot(p, 'lumina-olympus-spring-day');
  await p.goto(BASE + 'argus?sky=clear&night=0&season=spring'); await p.waitForTimeout(1200);
  const wl = {low: await wxLit(p, .45), high: await wxLit(p, 0, .4)};
  check(wl.low > 0 && wl.high === 0, 'Watch on a clear spring day: petals in the lower half only, clear of the cards above ' + JSON.stringify(wl));
  await p.goto(BASE + 'home?sky=clear&night=0&season=spring'); await p.waitForTimeout(1200);
  check(await wxLit(p) === 0, 'Home on a clear spring day: no petals (a calm page)');
  await p.goto(BASE + 'olympus?sky=clear&night=0&season=winter'); await p.waitForTimeout(1200);
  const winter = await grove(p);
  check(await wxLit(p) === 0 && winter.every(t => t.falling === 0 && /^\d+$/.test(t.top)), 'winter: no leaves on the canvas or falling from the bare trees ' + JSON.stringify(winter.map(t => t.kind + ':' + t.top)));
  // a bare willow is its two arches and hanging twigs: no limb rising above the arches (they peak near y 67 of 162;
  // the old centre limb reached y 40)
  const willowTop = await p.$$eval('#trees .tree[data-kind="willow"] .wood path', ps => ps.length ? Math.round(Math.min(...ps.map(e => e.getBBox().y))) : -1);
  check(willowTop >= 50, 'winter: a willow stands on Olympus and no limb pokes up through its arches (highest wood at y ' + willowTop + ')');
  await shot(p, 'lumina-olympus-winter-day');
  check(p.errors.length === 0, 'no page errors with the seasons ' + p.errors.join(' | '));

  // ---- reduced motion: always one still frame
  const q = await page(b); await q.emulateMedia({reducedMotion: 'reduce'});
  await q.goto(BASE + 'olympus?sky=rain'); await q.waitForTimeout(1200);
  check(await lit(q) > 0 && !await moving(q), 'reduced motion: even on Olympus in the rain, Lumina is one still frame');
  await q.goto(BASE + 'home?sky=clear&night=1'); await q.waitForTimeout(1200);
  check(await lit(q) > 0 && !await moving(q), 'reduced motion: Home on a clear night, one still frame');
  check(q.errors.length === 0, 'no page errors ' + q.errors.join(' | '));

  // ---- battery: Lumina draws about 20 times a second, not 60, and nothing while the tab is hidden. Counted as its big
  // drawImage (the 240-px light buffer onto #lumina); document.hidden is faked, since a test page is never really hidden.
  // The scene's own wake-ups are counted too (animation frames asked for by its loop()), against the frames the page
  // actually got (a counter of our own), so the share holds on a slow test machine: calm, the loop sleeps 40 ms and wakes
  // for a fraction of the frames; in rain it wakes for every frame
  const f = await page(b);
  await f.addInitScript(() => {
    window.lumDraws = 0; window.__hide = false; window.loops = 0; window.frames = 0;
    const di = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (img, ...r) { if (this.canvas.id === 'lumina' && img.width === 240) lumDraws++; return di.call(this, img, ...r); };
    Object.defineProperty(Document.prototype, 'hidden', {get: () => !!window.__hide, configurable: true});
    const rq = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = cb => { if (cb && cb.name === 'loop') loops++; return rq(cb); };
    const count = () => { frames++; rq(count); }; rq(count);
  });
  const draws = async (ms, hide = false) => { await f.evaluate(h => { window.__hide = h; window.lumDraws = 0; }, hide); await f.waitForTimeout(ms); return f.evaluate(() => window.lumDraws); };
  const wakes = async () => { await f.evaluate(() => { window.loops = 0; window.frames = 0; }); await f.waitForTimeout(2000); return f.evaluate(() => ({loops, frames, share: +(loops / Math.max(1, frames)).toFixed(2)})); };
  await f.goto(BASE + 'home?sky=clear&night=1'); await f.waitForTimeout(1200);
  const calm = await draws(2000);
  check(calm >= 10 && calm <= 56, `Home on a clear night: Lumina draws about 20 times a second (${calm} in 2 s; every frame would be 120)`);
  const cw = await wakes();
  // each wake-up is at least 40 ms after the last, so at most about 50 in 2 s whatever the machine; without the sleep it
  // would be every frame the page drew
  check(cw.loops >= 5 && cw.loops <= 54, `Home on a clear night: the scene sleeps 40 ms between frames (it woke ${cw.loops} times in 2 s, at most 50 with the sleep; the page drew ${cw.frames} frames, share ${cw.share})`);
  const hid = await draws(1000, true), back = await draws(1000);
  check(hid === 0 && back >= 5, `a hidden tab draws no light, and it comes back when shown (${hid} draws while hidden, ${back} in the next second)`);
  // the Library's e-ink mode hides the scene (html.eink): nothing is drawn and the loop looks only once a second
  await f.evaluate(() => document.documentElement.classList.add('eink')); await f.waitForTimeout(300);
  const ink = await draws(2000), iw = await wakes();
  await f.evaluate(() => document.documentElement.classList.remove('eink'));
  const inkBack = await draws(2000);
  check(ink === 0 && iw.loops <= 4 && inkBack >= 5, `e-ink mode: no light drawn and the loop all but asleep (${ink} draws, ${iw.loops} wake-ups in 2 s), back once it ends (${inkBack} draws in the next 2 s)`);
  // reduced motion switched on while the page is open: the light stops (one still frame) and asks for no frames, and moves
  // again when it is off. The browser may send no change event (CI's Chromium sent none for emulateMedia, run 46663346014),
  // so the scene looks for itself: before each frame, and once a second while still; the light is back within a second
  await f.emulateMedia({reducedMotion: 'reduce'}); await f.waitForTimeout(300); await f.evaluate(() => { window.loops = 0; });
  const rmOn = await draws(2000), rmLoops = await f.evaluate(() => loops);
  await f.emulateMedia({reducedMotion: 'no-preference'}); await f.waitForTimeout(1100);
  const rmOff = await draws(1500);
  check(rmOn === 0 && rmLoops === 0 && rmOff >= 5, `reduced motion turned on mid-visit stops the light (${rmOn} draws, ${rmLoops} frames asked for in 2 s), and it moves again within a second once off (${rmOff} in 1.5 s)`);
  await f.goto(BASE + 'home?sky=rain'); await f.waitForTimeout(1200);
  const wet = await draws(2000);
  check(wet >= 10 && wet <= 72, `Home in the rain: the light still about 20 times a second (${wet} in 2 s)`);
  const ww = await wakes();
  check(ww.frames >= 20 && ww.share >= .9, `Home in the rain: the rain falls every frame (the scene asked for ${ww.loops} of ${ww.frames} frames in 2 s, share ${ww.share})`);
  check(f.errors.length === 0, 'no page errors ' + f.errors.join(' | '));

  // ---- the header's words over the moving light: Home's title and the line under it against Lumina's pixels right behind
  // them (behind(): no glass here), over about two and a half hours of the light's motion. The clock is paused and jumped
  // ahead by turns 4.9 s (a beam caught along its swing) and 377 s (the beams, glows and motes in a new line-up), so the
  // sweep sees both the swing and many rare line-ups; the same sky and light lie behind Watch's and Learn's headers
  const sweep = async (w, hgt, q) => {
    const s = await page(b, w, hgt);
    await s.clock.install({time: new Date('2026-04-20T12:00:00Z')});
    await s.goto(BASE + 'home?' + q); await s.waitForTimeout(1200);
    await s.clock.pauseAt(new Date('2026-04-20T12:01:00Z'));
    let worst = null; const seen = new Set();
    for (let i = 0; i < 48; i++) {
      await s.clock.fastForward(i % 2 ? 377000 : 4900); await s.clock.runFor(60);   // jump, then let one frame draw at the new time
      const r = await behind(s); seen.add((await shade(s)).toFixed(2));
      worst = worst ? worst.map((x, j) => r[j].ratio < x.ratio ? {...r[j], at: i} : x) : r.map(x => ({...x, at: i}));
    }
    check(s.errors.length === 0, 'no page errors in the sweep ' + s.errors.join(' | '));
    await s.close(); return {worst, seen: seen.size};
  };
  for (const [w, hgt, q, name] of [[1440, 900, 'sky=clear&night=1', 'a clear night'], [1440, 900, 'sky=clear&night=0', 'a clear day'],
    [1440, 900, 'sky=snow&night=0', 'a snowy day'], [375, 812, 'sky=clear&night=0', 'a clear day, phone 375'], [375, 812, 'sky=snow&night=1', 'a snowy night, phone 375']]) {
    const {worst, seen} = await sweep(w, hgt, q);
    check(seen >= 24, `Home on ${name}: the paused clock moved the light (${seen} different pictures in 48 steps)`);
    check(worst.every(x => x.ratio >= 4.5), `Home on ${name}: the title and the line under it stay at least 4.5:1 while the light moves (worst of 48 moments) ` + JSON.stringify(worst));
  }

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
