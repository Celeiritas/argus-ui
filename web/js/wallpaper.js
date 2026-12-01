// Argus UI - wallpaper: the owner's choice of background (Settings > Wallpaper, 4.72.0). 'weather' keeps today's Lumina
// (scene.js drawLumina); a preset from wallpapers.js is drawn here on #lumina, bottom layer first: a gradient wash, soft
// bokeh, glowing particles and drifting leaves. Every layer loops seamlessly in its preset's loop length. Speed,
// Brightness and Amount tune either look; a tuned preset can be kept as one of "mine" (up to six). Kept per device in
// localStorage, like Mute sounds. Loads after core.js (m32) and wallpapers.js, before scene.js (which calls clock and draw).
const wallpaper = (() => {
  const KEY = 'argus-wallpaper', MAX_MINE = 6, CAP = 400, TAU = Math.PI * 2;
  const DEF = {pick: 'weather', speed: 1, bright: 1, amount: 1, mine: []};
  const RANGE = {speed: [.25, 3, .25], bright: [.5, 1.5, .1], amount: [.25, 2, .25]};   // [lowest, highest, step]
  const BY = new Map(WALLPAPERS.map(p => [p.id, p]));
  // leaves, each drawn in an 80×88 box around 0,0. petal, ovate, maple and oak are Argus's own (scene.js draws them too);
  // the ginkgo fan is the owner's, from his Lumina Loop studio (his OK, 2026-12-01)
  const LEAF = {
    petal: 'M0 36 C-18 26 -30 0 -16 -30 Q-8 -36 0 -26 Q8 -36 16 -30 C30 0 18 26 0 36Z',
    ovate: 'M0 -40 C22 -24 22 18 0 40 C-22 18 -22 -24 0 -40Z',
    maple: 'M0 -42 L8 -20 L28 -30 L20 -8 L40 4 L16 10 L22 30 L4 20 L2 42 L-2 42 L-4 20 L-22 30 L-16 10 L-40 4 L-20 -8 L-28 -30 L-8 -20Z',
    oak: 'M0 -40 C12 -40 16 -30 10 -24 C24 -24 26 -10 12 -6 C24 0 22 14 8 16 C16 22 12 32 2 30 L0 40 L-2 30 C-12 32 -16 22 -8 16 C-22 14 -24 0 -12 -6 C-26 -10 -24 -24 -10 -24 C-16 -30 -12 -40 0 -40Z',
    fan: 'M0 26 C-10 10 -42 -4 -36 -24 C-28 -38 -8 -38 -2 -20 L2 -20 C8 -38 28 -38 36 -24 C42 -4 10 10 0 26Z'
  };
  // a preset's leaf → [the path above, its width]: the willow is the plain leaf, narrowed
  const LMAP = {sakura: ['petal', 1], maple: ['maple', 1], oak: ['oak', 1], willow: ['ovate', .55], ginkgo: ['fan', 1]};

  // ---- the owner's choice: checked on the way in, so a broken or old saved value falls back instead of breaking the page
  function num(k, v) {
    const [lo, hi, st] = RANGE[k];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) return DEF[k];
    return +(Math.round(v / st) * st).toFixed(2);
  }
  const mineIx = pick => { const m = /^mine:(\d)$/.exec(pick); return m ? +m[1] : -1; };
  function clean(o) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) o = {};
    const mine = (Array.isArray(o.mine) ? o.mine : []).filter(m => m && typeof m === 'object' && BY.has(m.base)).slice(0, MAX_MINE)
      .map(m => ({base: m.base, speed: num('speed', m.speed), bright: num('bright', m.bright), amount: num('amount', m.amount)}));
    let pick = typeof o.pick === 'string' ? o.pick : 'weather';
    const i = mineIx(pick);
    if (i >= 0 ? i >= mine.length : pick !== 'weather' && !BY.has(pick)) pick = 'weather';
    const out = {pick, speed: num('speed', o.speed), bright: num('bright', o.bright), amount: num('amount', o.amount), mine};
    if (i >= 0 && pick !== 'weather') Object.assign(out, {speed: mine[i].speed, bright: mine[i].bright, amount: mine[i].amount});
    return out;
  }
  let P;
  try { P = clean(JSON.parse(localStorage.getItem(KEY))); } catch (e) { P = clean(null); }
  const store = () => { try { localStorage.setItem(KEY, JSON.stringify(P)); } catch (e) {} };
  const baseId = () => { const i = mineIx(P.pick); return i >= 0 ? P.mine[i].base : P.pick === 'weather' ? null : P.pick; };
  // change the choice: {pick}, {speed}, {bright}, {amount} or several. Moving a slider on a saved one tunes its preset
  // (the saved one stays as it was until it is saved again)
  function set(patch) {
    const n = Object.assign({}, P, patch);
    if (!('pick' in patch) && mineIx(P.pick) >= 0) n.pick = baseId();
    P = clean(n); store(); apply();
  }
  // keep the preset as tuned now as one of mine; its index, or -1 (the weather look, a saved one, or six already)
  function save() {
    if (P.pick === 'weather' || mineIx(P.pick) >= 0 || P.mine.length >= MAX_MINE) return -1;
    const mine = P.mine.concat({base: P.pick, speed: P.speed, bright: P.bright, amount: P.amount});
    P = clean(Object.assign({}, P, {mine, pick: 'mine:' + (mine.length - 1)})); store(); apply();
    return mine.length - 1;
  }
  // forget a saved one; showing it, the page keeps its preset and values
  function remove(i) {
    if (!(i >= 0 && i < P.mine.length)) return;
    const j = mineIx(P.pick), pick = j === i ? P.mine[i].base : j > i ? 'mine:' + (j - 1) : P.pick;
    P = clean(Object.assign({}, P, {pick, mine: P.mine.filter((_, k) => k !== i)})); store(); apply();
  }
  let cache = null, prepped = null, prepKey = '', pieces = 0, builds = 0;
  function preset() {
    const id = baseId(); if (!id) return null;
    if (!cache || cache.id !== id) { const d = BY.get(id);
      cache = {id, name: d.name, loop: d.loopDurationSec, layers: d.layers.slice().reverse(), hasLeaves: d.layers.some(L => L.type === 'leaves')}; }
    return cache;
  }
  function apply() {
    const p = preset(), root = document.documentElement;
    root.dataset.wallpaper = p ? p.id : 'weather';
    root.classList.toggle('plated', !!p || P.bright > 1);   // the header's words get a glass plate over a brighter picture
    document.dispatchEvent(new CustomEvent('wallpaper', {detail: prefs()}));
  }
  const prefs = () => JSON.parse(JSON.stringify(P));
  const list = () => WALLPAPERS.map(p => ({id: p.id, name: p.name, subtitle: p.subtitle, category: p.category}));

  // ---- the clock: seconds of picture, run at the Speed slider's pace. A still frame (reduced motion, a slow screen) shows
  // one fixed moment; the weather look's is the moment 4.71.0 showed (scene.js doubles it)
  let acc = 4.2, lastT = null;
  function clock(t, still) {
    if (still) { lastT = null; const p = preset(); return p ? p.loop * .3 : 4.2; }
    if (lastT !== null) acc += Math.max(0, t - lastT) * P.speed;
    lastT = t; return acc;
  }

  // ---- colour: each layer turns its colours by its hue and scales saturation and lightness; Brightness scales lightness
  const clamp01 = v => Math.max(0, Math.min(1, v)), fr = v => v - Math.floor(v), ss = t => t * t * (3 - 2 * t);
  function hexRgb(h) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(h)); if (!m) return [128, 128, 128];
    const n = parseInt(m[1], 16); return [n >> 16 & 255, n >> 8 & 255, n & 255];
  }
  function tone(hex, L) {
    const [r, g, b] = hexRgb(hex).map(v => v / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0, s = 0, l = (mx + mn) / 2;
    if (d) { s = d / (1 - Math.abs(2 * l - 1)); h = 60 * (mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4); }
    h = ((h + L.hue) % 360 + 360) % 360; s = clamp01(s * L.saturation / 100); l = Math.min(.98, clamp01(l * L.brightness / 100) * P.bright);
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m0 = l - c / 2;
    const [r1, g1, b1] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return [r1, g1, b1].map(v => Math.round((v + m0) * 255));
  }
  const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${+a.toFixed(3)})`;
  const canvas = n => { const s = document.createElement('canvas'); s.width = s.height = n; return s; };
  // where a piece is in its loop: u the loop's share gone by, c how many trips it makes per loop (its layer's speed);
  // whole trips per loop are what make the end meet the start. A layer with no speed stands still (c = 0)
  function phaser(L, loop) {
    const T = Math.max(.5, loop), c = L.speed <= .02 ? 0 : Math.max(1, Math.round(L.speed * 2));
    return t => { const u = fr(t / T); return {u, c, LA: TAU * u * c}; };
  }
  const env = p => p < .15 ? ss(p / .15) : p > .85 ? ss((1 - p) / .15) : 1;   // fade in and out at the ends of a trip
  const wrap = (v, m) => { const s = 1 + 2 * m; return ((v + m) % s + s) % s - m; };   // off one side, back in at the other
  const dirOf = L => { const a = L.direction * Math.PI / 180; return {a, d: [Math.cos(a), Math.sin(a)], o: [-Math.sin(a), Math.cos(a)]}; };

  // ---- gradients: palette colours as glows orbiting the centre on a 240-wide buffer, scaled up (soft light gains nothing
  // from more pixels); 'light-shaft' and 'conic-horizon' wash top to bottom and add one or two swaying beams and a pool
  function gradients(L, loop) {
    const cfg = L.config, cols = cfg.palette.map(c => tone(c, L)), n = cols.length, flu = cfg.fluidity, {a: dir} = dirOf(L);
    const buf = document.createElement('canvas'), g = buf.getContext('2d'), at = phaser(L, loop), style = cfg.style;
    return (ctx, w, h, t) => {
      const bw = 240, bh = Math.max(135, Math.round(240 * h / w)), md = Math.max(bw, bh), {LA} = at(t);
      if (buf.width !== bw || buf.height !== bh) { buf.width = bw; buf.height = bh; }
      const nodes = cols.map((rgb, i) => {
        const ia = i / n * TAU + dir, orbit = (.18 + .16 * flu) * (i ? 1 : .5), harm = i % 2 ? -1 : 1;
        return {rgb, x: (.5 + Math.cos(ia + LA * harm) * orbit + .08 * flu * Math.sin(2 * LA + 1.7 * i)) * bw,
          y: (.5 + Math.sin(ia + LA * harm) * orbit + .08 * flu * Math.cos(2 * LA + 2.3 * i)) * bh, r: md * (.65 + .25 * Math.sin(LA + i))};
      });
      g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
      g.fillStyle = rgba(nodes[0].rgb, 1); g.fillRect(0, 0, bw, bh);
      if (style === 'light-shaft' || style === 'conic-horizon') {
        const wash = g.createLinearGradient(0, 0, 0, bh);
        wash.addColorStop(0, rgba(nodes[0].rgb, 1)); wash.addColorStop(1, rgba(nodes[Math.min(1, n - 1)].rgb, 1));
        g.fillStyle = wash; g.fillRect(0, 0, bw, bh);
        const shaft = nodes[Math.min(2, n - 1)].rgb, core = nodes[n - 1].rgb;
        for (let b = 0; b < (style === 'light-shaft' ? 1 : 2); b++) {
          const sway = Math.sin(LA + 1.8 * b) * (.06 + .08 * flu), hw = md * (b ? .18 : .26), hh = md * .95;
          g.save(); g.globalCompositeOperation = 'screen';
          g.translate(bw * (b ? .28 - sway : .54 + sway), bh * .48); g.rotate(dir + Math.sin(LA + b) * .045 * flu);
          const lg = g.createLinearGradient(-hw, 0, hw, 0);
          lg.addColorStop(0, rgba(shaft, 0)); lg.addColorStop(.28, rgba(shaft, 1)); lg.addColorStop(.5, rgba(core, 1));
          lg.addColorStop(.72, rgba(shaft, 1)); lg.addColorStop(1, rgba(shaft, 0));
          g.globalAlpha = Math.min(.95, .62 + .2 * Math.sin(LA + 2.1 * b));
          g.fillStyle = lg; g.fillRect(-hw, -hh, hw * 2, hh * 2); g.restore();
        }
        const pn = nodes[Math.min(1, n - 1)], pr = md * (.48 + .1 * Math.cos(LA)), pool = g.createRadialGradient(pn.x, pn.y, pr * .05, pn.x, pn.y, pr);
        pool.addColorStop(0, rgba(shaft, 1)); pool.addColorStop(1, rgba(shaft, 0));
        g.globalCompositeOperation = 'screen'; g.globalAlpha = .45; g.fillStyle = pool; g.fillRect(0, 0, bw, bh);
      } else {
        if (style === 'linear-flow') {
          const hs = md * .65, dx = Math.cos(dir) * hs, dy = Math.sin(dir) * hs, lg = g.createLinearGradient(bw / 2 - dx, bh / 2 - dy, bw / 2 + dx, bh / 2 + dy);
          nodes.forEach((nd, i) => lg.addColorStop(n > 1 ? i / (n - 1) : 0, rgba(nd.rgb, 1)));
          g.fillStyle = lg; g.fillRect(0, 0, bw, bh);
        }
        nodes.forEach((nd, i) => {
          const rg = g.createRadialGradient(nd.x, nd.y, nd.r * .04, nd.x, nd.y, nd.r);
          rg.addColorStop(0, rgba(nd.rgb, 1)); rg.addColorStop(.55, rgba(nd.rgb, .45)); rg.addColorStop(1, rgba(nd.rgb, 0));
          g.globalCompositeOperation = i ? 'screen' : 'source-over'; g.fillStyle = rg; g.fillRect(0, 0, bw, bh);
        });
      }
      g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
      ctx.globalAlpha = Math.min(1, L.opacity); ctx.imageSmoothingEnabled = true; ctx.drawImage(buf, 0, 0, w, h);
    };
  }

  // ---- bokeh: out-of-focus discs drifting along the layer's direction, nearer ones bigger, fainter and further
  const bCache = new Map();
  function bokehSprite(rgb, shape, blur) {
    const k = rgb + shape + blur; if (bCache.has(k)) return bCache.get(k);
    const s = canvas(192), g = s.getContext('2d'), R = .44 * 192, soft = Math.max(.1, Math.min(1, blur));
    const rg = g.createRadialGradient(96, 96, R * .04, 96, 96, R);
    if (soft >= .72) {   // very soft: an even disc fading at its edge
      const disc = .62 - (soft - .72) * .45, edge = Math.max(.55, .88 - (soft - .72) * .6);
      rg.addColorStop(0, rgba(rgb, disc)); rg.addColorStop(edge, rgba(rgb, disc * .92)); rg.addColorStop(1, rgba(rgb, 0));
    } else {             // sharper: a brighter rim, like a lens's
      const mid = .25 + .35 * soft, rim = Math.max(.45, .92 - .38 * soft);
      rg.addColorStop(0, rgba(rgb, mid)); rg.addColorStop(rim * .8, rgba(rgb, Math.min(1, mid * 1.15)));
      rg.addColorStop(rim, rgba(rgb, .85 - .35 * soft)); rg.addColorStop(1, rgba(rgb, 0));
    }
    g.fillStyle = rg; g.beginPath();
    if (shape === 'hex' || shape === 'octa') { const k2 = shape === 'hex' ? 6 : 8;
      for (let i = 0; i < k2; i++) { const a = i / k2 * TAU; g[i ? 'lineTo' : 'moveTo'](96 + Math.cos(a) * R, 96 + Math.sin(a) * R); } g.closePath(); }
    else g.arc(96, 96, R, 0, TAU);
    g.fill(); bCache.set(k, s); return s;
  }
  function bokeh(L, loop, count) {
    const cfg = L.config, {d, o} = dirOf(L), at = phaser(L, loop), round = cfg.shape !== 'hex' && cfg.shape !== 'octa';
    const sp = [cfg.baseColor, cfg.secondaryColor].map(c => bokehSprite(tone(c, L), cfg.shape, cfg.blurriness));
    const items = Array.from({length: count}, (_, i) => { const r = m32(L.seed + i * 7919);
      return {x0: r(), y0: r(), depth: .25 + .75 * r(), po: r(), wob: r() * TAU, ci: i % 2}; });
    return (ctx, w, h, t) => {
      const {u, c} = at(t), mn = Math.min(w, h);
      for (const q of items) {
        const phi = fr(u * c + q.po), par = .4 + .6 * q.depth * cfg.parallaxDepth, k = phi - .5, wob = .04 * par * Math.sin(TAU * phi + q.wob);
        const x = wrap(q.x0 + d[0] * k * .32 * par + o[0] * wob, .15) * w, y = wrap(q.y0 + d[1] * k * .32 * par + o[1] * wob, .15) * h;
        const side = (cfg.minSize + (cfg.maxSize - cfg.minSize) * (.3 + .7 * q.depth)) * .5 * mn * 2.2;
        const shim = 1 - .35 * cfg.shimmerIntensity * (.5 - .5 * Math.cos(2 * TAU * phi + q.wob));
        const al = (.25 + .6 * (1 - .4 * q.depth)) * shim * (c ? env(phi) : 1) * L.opacity;
        if (al < .004) continue;
        ctx.globalAlpha = Math.min(1, al);
        if (round) ctx.drawImage(sp[q.ci], x - side / 2, y - side / 2, side, side);
        else { ctx.save(); ctx.translate(x, y); ctx.rotate(q.wob + .4 * Math.sin(TAU * phi)); ctx.drawImage(sp[q.ci], -side / 2, -side / 2, side, side); ctx.restore(); }
      }
    };
  }

  // ---- particles: glowing points (fireflies, streams, a slow vortex) that blink at the layer's pulse, some with a short trail
  const pCache = new Map();
  function glowSprite(rgb, glow) {
    const k = rgb + ':' + glow; if (pCache.has(k)) return pCache.get(k);
    const s = canvas(96), g = s.getContext('2d'), R = .46 * 96, core = Math.max(.08, .28 * (1 - .65 * glow));
    const rg = g.createRadialGradient(48, 48, 0, 48, 48, R);
    rg.addColorStop(0, 'rgba(255,255,255,1)'); rg.addColorStop(core, rgba(rgb, .92)); rg.addColorStop(Math.min(.98, core * 2.4), rgba(rgb, .32)); rg.addColorStop(1, rgba(rgb, 0));
    g.fillStyle = rg; g.fillRect(0, 0, 96, 96); pCache.set(k, s); return s;
  }
  function particles(L, loop, count) {
    const cfg = L.config, {d, o} = dirOf(L), at = phaser(L, loop), path = cfg.motionPath, turb = cfg.turbulence, trail = cfg.trailLength;
    const cols = [cfg.baseColor, cfg.accentColor].map(c => tone(c, L)), sp = cols.map(c => glowSprite(c, cfg.glowRadius));
    const sense = L.direction >= 180 ? -1 : 1, pulse = Math.max(1, Math.round(cfg.pulseFrequency)), orbit = path === 'orbital-vortex';
    const items = Array.from({length: count}, (_, i) => { const r = m32(L.seed + i * 4999);
      return {x0: r(), y0: r(), po: r(), e1: r() * TAU, e2: r() * TAU, size: .55 + .9 * r(), ci: r() > .55 ? 1 : 0}; });
    function pos(q, phi) {
      const a = TAU * phi, k = phi - .5;
      if (orbit) { const R0 = Math.hypot(q.x0 - .5, q.y0 - .5) * .85 + .04, th = Math.atan2(q.y0 - .5, q.x0 - .5) + sense * a;
        const R = R0 * (1 + .12 * turb * Math.sin(2 * a + q.e1)); return [.5 + Math.cos(th) * R, .5 + Math.sin(th) * R]; }
      let x, y;
      if (path === 'firefly') { const r1 = .065 * (.4 + turb), r2 = .028 * (.3 + turb);
        x = q.x0 + d[0] * k * .18 + Math.cos(a + q.e1) * r1 + Math.sin(2 * a + q.e2) * r2;
        y = q.y0 + d[1] * k * .18 + Math.sin(a + q.e1) * r1 + Math.cos(3 * a + q.e2) * r2; }
      else { const [go, amp, s] = path === 'sine-stream' ? [.55, .06 * (.25 + turb), Math.sin(2 * a + q.e1)] : [.45, .035 * (.2 + turb), Math.sin(a + q.e1)];
        x = q.x0 + d[0] * k * go + o[0] * amp * s; y = q.y0 + d[1] * k * go + o[1] * amp * s; }
      return [wrap(x, .1), wrap(y, .1)];
    }
    return (ctx, w, h, t, sf) => {
      const {u, c} = at(t); ctx.lineCap = 'round';
      for (const q of items) {
        const phi = fr(u * c + q.po), [x, y] = pos(q, phi);
        const blink = .35 + .65 * Math.pow(.5 + .5 * Math.sin(TAU * phi * pulse + q.e1), 1.8);
        const al = blink * (orbit || !c ? 1 : env(phi)) * L.opacity, px = cfg.particleSize * q.size;
        if (al < .004) continue;
        if (trail > .05 && c) {
          const [tx, ty] = pos(q, fr(phi - .025 * Math.max(.05, trail)));
          if (Math.hypot((x - tx) * w, (y - ty) * h) < w * .25) {
            ctx.globalAlpha = Math.min(1, al * .45 * trail); ctx.strokeStyle = rgba(cols[q.ci], .75); ctx.lineWidth = Math.max(1.2, px * sf * .42);
            ctx.beginPath(); ctx.moveTo(tx * w, ty * h); ctx.lineTo(x * w, y * h); ctx.stroke();
          }
        }
        const ds = px * sf * (2.6 + 3.4 * cfg.glowRadius);
        ctx.globalAlpha = Math.min(1, al); ctx.drawImage(sp[q.ci], x * w - ds / 2, y * h - ds / 2, ds, ds);
      }
    };
  }

  // ---- leaves: drifting down-wind, swaying across their path, turning over as they flutter; the nearest and the
  // furthest out of focus
  const lCache = new Map(), cl = v => Math.max(0, Math.min(255, Math.round(v)));
  function leafSprite(shape, nx, rgb, blur) {
    const k = [shape, nx, rgb, blur].join(); if (lCache.has(k)) return lCache.get(k);
    const s = canvas(128), g = s.getContext('2d'), p = new Path2D(LEAF[shape]), [r0, g0, b0] = rgb;
    g.translate(64, 64); g.scale(1.38 * nx, 1.38);
    const lg = g.createLinearGradient(-36, -36, 36, 36);   // lit from the upper left
    lg.addColorStop(0, `rgb(${cl(r0 + 28)},${cl(g0 + 22)},${cl(b0 + 15)})`); lg.addColorStop(.6, `rgb(${r0},${g0},${b0})`);
    lg.addColorStop(1, `rgb(${cl(r0 - 35)},${cl(g0 - 35)},${cl(b0 - 25)})`);
    g.fillStyle = lg; g.fill(p);
    g.strokeStyle = `rgba(${cl(r0 - 45)},${cl(g0 - 45)},${cl(b0 - 35)},.55)`; g.lineWidth = 1.5; g.stroke(p);
    if (shape === 'fan') { g.beginPath(); g.moveTo(0, 25); g.lineTo(0, 44); g.lineWidth = 2.2; g.stroke(); }   // its stem
    else if (shape !== 'petal') { g.beginPath(); g.moveTo(0, -34); g.lineTo(0, 36); g.lineWidth = 1.6; g.stroke(); }   // the midrib
    let out = s;
    if (blur) { const t = canvas(32), b = canvas(128); t.getContext('2d').drawImage(s, 0, 0, 32, 32); b.getContext('2d').drawImage(t, 0, 0, 128, 128); out = b; }
    lCache.set(k, out); return out;
  }
  function leaves(L, loop, count) {
    const cfg = L.config, {a: dir, d, o} = dirOf(L), at = phaser(L, loop), [shape, nx] = LMAP[cfg.leafShape] || LMAP.willow;
    const cols = [cfg.primaryColor, cfg.secondaryColor].map(c => tone(c, L)), fh = Math.max(1, Math.round(cfg.flutterSpeed));
    const sp = [false, true].map(bl => cols.map(c => leafSprite(shape, nx, c, bl))), wind = cfg.windStrength, sway = cfg.swayAmplitude, db = cfg.depthBlur;
    const items = Array.from({length: count}, (_, i) => { const r = m32(L.seed + i * 6151);
      return {x0: r(), y0: r(), depth: .2 + .8 * r(), po: r(), rot0: r() * TAU, sp: r() * TAU, ci: r() > .5 ? 1 : 0}; });
    return (ctx, w, h, t, sf) => {
      const {u, c} = at(t);
      for (const q of items) {
        const phi = fr(u * c + q.po), a = TAU * phi, k = phi - .5;
        const travel = .65 * (.35 + .65 * wind) * (.5 + .5 * q.depth), amp = .085 * sway * (.4 + .6 * q.depth);
        const off = amp * Math.sin(2 * a + q.sp) + .35 * amp * Math.cos(3 * a + q.rot0);
        const x = wrap(q.x0 + d[0] * k * travel + o[0] * off, .15) * w, y = wrap(q.y0 + d[1] * k * travel + o[1] * off, .15) * h;
        const blurred = db > .15 && (q.depth > 1 - .45 * db || q.depth < .32);
        const al = (c ? env(phi) : 1) * L.opacity * (.55 + .45 * q.depth) * (blurred ? .85 : 1);
        if (al < .004) continue;
        const ds = (cfg.minSize + (cfg.maxSize - cfg.minSize) * q.depth) * sf * 1.45;
        ctx.save(); ctx.globalAlpha = Math.min(1, al); ctx.translate(x, y);
        ctx.rotate(q.rot0 + dir * .5 + .65 * sway * Math.sin(a * fh + q.sp)); ctx.scale(1, .32 + .68 * Math.abs(Math.cos(a * fh + q.rot0)));
        ctx.drawImage(sp[blurred ? 1 : 0][q.ci], -ds / 2, -ds / 2, ds, ds); ctx.restore();
      }
    };
  }

  // ---- a frame: the layers, bottom first, each blended as its preset says. Amount scales how many pieces each layer
  // has; no picture draws more than CAP of them (a phone's battery)
  const MAKE = {gradients, bokeh, particles, leaves}, PER = {bokeh: 120, particles: 250, leaves: 120};
  const want = L => L.type === 'gradients' ? 0 : Math.min(PER[L.type], Math.round((L.type === 'particles' ? Math.max(5, L.config.density) : L.config.count) * P.amount));
  // the pieces and their sprites are built again only when the preset, Brightness (the sprites' colours) or Amount (how
  // many) changes; Speed only moves the clock, so dragging it rebuilds nothing. A new preset or brightness also drops the
  // old sprites, so memory holds one look's
  function prep(p) {
    const key = [p.id, P.bright, P.amount].join('|');
    if (prepped && key === prepKey) return;
    const [id, bright] = prepKey.split('|');
    if (id !== p.id || +bright !== P.bright) { bCache.clear(); pCache.clear(); lCache.clear(); }
    prepKey = key; builds++;
    const n = p.layers.map(want), all = n.reduce((s, v) => s + v, 0), k = all > CAP ? CAP / all : 1;
    pieces = 0;
    prepped = p.layers.filter(L => MAKE[L.type]).map(L => { const c = Math.floor(want(L) * k); pieces += c; return {blend: L.blendMode || 'source-over', fn: MAKE[L.type](L, p.loop, c)}; });
  }
  function draw(ctx, w, h, t) {
    const p = preset(); if (!ctx || !p || !w || !h) return;
    prep(p);
    ctx.save();
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1; ctx.fillStyle = '#060810'; ctx.fillRect(0, 0, w, h);
    const sf = Math.min(w, h) / 1080;
    for (const L of prepped) { ctx.globalCompositeOperation = L.blend; ctx.globalAlpha = 1; L.fn(ctx, w, h, t, sf); }
    ctx.restore();
  }
  function stats() { const p = preset(); if (p) prep(p); return {pieces: p ? pieces : 0, builds}; }

  apply();
  return {LEAF, RANGE, MAX_MINE, list, prefs, set, save, remove, preset, clock, draw, stats,
    get speed() { return P.speed; }, get bright() { return P.bright; }, get amount() { return P.amount; }};
})();
