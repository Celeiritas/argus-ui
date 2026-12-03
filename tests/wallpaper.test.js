// 4.72.0 the owner's wallpaper (web/js/wallpaper.js; the presets' data in web/js/wallpapers.js). The owner: "the background is
// incredibly boring and slow. i want a way to toggle the wallpaper on my own". His Lumina Loop presets are drawn on #lumina
// at about 30 frames a second (each loops seamlessly), the weather look stays the default, Speed, Brightness and Amount tune
// either, a tuned preset can be kept as one of his own, and the choice is kept per device (localStorage, like Mute sounds).
// The light's measures (lit, stir, shade) are shared with lumina.test.js through lib.js.
const {BASE, check, page, shot, run, noOverflow, atRest, lit, stir, shade, skyWords} = require('./lib');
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
  // dragging Speed only moves the clock, so the pieces are not built again; a new Amount or Brightness builds them once
  const nb = await s.evaluate(async () => { const pause = ms => new Promise(r => setTimeout(r, ms)), n = () => wallpaper.stats().builds, out = [n()];
    for (const v of [.5, 1, 1.5, 2, 2.5]) { wallpaper.set({speed: v}); await pause(60); }
    out.push(n()); wallpaper.set({amount: 1.5}); await pause(120); out.push(n()); wallpaper.set({bright: 1.2}); await pause(120); out.push(n()); return out; });
  check(nb[1] === nb[0] && nb[2] === nb[1] + 1 && nb[3] === nb[2] + 1, `moving Speed builds nothing; Amount and Brightness build once each (builds ${nb.join(' → ')})`);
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
  // Brightness on the same still moment (nothing moves, so only the slider changes the picture): the darkest preset,
  // emerald-piano-nocturne, at 150 % is clearly lighter than at 50 %
  await r.evaluate(() => wallpaper.set({pick: 'emerald-piano-nocturne', bright: .5})); await r.waitForTimeout(300);
  const rDim = await shade(r);
  await r.evaluate(() => wallpaper.set({bright: 1.5})); await r.waitForTimeout(300);
  const rBright = await shade(r);
  check(rBright > rDim * 1.5 && rBright - rDim >= 5 && await stir(r) === 0,
    `reduced motion: Brightness 150 % lights the same still moment of emerald-piano-nocturne more than 50 % (average ${rBright.toFixed(1)} against ${rDim.toFixed(1)}), and it stays still`);
  check(r.errors.length === 0, 'no page errors ' + r.errors.join(' | '));
  await r.close();

  // ---- every word on every page stays readable over every preset at its brightest (Brightness 150 %): WCAG AA, 4.5:1
  // (3:1 for large text), measured by lib.js skyWords on a screenshot with the words made clear, so the mountain, the
  // cards and the header's glass all count. Three moments of each loop, drawn on purpose on a still page (reduced
  // motion), at the top and the bottom of the page; winter, the lightest season and the one live now.
  const PAGES = ['home', 'argus', 'mentor', 'olympus'], PHONE = ['ginkgo-sunlit-sanctuary', 'sakura-moonlight-breeze', 'autumn-kyoto-twilight', 'nordic-willow-aurora'];
  for (const [w, h, set] of [[1440, 900, ids], [375, 812, PHONE]]) {
    const bad = new Map(); let samples = 0, fewest = Infinity, titled = 0;
    for (const pg of PAGES) {
      const q = await page(b, w, h); await q.emulateMedia({reducedMotion: 'reduce'});
      await q.goto(BASE + pg + '?sky=clear&night=0&season=winter'); await q.waitForTimeout(1200);
      const ends = await q.evaluate(() => document.documentElement.scrollHeight > innerHeight + 4) ? ['top', 'bottom'] : ['top'];
      for (const id of set) {
        await q.evaluate(id => wallpaper.set({pick: id, bright: 1.5, speed: 1, amount: 1}), id); await q.waitForTimeout(150);
        const T = await q.evaluate(() => wallpaper.preset().loop);
        for (const t of [0, T / 3, 2 * T / 3]) {
          await q.evaluate(t => wallpaper.draw(document.getElementById('lumina').getContext('2d'), innerWidth, innerHeight, t), t);
          for (const end of ends) {
            // measure once the page has drawn two frames after the scroll: Watch's edge marker hides or moves in the frames after
            // a scroll (core.js respot and its IntersectionObserver), and measured at once its words were read while it was there
            // and their pixels after it had gone (CI run 47034806581: "See what needs a look" 2.63:1 over the bare picture)
            await q.evaluate(end => new Promise(r => { scrollTo({top: end === 'top' ? 0 : document.documentElement.scrollHeight, behavior: 'instant'});
              requestAnimationFrame(() => requestAnimationFrame(r)); }), end);
            const m = await skyWords(q); samples++; fewest = Math.min(fewest, m.runs.length);
            if (end === 'top' && m.runs.some(u => /title > h1$/.test(u.sel))) titled++;
            for (const u of m.runs) if (u.ratio < u.need) {
              const key = `${pg} ${u.sel} "${u.text}"`, was = bad.get(key);
              if (!was || u.ratio < was.ratio) bad.set(key, {ratio: u.ratio, need: u.need, at: `${end}, ${id} at ${t.toFixed(1)} s`, n: (was?.n || 0) + 1});
              else was.n++;
            }
          }
        }
      }
      check(q.errors.length === 0, `${w} ${pg}: no page errors ` + q.errors.join(' | '));
      await q.close();
    }
    const list = [...bad].sort((x, y) => x[1].ratio / x[1].need - y[1].ratio / y[1].need).slice(0, 12).map(([k, v]) => `${k} ${v.ratio}:1 (needs ${v.need}; ${v.at}; ${v.n} times)`);
    check(samples >= PAGES.length * set.length * 3 && fewest >= 1 && titled >= PAGES.length * set.length * 3,
      `${w}: measured ${samples} screens, every one with words on it (fewest runs ${fewest}), the header's title in each at the top`);
    check(bad.size === 0, `${w}: every word on every page keeps WCAG AA over every preset at Brightness 150 % (${bad.size} runs short)` + (list.length ? '\n        ' + list.join('\n        ') : ''));
  }
  // and the measure can fail: the header's title, its glass taken away, over a white sky
  const c0 = await page(b); await c0.emulateMedia({reducedMotion: 'reduce'});
  await c0.goto(BASE + 'home?sky=clear&night=0&season=winter'); await c0.waitForTimeout(1200);
  await c0.evaluate(() => { document.documentElement.classList.remove('plated'); const c = document.getElementById('lumina'), g = c.getContext('2d');
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.restore(); });
  const ctl = (await skyWords(c0)).runs.find(u => /title > h1$/.test(u.sel));
  check(ctl && ctl.ratio < ctl.need, 'the measure catches a title with no glass over a white sky ' + JSON.stringify(ctl));
  await c0.close();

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
  check(calm >= 15 && calm <= 72, `a preset draws about 30 times a second (${calm} in 2 s, at least 15, at most 72; every frame would be 120)`);
  check(hid === 0 && back >= 5, `a hidden tab draws no wallpaper, and it comes back when shown (${hid} while hidden, ${back} in the next second)`);
  check(f.errors.length === 0, 'no page errors ' + f.errors.join(' | '));
  await f.close();

  // ---- Settings > Wallpaper (web/js/wallpaper-panel.js): reached from More by keyboard alone, the keyboard starts on the
  // first slider, the panel is solid while the page behind it fades back, the background changes live behind the panel's
  // clear backdrop, and Esc gives the keyboard back to the More button
  // (what a reviewer saw before: words over a see-through panel, the page hiding the wallpaper, the sliders below the list)
  const w = await page(b);
  // the panel and the page behind it are read at rest (lib.js atRest): the page's fade is a 200 ms transition and the panel
  // slides in, but CI's software rendering runs their clock slow, so a fixed 400 ms pause read the fade at 74 % (7e4d59c) and
  // a "close enough" wait read 0.9966 in its last frames and failed the Esc check's "=== 1" (run 46817332653)
  const PANEL = '#wallSheet, #main';
  const panel = async () => { await w.locator('[data-more]:visible').first().click(); await w.locator('#wallOpen').click(); await w.locator('#wallSheet[open]').waitFor({timeout: 3000}); await atRest(w, PANEL); };
  // how the open panel looks: its background, the page's fade, and whether all three sliders show inside it unscrolled
  const seen = p => p.evaluate(() => { const sh = document.getElementById('wallSheet'), r = sh.getBoundingClientRect();
    return {on: document.activeElement?.id, bg: getComputedStyle(sh).backgroundColor, faded: document.documentElement.classList.contains('wallopen'),
      main: +getComputedStyle(document.getElementById('main')).opacity,
      tune: ['wall-speed', 'wall-bright', 'wall-amount'].every(id => { const e = document.getElementById(id).getBoundingClientRect(); return e.top >= r.top && e.bottom <= Math.min(r.bottom, innerHeight); })}; });
  await w.goto(BASE + 'home?sky=clear&night=1'); await w.waitForTimeout(1000);
  await w.locator('[data-more]:visible').first().focus(); await w.keyboard.press('Enter');
  await w.locator('#moreSheet[open]').waitFor({timeout: 3000});
  check(await w.locator('#moreSet #wallOpen').isVisible(), 'the owner has Wallpaper in More\'s Settings');
  await w.locator('#wallOpen').focus(); await w.keyboard.press('Enter');
  await w.locator('#wallSheet[open]').waitFor({timeout: 3000}); await atRest(w, PANEL);
  const opened = {more: await w.evaluate(() => document.getElementById('moreSheet').open), ...await seen(w)};
  check(!opened.more && opened.on === 'wall-speed', 'Wallpaper closes More and opens its panel with the keyboard on the first slider (Speed) ' + JSON.stringify(opened));
  check(/^rgb\(/.test(opened.bg) && opened.faded && opened.main < .2 && opened.tune,
    '1440: the panel is solid (its words never sit on the picture), the page behind it fades back, and all three sliders show without scrolling ' + JSON.stringify(opened));
  let tabs = 0;
  while (tabs < 8 && !await w.evaluate(() => document.activeElement?.name === 'wallpick')) { await w.keyboard.press('Tab'); tabs++; }
  const onPick = await w.evaluate(() => { const a = document.activeElement; return `${a.name}:${a.value}:${a.checked}`; });
  check(onPick === 'wallpick:weather:true', `Tab goes from the sliders to the list, onto the wallpaper showing, today's weather (${tabs} presses) ` + onPick);
  await w.keyboard.press('ArrowDown'); await w.waitForTimeout(300);
  const live = await look(w);
  check(live.id === 'open-canopy-shaft' && live.stars === 'none' && await lit(w) > 0 && await w.locator('#wallSheet[open]').count() === 1,
    'an arrow key picks the next wallpaper (Open Canopy) and it is drawn at once behind the open panel ' + JSON.stringify(live));
  const bd = await w.evaluate(() => { const s = getComputedStyle(document.getElementById('wallSheet'), '::backdrop'); return [s.backgroundColor, s.backdropFilter]; });
  check(bd[0] === 'rgba(0, 0, 0, 0)' && (!bd[1] || bd[1] === 'none'), 'the panel\'s backdrop is clear, so the wallpaper shows as it changes ' + bd.join(' / '));
  const tiny = await w.locator('#wallSheet').evaluate(s => [...s.querySelectorAll('label.wrow, input[type=range], button')].filter(e => e.getClientRects().length)
    .map(e => { const r = e.getBoundingClientRect(); return [e.id || e.textContent.trim().slice(0, 24), Math.round(r.width), Math.round(r.height)]; }).filter(([, x, y]) => x < 44 || y < 44));
  check(tiny.length === 0, 'every wallpaper, slider and button in the panel is at least 44 by 44 px ' + JSON.stringify(tiny));
  const rows = await w.locator('#wallSheet').evaluate(s => ({cut: [...s.querySelectorAll('.wtx small')].filter(e => e.scrollHeight > e.clientHeight + 1).map(e => e.textContent.slice(0, 24)),
    scheme: getComputedStyle(s).colorScheme}));
  check(rows.cut.length === 0 && rows.scheme === 'dark', 'every wallpaper\'s description shows in full, and the panel draws its radios and sliders dark (no white discs) ' + JSON.stringify(rows));
  await w.locator('#wall-speed').focus(); await w.keyboard.press('ArrowRight'); await w.waitForTimeout(100);
  const kb = await w.evaluate(() => [wallpaper.prefs().speed, document.getElementById('wall-speed-v').textContent]);
  check(kb[0] === 1.25 && kb[1] === '1.25×', 'an arrow key moves the Speed slider a step and it says so ' + kb.join(' '));
  await shot(w, 'wallpaper-panel-1440');
  await w.keyboard.press('Escape'); await atRest(w, PANEL);
  const esc0 = await w.evaluate(() => { const a = document.activeElement; return {open: document.getElementById('wallSheet').open, more: !!a?.matches('[data-more]'), exp: a?.getAttribute('aria-expanded'),
    faded: document.documentElement.classList.contains('wallopen'), main: +getComputedStyle(document.getElementById('main')).opacity}; });
  check(!esc0.open && esc0.more && esc0.exp === 'false', 'Esc closes the panel and the keyboard goes back to the More button ' + JSON.stringify(esc0));
  check(!esc0.faded && esc0.main === 1, 'and the page comes back in full ' + JSON.stringify(esc0));
  check((await look(w)).id === 'open-canopy-shaft', 'the wallpaper picked stays once the panel is closed');

  // ---- Save this look, kept over a reload, then Remove: its preset stays on screen at the same tune
  await panel();
  await w.locator('#wall-speed').evaluate(i => { i.value = '2'; i.dispatchEvent(new Event('input', {bubbles: true})); });
  check(await w.locator('#wall-speed-v').textContent() === '2×' && await w.evaluate(() => wallpaper.prefs().speed) === 2, 'dragging Speed to 2× tunes the wallpaper and says 2×');
  await w.locator('#wallSave').click(); await w.waitForTimeout(200);
  const kept = await w.evaluate(() => { const r = document.querySelector('#wallSheet input[value="mine:0"]');
    return {checked: r?.checked, focus: document.activeElement === r, text: r?.closest('.wrow').textContent, save: document.getElementById('wallSave').disabled, note: document.getElementById('wallNote').textContent}; });
  check(kept.checked && kept.focus && /Open Canopy/.test(kept.text) && /Speed 2×/.test(kept.text) && kept.save && /saved/.test(kept.note),
    'Save this look adds it under Saved, picked, the keyboard on it, and Save waits for a new tune ' + JSON.stringify(kept));
  await w.reload(); await w.waitForTimeout(800); await panel();
  check(await w.locator('#wallSheet input[value="mine:0"]').isChecked(), 'after a reload the saved look is still the one picked');
  check(await w.locator('#wallSheet input[value="deep-moss-fern"]').evaluate(i => i.closest('.wrow').querySelector('b').textContent) === 'Deep Moss & Fern', 'names are shown as written (Deep Moss & Fern)');
  await w.locator('#wallSheet [data-rm="0"]').click(); await w.waitForTimeout(200);
  const gone = await w.evaluate(() => ({n: document.querySelectorAll('#wallSheet input[value^="mine:"]').length, pick: document.querySelector('#wallSheet input[name=wallpick]:checked')?.value,
    focus: document.activeElement?.value, speed: wallpaper.prefs().speed}));
  check(gone.n === 0 && gone.pick === 'open-canopy-shaft' && gone.focus === 'open-canopy-shaft' && gone.speed === 2,
    'Remove takes it off; its preset stays picked at its tune, the keyboard on it ' + JSON.stringify(gone));
  check(w.errors.length === 0, 'no page errors ' + w.errors.join(' | '));
  await w.close();

  // ---- on a phone the panel takes the lower half, so the wallpaper shows above it
  const ph = await page(b, 375, 812);
  await ph.goto(BASE + 'home?sky=clear'); await ph.waitForTimeout(800);
  await ph.locator('[data-more]:visible').first().click(); await ph.locator('#wallOpen').click(); await ph.locator('#wallSheet[open]').waitFor({timeout: 3000}); await atRest(ph, PANEL);
  const pb = await ph.locator('#wallSheet').boundingBox(), inner = await ph.locator('#wallSheet').evaluate(s => s.scrollWidth <= s.clientWidth);
  check(pb.y >= .45 * 812 && inner && await noOverflow(ph), `375: the panel's top at ${Math.round(pb.y)} px (the lower half), nothing wider than the panel, no sideways scroll`);
  const ps = await seen(ph);
  check(ps.on === 'wall-speed' && /^rgb\(/.test(ps.bg) && ps.faded && ps.main < .2 && ps.tune,
    '375: the keyboard on Speed, the panel solid, the page faded, all three sliders in the half-screen panel without scrolling ' + JSON.stringify(ps));
  const hint = await ph.locator('#wallNote').textContent();
  check(await ph.locator('#wallSave').isDisabled() && /follows the sky/.test(hint), 'with today\'s weather picked, Save is off and the note says why: ' + hint);
  await shot(ph, 'wallpaper-panel-375');
  check(ph.errors.length === 0, '375: no page errors ' + ph.errors.join(' | '));
});
