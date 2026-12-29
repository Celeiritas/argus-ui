// Argus UI - the scene behind every page: sky, Olympus, ground, seasonal trees, live weather (see docs/scene.md).
/* ---------- scene: season from the date, weather from the server (api/sky), trees Zeus can strike ----------
   Preview any look with URL options, e.g.  ?sky=storm&season=fall&night=1   (sky: clear cloudy rain storm snow fog) */
const scene = (() => {
  const SC = $('#scene'), Q = new URLSearchParams(location.search);
  let W = {sky: 'clear', night: false, south: false, wind: 5, precip: 0}, season = 'summer', live = null, liveSky = null;
  const O = {sky: Q.get('sky') || undefined, season: Q.get('season') || undefined, night: Q.has('night') ? Q.get('night') !== '0' : undefined};   // overrides (Olympus controls / URL)
  const seasonOf = (d, south) => { const m = (d.getMonth() + (south ? 6 : 0)) % 12; return m === 11 || m < 2 ? 'winter' : m < 5 ? 'spring' : m < 8 ? 'summer' : 'fall'; };
  // grass tufts (one tile, repeated along the ground)
  const tuft = c => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 96 16'><path d='M2 16 L5 6 L7 16 M12 16 L16 3 L18 16 M22 16 L24 8 L27 16 M34 16 L38 4 L40 16 M47 16 L49 9 L52 16 M58 16 L62 2 L64 16 M70 16 L72 7 L75 16 M82 16 L86 5 L88 16 M91 16 L93 9 L95 16' fill='${c}'/></svg>`)}")`;
  // ---- trees: five kinds (cherry, oak, pine, birch, willow), each in three tones of its own (shade, mid, light; the light
  // comes from the upper left). Spring: cherries in blossom and fresh greens; summer greens; fall reds and golds; winter bare
  // branches under snow, the pine keeps its needles. Each tree has its own seeded random, so it looks the same on every
  // visit and resize. data-top: where its crown (in winter its top branch) starts in the 120×162 drawing, for the owls.
  const rnd = (seed => () => (seed = (seed * 16807) % 2147483647) / 2147483647)(7);   // the stars
  const KINDS = ['cherry', 'oak', 'pine', 'birch', 'willow', 'cherry', 'birch', 'oak', 'pine', 'cherry'], SNOW = '#E6ECF1';
  const TP = {   // [shade, mid, light] per kind and season (winter: bare, or the pine's summer needles)
    oak:    {summer: ['#1b4a31', '#2a6644', '#3f8a58'], fall: ['#7a2f1f', '#b4532a', '#d98b35'], spring: ['#2a6a40', '#3f8a52', '#7cbf6a']},
    cherry: {summer: ['#1f5234', '#2f6f45', '#4a9160'], fall: ['#8c2a22', '#c2442c', '#e27a3c'], spring: ['#d9849f', '#f2adc3', '#fcd9e4']},
    birch:  {summer: ['#2c5a2e', '#4a8040', '#7aa856'], fall: ['#a8771d', '#d9a62b', '#f2cd5c'], spring: ['#4f8a3a', '#79b04f', '#b5d67a']},
    pine:   {summer: ['#0f3326', '#1a4d36', '#2b6a4a']},
    willow: {summer: ['#3b6a2c', '#5b8a3a', '#8cb35a'], fall: ['#9a8a2a', '#c9b240', '#e8d670'], spring: ['#5f8f36', '#86b54c', '#b9d878']}
  };
  const BARK = {oak: '#6b4a2f', cherry: '#5a3a32', birch: '#e9e5db', pine: '#5b4030', willow: '#6a5238'};
  const f1 = v => +(+v).toFixed(1);
  const C = (x, y, r, f, o = '') => `<circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(r)}" fill="${f}"${o}/>`;
  const E = (x, y, rx, ry, f, o = '') => `<ellipse cx="${f1(x)}" cy="${f1(y)}" rx="${f1(rx)}" ry="${f1(ry)}" fill="${f}"${o}/>`;
  const F = (d, f, o = '') => `<path d="${d}" fill="${f}"${o}/>`;
  const L = (d, c, w, o = '') => `<path d="${d}" stroke="${c}" stroke-width="${w}" fill="none" stroke-linecap="round"${o}/>`;
  const qp = (a, c, b, t) => a + 2 * (c - a) * t + (a - 2 * c + b) * t * t;   // a point on a quadratic curve
  function treeSVG(kind, season, r) {
    const winter = season === 'winter', [sh, md, li] = TP[kind][season] || TP[kind].summer, bark = BARK[kind];
    const j = (v, a) => v + (r() - .5) * 2 * a, SH = ' opacity=".28"';
    const blobs = (list, f, a = 3) => list.map(([x, y, rr]) => C(j(x, a), j(y, a), rr, f)).join('');
    const within = (list, n, f, r0, r1, o = '') => Array.from({length: n}, () => { const [x, y, rr] = list[Math.floor(r() * list.length)], a = r() * 6.283, d = r() * rr * .8;
      return C(x + Math.cos(a) * d, y + Math.sin(a) * d, r0 + r() * (r1 - r0), f, o); }).join('');
    // clumps with a lit rim on their upper left: each in the light tone, then again in the mid tone nudged down-right
    const lit = (list, m, l) => list.map(([x, y, R]) => C(x, y, R, l)).join('') + list.map(([x, y, R]) => C(x + R * .16, y + R * .16, R * .93, m)).join('');
    const limbs = (list, c = bark) => list.map(([d, w]) => L(d, c, w)).join('');
    const snowOn = list => `<g class="snowcap" transform="translate(0 -1.6)" opacity=".92">${list.map(([d, w]) => L(d, SNOW, f1(w * .55))).join('')}</g>`;
    // falling leaves or petals (CSS .leaf); they drift right, like the daytime leaves on the weather canvas
    const drops = (n, cols, rx, ry, x0, x1, y0, y1) => Array.from({length: n}, (_, i) => `<ellipse class="leaf" cx="${f1(x0 + r() * (x1 - x0))}" cy="${f1(y0 + r() * (y1 - y0))}" rx="${rx}" ry="${ry}" fill="${cols[i % cols.length]}" style="--fd:${f1(7 + r() * 6)}s;--fdl:${f1(r() * 8)}s;--fx:${Math.round(10 + r() * 40)}px"/>`).join('');
    let wood = '', crown = '', after = '', top = 20;
    if (kind === 'oak') {                       // a broad round crown of big clumps
      const br = [['M58 116 Q46 100 34 88', 5], ['M62 110 Q74 94 88 82', 5], ['M60 106 L60 70', 5]];
      const tw = [['M60 82 Q50 68 44 56', 3], ['M60 76 Q70 64 78 54', 3], ['M34 88 Q26 82 22 74', 2.5], ['M88 82 Q96 76 100 68', 2.5]];
      wood = F('M53 160 Q56 132 56 104 L64 104 Q64 132 67 160 Z', bark) + F('M60 160 Q60.5 132 60.5 104 L64 104 Q64 132 67 160 Z', '#000', SH) + limbs(winter ? br.concat(tw) : br);
      if (winter) { after = snowOn([br[0], br[1], ...tw]); top = 52; }
      else {
        const mid = [[58, 56, 28], [36, 70, 20], [82, 64, 22], [48, 40, 18], [72, 38, 19]].map(([x, y, R]) => [j(x, 3), j(y, 3), R]);
        crown = blobs([[64, 64, 30], [40, 78, 22], [86, 74, 22], [56, 92, 18], [76, 90, 18]], sh) + lit(mid, md, li)
          + within(mid, 6, sh, 1.5, 2.5, ' opacity=".4"') + within(mid, 5, li, 1.8, 2.8, ' opacity=".55"');
        if (season === 'fall') after = drops(4, [sh, md, li], 3, 1.8, 36, 84, 60, 84);
      }
    } else if (kind === 'cherry') {             // spreading limbs, a wide flat cloud of a crown; pink in spring
      const br = [['M59 124 Q44 108 26 92', 5], ['M62 122 Q78 104 98 88', 5], ['M60 122 Q58 96 62 66', 4], ['M45 108 Q40 92 44 78', 3], ['M80 104 Q86 90 82 76', 3], ['M26 92 Q18 86 14 78', 2], ['M98 88 Q106 84 110 76', 2]];
      wood = F('M55 160 Q57 140 58 122 L63 122 Q63 140 66 160 Z', bark) + F('M60.5 160 Q60.5 140 60.5 122 L63 122 Q63 140 66 160 Z', '#000', SH) + limbs(br)
        + L('M57 150 h5 M58 140 h4 M58 132 h4', '#8a6a60', 1.2);   // the cherry's banded bark
      if (winter) { after = snowOn([br[0], br[1], br[5], br[6]]); top = 66; }
      else {
        const mid = [[24, 76, 12], [38, 72, 14], [50, 80, 10], [82, 70, 13], [96, 68, 12], [104, 78, 9], [48, 44, 15], [64, 36, 16], [76, 46, 13]];
        crown = E(32, 84, 24, 13, sh) + E(90, 80, 24, 13, sh) + E(60, 52, 30, 18, sh) + blobs(mid, md, 2) + blobs([[20, 70, 5], [36, 64, 6], [60, 28, 7], [80, 60, 5], [94, 60, 5], [46, 38, 6]], li, 2);
        if (season === 'spring') { crown += within(mid, 16, '#fff0f4', 1.6, 2.6) + within(mid, 6, '#c9607f', .7, 1); after = drops(5, ['#f7c3d3', '#fbd9e3'], 2.6, 1.6, 22, 100, 50, 88); }
        else if (season === 'fall') after = drops(4, [sh, md, li], 3, 1.8, 22, 100, 60, 88);
      }
    } else if (kind === 'birch') {              // a thin white trunk with dark marks, small airy clumps
      const br = [['M60 96 Q48 84 40 70', 2.4], ['M60 84 Q72 72 80 58', 2.4], ['M60 70 Q54 56 50 44', 2], ['M61 62 Q66 46 70 34', 2]];
      const tw = [['M40 70 Q33 66 30 58', 1.3], ['M80 58 Q87 54 90 46', 1.3], ['M50 44 Q46 38 46 30', 1.2], ['M48 80 Q42 78 38 82', 1.1], ['M72 70 Q78 70 82 74', 1.1]];
      wood = F('M57 160 Q58 120 59 60 L62 60 Q62 120 63 160 Z', bark) + F('M60.4 160 Q60.6 120 60.6 60 L62 60 Q62 120 63 160 Z', '#8a8478', ' opacity=".35"')
        + L('M58 150 h3 M59 138 h2.5 M58.5 126 h2 M59.6 112 h2 M58.8 98 h2.4 M59.4 86 h1.8 M59.4 74 h2', '#3b3633', 1.4) + limbs(winter ? br.concat(tw) : br, '#a9a49a');
      if (winter) { after = snowOn([br[0], br[1], tw[0], tw[1], tw[3], tw[4]]); top = 40; }
      else {
        const mid = [[46, 92, 9], [66, 86, 10], [42, 72, 10], [70, 66, 10], [50, 52, 10], [64, 44, 10], [56, 28, 9], [78, 84, 7], [38, 84, 7]];
        crown = blobs([[50, 96, 11], [70, 92, 11], [46, 76, 12], [74, 72, 12], [54, 56, 12], [68, 50, 11], [60, 34, 11]], sh, 2) + blobs(mid, md, 2)
          + blobs([[42, 88, 4], [62, 80, 4], [38, 68, 4], [66, 60, 4], [46, 48, 4], [60, 40, 4], [52, 24, 4]], li, 1.5);
        top = 18;
        if (season === 'spring') crown += L(Array.from({length: 8}, () => { const [x, y] = mid[Math.floor(r() * mid.length)]; return `M${f1(j(x, 5))} ${f1(j(y, 4))} q1 3 0 6`; }).join(' '), '#c9c46a', 1.6);
        else if (season === 'fall') after = drops(4, [sh, md, li], 2.4, 1.6, 40, 80, 40, 90);
      }
    } else if (kind === 'pine') {               // four tiers of boughs with jagged hems; evergreen, snow on the tips in winter
      wood = F('M57 160 L58 120 L62 120 L63 160 Z', bark) + F('M60 160 L60 120 L62 120 L63 160 Z', '#000', SH);
      top = 12;
      const pts = p => p.map(([x, y]) => `${f1(x)} ${f1(y)}`).join(' L');
      for (const [ay, by, hw] of [[64, 132, 45], [42, 104, 36], [22, 76, 27], [6, 50, 17]]) {   // bottom tier first
        const hem = Array.from({length: 7}, (_, k) => [60 + hw - k * hw / 3, k % 2 ? by - 5 : by]);
        crown += F(`M60 ${ay} L${pts(hem)} Z`, md) + F(`M60 ${ay} L${pts(hem.slice(0, 4))} Z`, sh)
          + F(`M59 ${ay + 4} L${f1(60 - hw + 5)} ${by - 4} L${f1(60 - hw * .55)} ${by - 6} Z`, li, ' opacity=".8"');
        // spring: short pale new shoots at the bough tips
        if (season === 'spring') crown += L(hem.filter((_, k) => !(k % 2)).map(([x, y]) => `M${f1(x + (x > 60 ? -3 : x < 60 ? 3 : 0))} ${by - 2} l0 -4`).join(' '), '#9ad67f', 1.6);
        if (winter) {   // a band of snow resting along each tier's hem, its top edge in soft drifts; a cap on the very top
          const f = 1 - 7 / (by - ay), xl = 60 - hw * f, xr = 60 + hw * f, yt = by - 7;
          let d = `M${60 + hw} ${by} L${pts(hem.slice(1))} L${f1(xl)} ${yt}`;
          for (let s = 0; s < 6; s++) { const x0 = xl + (xr - xl) * s / 6, x1 = xl + (xr - xl) * (s + 1) / 6; d += ` Q${f1((x0 + x1) / 2)} ${yt - 3} ${f1(x1)} ${yt}`; }
          crown += `<g class="snowcap">${F(d + ' Z', SNOW, ' opacity=".92"')}${ay === 6 ? F('M60 6 L65 18 L62 16 L60 19 L57 16 L55 18 Z', SNOW) : ''}</g>`;
        }
      }
    } else {                                    // willow: an arching dome and long strands that hang to the ground
      const br = [['M60 84 Q40 60 26 70', 4], ['M62 82 Q82 58 96 68', 4], ['M61 82 Q60 56 60 40', 3.5]];
      // the centre limb only carries the summer dome: bare, it would poke up through the arches like a lamp post
      wood = F('M55 160 Q58 136 57 112 Q56 96 60 80 L64 80 Q62 98 63 112 Q64 136 67 160 Z', bark) + F('M61 160 Q61 136 60.5 112 Q60 96 62 80 L64 80 Q62 98 63 112 Q64 136 67 160 Z', '#000', SH) + limbs(winter ? br.slice(0, 2) : br);
      const strands = n => Array.from({length: n}, () => { const x = 22 + r() * 76, y0 = 44 + r() * 12, y1 = 104 + r() * 32, dx = 3 + r() * 7;
        return `M${f1(x)} ${f1(y0)} Q${f1(x + dx * .2)} ${f1((y0 + y1) / 2)} ${f1(x + dx)} ${f1(y1)}`; }).join(' ');
      if (winter) {                             // bare golden twigs hanging from the two arches
        wood += L(Array.from({length: 10}, (_, k) => { const [a, c, b] = k % 2 ? [[60, 84], [40, 60], [26, 70]] : [[62, 82], [82, 58], [96, 68]], t = .3 + .14 * (k >> 1);
          const x = qp(a[0], c[0], b[0], t), y = qp(a[1], c[1], b[1], t), y1 = y + 42 + r() * 30; return `M${f1(x)} ${f1(y)} Q${f1(x + 1)} ${f1((y + y1) / 2)} ${f1(x + 4)} ${f1(y1)}`; }).join(' '), '#9a7a3a', 1.2);
        after = snowOn([br[0], br[1]]); top = 62;   // an owl lands on the arches
      } else {
        // the dome: a row of soft clumps along the arches (lit rims), strands hanging behind and in front
        crown = L(strands(8), sh, 3.2) + blobs([[30, 56, 13], [46, 46, 17], [66, 42, 18], [86, 52, 14], [60, 56, 16]], sh, 2)
          + lit([[34, 52, 11], [50, 42, 15], [68, 38, 15], [84, 48, 11]].map(([x, y, R]) => [j(x, 2), j(y, 2), R]), md, li) + L(strands(8), md, 3.2) + L(strands(6), li, 1.4);
        top = 26;
        if (season === 'fall') after = drops(4, [md, li], 3.4, 1.2, 26, 94, 70, 110);
      }
    }
    const ground = winter ? E(60, 160, 30, 4, SNOW, ' opacity=".75"') : E(60, 160, 30, 3.5, '#0b1a12', ' opacity=".35"');
    return {svg: `<svg viewBox="0 0 120 162">${winter ? '' : ground}<g class="wood">${wood}</g><g class="crown">${crown}</g>${after}${winter ? ground : ''}</svg>`, top};
  }
  function plant(fresh) {
    const w = innerWidth, keep = fresh ? {} : Object.fromEntries($$('.tree').map(t => [t.dataset.tree, ['struck', 'statue'].filter(k => t.classList.contains(k))]));
    const spots = onOlympus ? (w < 768 ? [.07, .3, .7, .93] : [.03, .09, .16, .24, .32, .68, .76, .84, .91, .97]) : w < 768 ? [.08, .92] : w < 1600 ? [.05, .15, .85, .95] : [.04, .12, .21, .79, .88, .96];
    $('#trees').innerHTML = spots.map((x, i) => { const h = 130 + ((i * 37) % 4) * 18 + (w < 768 ? -30 : 0), kind = KINDS[i % KINDS.length], t = treeSVG(kind, season, m32(97 + i * 131));
      return `<div class="tree" data-tree="${i}" data-kind="${kind}" data-top="${t.top}" style="left:${x * 100}%;width:${h * .74}px"><div class="sway" style="--sway:${6 + i % 3}s;--lean:${(.6 + W.wind / 25).toFixed(2)}deg">${t.svg}</div></div>`; }).join('');
    $$('.tree').forEach(t => (keep[t.dataset.tree] || []).forEach(k => t.classList.add(k)));
  }
  // ---- stars for clear nights
  $('#stars').innerHTML = Array.from({length: 70}, () => `<circle cx="${rnd() * 1000}" cy="${rnd() * 560}" r="${(.6 + rnd() * 1.2).toFixed(1)}" fill="#E6ECF1" opacity="${(.3 + rnd() * .6).toFixed(2)}"/>`).join('');
  // ---- Lumina Loop optical canopy engine: 240p bilinear volumetric light shafts + cached matte screen bokeh + dew motes
  const lv = $('#lumina'), lx = lv ? lv.getContext('2d') : null;
  const lBuf = document.createElement('canvas'), lgx = lBuf.getContext('2d'), bCache = new Map();
  const lrng = m32(4209);
  const bokehItems = Array.from({length: 13}, (_, i) => ({
    x: .08 + lrng() * .84, y: .08 + lrng() * .78, r: 68 + lrng() * 140,
    ax: .03 + lrng() * .06, ay: .025 + lrng() * .05, p0: lrng() * 6.283, p1: lrng() * 6.283,
    ci: i % 4, a: (.14 + lrng() * .16) / 2   // half as strong as the laptop's first cut: soft glows, not smudges (4.70.0 review)
  }));
  const moteItems = Array.from({length: 18}, () => ({
    x: lrng(), y: lrng() * .88, r: 1.1 + lrng() * 1.7,
    ax: .018 + lrng() * .035, ay: .02 + lrng() * .04, p0: lrng() * 6.283, p1: lrng() * 6.283, a: .16 + lrng() * .26
  }));
  // Settings > Wallpaper's Amount (up to 200 %, 4.72.0) draws more of them: a second set from its own seed, so at 100 % the
  // picture is the one 4.71.0 showed
  const lrng2 = m32(4210);
  for (let j = 0; j < 13; j++) bokehItems.push({x: .08 + lrng2() * .84, y: .08 + lrng2() * .78, r: 68 + lrng2() * 140,
    ax: .03 + lrng2() * .06, ay: .025 + lrng2() * .05, p0: lrng2() * 6.283, p1: lrng2() * 6.283, ci: (13 + j) % 4, a: (.14 + lrng2() * .16) / 2});
  for (let j = 0; j < 18; j++) moteItems.push({x: lrng2(), y: lrng2() * .88, r: 1.1 + lrng2() * 1.7,
    ax: .018 + lrng2() * .035, ay: .02 + lrng2() * .04, p0: lrng2() * 6.283, p1: lrng2() * 6.283, a: .16 + lrng2() * .26});
  // the light's motion (4.71.0, Dax: livelier, on every page, battery-aware). Each beam, glow and mote keeps its own slow
  // period, so the picture never visibly repeats. Beams sway and breathe (at their peak no brighter than the laptop's first
  // cut), glows wander further, motes rise. A beam: x where it stands (share of the width), w its half width (share of the
  // longer side), sway how far it swings, per seconds per swing, k its strength. Where they stand stays at least .12 of the
  // width apart (.49-.75, .15-.37, .87-.95), and all three lean by one shared angle (drawLumina), so their centres keep that
  // gap at every height: two bright cores never stack up behind the header's words
  const BEAMS = [{x: .62, w: .28, sway: .13, per: 23, ph: 0, k: 1}, {x: .26, w: .19, sway: .11, per: 31, ph: 1.8, k: 1}, {x: .91, w: .11, sway: .04, per: 17, ph: 3.9, k: .6}];
  for (const q of bokehItems) { q.ax *= 1.8; q.ay *= 1.8; q.per = 26 + q.p0 / 6.283 * 22; }   // 26-48 s per wander
  for (const m of moteItems) { m.rise = .006 + m.p1 / 6.283 * .012; m.per = 9 + m.p0 / 6.283 * 8; }   // 55-170 s to climb the screen
  // the light's colours per mood; the sky under it comes from the CSS (lumSky)
  const LTHEMES = {
    night: {shaft: 'rgba(19,78,74,0.34)', core: 'rgba(52,211,153,0.20)', deg: 26, bokeh: [[20, 83, 74], [15, 118, 110], [56, 189, 248], [212, 180, 117]], mote: 'rgba(167,243,208,'},
    wet:   {shaft: 'rgba(30,64,96,0.36)', core: 'rgba(94,234,212,0.18)', deg: 21, bokeh: [[30, 58, 95], [21, 94, 117], [45, 212, 191], [147, 197, 253]], mote: 'rgba(186,230,253,'},
    frost: {shaft: 'rgba(56,92,118,0.30)', core: 'rgba(186,230,253,0.18)', deg: 28, bokeh: [[30, 58, 76], [51, 92, 117], [125, 211, 252], [226, 232, 240]], mote: 'rgba(226,232,240,'},
    // by day no motes (they read as stars): the season's leaves drift on the weather canvas instead (drawLeaves, 4.70.0 review round 3)
    day:   {shaft: 'rgba(64,128,168,0.30)', core: 'rgba(246,212,140,0.20)', deg: 31, bokeh: [[64, 128, 168], [13, 148, 136], [125, 211, 252], [243, 206, 122]], mote: 'rgba(246,222,170,', motes: 0}
  };
  let lumSky = null;   // [--sky1, --sky2] of the sky Lumina paints over; apply() clears it when the weather changes
  function bokehSprite(rgb) {
    const k = rgb.join(','); if (bCache.has(k)) return bCache.get(k);
    const s = document.createElement('canvas'); s.width = s.height = 192;
    const sc = s.getContext('2d'), g = sc.createRadialGradient(96, 96, 0, 96, 96, 94);
    // a smooth, roughly Gaussian falloff: no visible edge or ring
    g.addColorStop(0, `rgba(${k},0.42)`); g.addColorStop(.3, `rgba(${k},0.30)`); g.addColorStop(.55, `rgba(${k},0.14)`);
    g.addColorStop(.78, `rgba(${k},0.04)`); g.addColorStop(1, `rgba(${k},0)`);
    sc.fillStyle = g; sc.beginPath(); sc.arc(96, 96, 94, 0, 6.2832); sc.fill();
    bCache.set(k, s); return s;
  }
  function luminaTheme() {
    if (W.sky === 'rain' || W.sky === 'storm') return LTHEMES.wet;
    if (W.sky === 'snow' || W.sky === 'fog') return LTHEMES.frost;
    return W.night ? LTHEMES.night : LTHEMES.day;
  }
  function drawLumina(tSec) {
    if (!lx || !lgx || !innerWidth || !innerHeight) return;
    const th = luminaTheme(), w = innerWidth, h = innerHeight;
    const bw = 240, bh = Math.max(135, Math.round(bw * h / w));
    if (lBuf.width !== bw || lBuf.height !== bh) { lBuf.width = bw; lBuf.height = bh; }
    // the base is the CSS sky (--sky1 at the top, --sky2 from 72 % down: scene.css), so day and night, and each weather,
    // look the same with and without Lumina; read once per apply()
    if (!lumSky) { const cs = getComputedStyle(SC); lumSky = [cs.getPropertyValue('--sky1').trim() || '#050d14', cs.getPropertyValue('--sky2').trim() || '#0d2230']; }
    const dg = lgx.createLinearGradient(0, 0, 0, bh);
    dg.addColorStop(0, lumSky[0]); dg.addColorStop(.72, lumSky[1]); dg.addColorStop(1, lumSky[1]);
    lgx.globalCompositeOperation = 'source-over'; lgx.globalAlpha = 1;
    lgx.fillStyle = dg; lgx.fillRect(0, 0, bw, bh);
    // one lean for every beam, rocking slowly: beams that each leaned their own way met near the top (4.71.0 review)
    const md = Math.max(bw, bh), tilt = th.deg * Math.PI / 180 + Math.sin(6.2832 * tSec / 37) * .07;
    BEAMS.forEach(b => {
      const a = 6.2832 * tSec / b.per + b.ph;
      lgx.save(); lgx.globalCompositeOperation = 'screen';
      lgx.translate(bw * (b.x + Math.sin(a) * b.sway), bh * .46);
      lgx.rotate(tilt);
      // width a share of the screen's width, length from its longer side: on a phone held upright, shafts as wide as the
      // screen is tall washed over the line under the title (4.71.0 CI: 4.34:1 on a clear day at 375 px)
      const hw = bw * b.w, hh = md * .98;
      const tg = lgx.createLinearGradient(-hw, 0, hw, 0);
      tg.addColorStop(0, 'rgba(0,0,0,0)'); tg.addColorStop(.28, th.shaft);
      tg.addColorStop(.5, th.core); tg.addColorStop(.72, th.shaft); tg.addColorStop(1, 'rgba(0,0,0,0)');
      lgx.globalAlpha = Math.min(1, b.k * (.62 + .28 * Math.sin(a * 1.3 + b.ph * 2)) * wallpaper.bright);   // breathes between .34 and .9 (× Brightness)
      lgx.fillStyle = tg; lgx.fillRect(-hw, -hh, hw * 2, hh * 2);
      lgx.restore();
    });
    lx.save();
    lx.globalCompositeOperation = 'source-over'; lx.globalAlpha = 1;
    lx.imageSmoothingEnabled = true;
    lx.drawImage(lBuf, 0, 0, w, h);
    const sf = Math.max(.55, Math.min(1.25, Math.min(w, h) / 900));
    lx.globalCompositeOperation = 'screen';
    for (const q of bokehItems.slice(0, Math.round(13 * wallpaper.amount))) {   // 13 at Amount 100 %
      const sp = bokehSprite(th.bokeh[q.ci]), a = 6.2832 * tSec / q.per;
      const px = (q.x + Math.cos(a + q.p0) * q.ax) * w, py = (q.y + Math.sin(a * .8 + q.p1) * q.ay) * h;
      const rr = q.r * sf * (.88 + .12 * Math.sin(a * 1.7 + q.p0));
      lx.globalAlpha = Math.min(1, q.a * (.6 + .4 * Math.cos(a * 1.3 + q.p1)) * wallpaper.bright);   // swells and fades; at its peak as strong as before
      lx.drawImage(sp, px - rr, py - rr, rr * 2, rr * 2);
    }
    for (const m of moteItems.slice(0, th.motes ?? Math.round(18 * wallpaper.amount))) {   // how many motes this mood shows (18 at Amount 100 %)
      const a = 6.2832 * tSec / m.per, fr = ((m.y - tSec * m.rise) % 1 + 1) % 1;   // fr: how far down the screen; it rises and wraps
      const env = ss(Math.min(1, fr / .1)) * ss(Math.min(1, (1 - fr) / .1));   // fades in at the bottom, out at the top
      const px = (m.x + Math.sin(a + m.p0) * m.ax) * w, py = (.02 + .9 * fr) * h;
      const al = Math.min(1, m.a * env * (.55 + .45 * Math.sin(a * 2.3 + m.p0)) * wallpaper.bright);
      if (al < .005) continue;
      lx.globalAlpha = 1; lx.fillStyle = th.mote + al.toFixed(3) + ')';
      lx.beginPath(); lx.arc(px, py, m.r * sf, 0, 6.2832); lx.fill();
    }
    lx.restore();
  }
  // ---- weather canvas: rain streaks / snowflakes; storms flash behind Olympus
  const cv = $('#wx'), cx = cv.getContext('2d'); let parts = [], raf = 0, tick = 0, last = 0, lastLum = -99, flashT = 0;
  // ---- daytime leaves on the weather canvas (in place of motes): the season's own leaves drift down-wind on a 24 s loop,
  // each swaying and turning as it goes, a little bigger and stronger the nearer it is. Spring: cherry petals; summer: a few
  // green leaves; fall: maple, oak and plain leaves in reds and golds; winter: none. Only on Olympus and Watch (Watch: the
  // lower half only and at 60 %, like its land), only by day; still with reduced motion, like Lumina.
  // The leaf shapes live in wallpaper.js (wallpaper.LEAF), which draws them for the wallpapers too. A wallpaper with its own
  // leaves gets none of these.
  const LSEASON = {
    spring: {shapes: ['petal'], cols: [[246, 193, 209], [242, 167, 191], [251, 217, 227], [233, 138, 169]], n: 16, s0: 10, s1: 20, cyc: 2, op: .6},
    summer: {shapes: ['ovate'], cols: [[52, 122, 85], [40, 102, 70], [90, 150, 90]], n: 7, s0: 14, s1: 24, cyc: 1, op: .45},
    fall:   {shapes: ['maple', 'oak', 'ovate'], cols: [[196, 68, 44], [214, 120, 46], [217, 166, 43], [158, 61, 43]], n: 14, s0: 16, s1: 30, cyc: 1, op: .55}
  };
  const leafItems = Array.from({length: 16}, (_, i) => { const r = m32(7001 + i * 6151); return {x: r(), y: r(), depth: .2 + .8 * r(), ph: r(), rot: r() * 6.283, sw: r() * 6.283, cm: r(), sz: r()}; });
  const leafCache = new Map(), cl = v => Math.max(0, Math.min(255, Math.round(v)));
  function leafSprite(shape, rgb) {   // lit from the upper left: light at the top-left tip, the base colour, a darker lower right
    const k = shape + rgb; if (leafCache.has(k)) return leafCache.get(k);
    const s = document.createElement('canvas'); s.width = s.height = 96;
    const g = s.getContext('2d'), p = new Path2D(wallpaper.LEAF[shape]), [r0, g0, b0] = rgb;
    g.translate(48, 48);
    const lg = g.createLinearGradient(-30, -30, 30, 30);
    lg.addColorStop(0, `rgb(${cl(r0 + 28)},${cl(g0 + 22)},${cl(b0 + 15)})`); lg.addColorStop(.6, `rgb(${r0},${g0},${b0})`); lg.addColorStop(1, `rgb(${cl(r0 - 35)},${cl(g0 - 35)},${cl(b0 - 25)})`);
    g.fillStyle = lg; g.fill(p);
    g.strokeStyle = `rgba(${cl(r0 - 60)},${cl(g0 - 60)},${cl(b0 - 45)},.5)`; g.lineWidth = 1.5; g.stroke(p);
    if (shape !== 'petal') { g.beginPath(); g.moveTo(0, -34); g.lineTo(0, 36); g.lineWidth = 1.6; g.stroke(); }   // the midrib
    leafCache.set(k, s); return s;
  }
  const ss = t => t * t * (3 - 2 * t), clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const edge = v => ss(clamp((v - .04) / .06, 0, 1)) * ss(clamp((.96 - v) / .06, 0, 1));   // fade out near each side
  function drawLeaves(tSec) {
    const L = LSEASON[season];
    if (!L || luminaTheme() !== LTHEMES.day || !(onOlympus || !side) || wallpaper.preset()?.hasLeaves) return;
    const w = innerWidth, h = innerHeight, wind = clamp(W.wind / 25, .2, 1), dir = 36 * Math.PI / 180, sway = .5;
    const loop = (tSec % 24) / 24, sf = clamp(Math.min(w, h) / 900, .7, 1.2), yt = onOlympus ? .22 : .45, fade = onOlympus ? 1 : .6;
    for (let i = 0; i < L.n; i++) {
      const q = leafItems[i], lp = ((loop * L.cyc + q.ph) % 1 + 1) % 1, a = 2 * Math.PI * lp, c = lp - .5;
      const travel = .65 * (.35 + .65 * wind) * (.5 + .5 * q.depth), sa = .085 * sway * (.4 + .6 * q.depth);
      const so = sa * Math.sin(2 * a + q.sw) + sa * .35 * Math.cos(3 * a + q.rot);   // the side-to-side sway across the path
      const x = (((q.x + Math.cos(dir) * c * travel + Math.cos(dir + Math.PI / 2) * so) % 1) + 1) % 1;
      const y = (((q.y + Math.sin(dir) * c * travel + Math.sin(dir + Math.PI / 2) * so) % 1) + 1) % 1;
      const rot = q.rot + dir * .5 + .65 * sway * Math.sin(a + q.sw), fy = .32 + .68 * Math.abs(Math.cos(a + q.rot));   // fy: the leaf turning over
      const env = ss(Math.min(1, lp / .12)) * ss(Math.min(1, (1 - lp) / .12));
      const al = env * edge(x) * edge(y) * L.op * (.55 + .45 * q.depth) * fade;
      if (al < .01) continue;
      const sp = leafSprite(L.shapes[i % L.shapes.length], L.cols[Math.floor(q.cm * L.cols.length)]), ds = (L.s0 + (L.s1 - L.s0) * q.sz) * sf * 1.45;
      cx.save(); cx.globalAlpha = al; cx.translate(x * w, (yt + (1 - yt) * y) * h); cx.rotate(rot); cx.scale(1, fy);
      cx.drawImage(sp, -ds / 2, -ds / 2, ds, ds); cx.restore();
    }
  }
  function size() {
    const d = Math.min(2, devicePixelRatio || 1);
    cv.width = innerWidth * d; cv.height = innerHeight * d; cx.setTransform(d, 0, 0, d, 0, 0);
    // Lumina at one canvas pixel per CSS pixel: soft light gains nothing from more, and a phone draws a quarter as many
    if (lv && lx) { const ld = Math.min(1, devicePixelRatio || 1); lv.width = innerWidth * ld; lv.height = innerHeight * ld; lx.setTransform(ld, 0, 0, ld, 0, 0); }
  }
  function seed() {
    const area = innerWidth * innerHeight, wet = W.sky === 'rain' || W.sky === 'storm', heavy = W.sky === 'storm' || W.precip > 2;
    const n = W.sky === 'snow' ? area / 9000 : wet ? area / (heavy ? 2600 : 5200) : 0;
    parts = Array.from({length: Math.min(900, n | 0)}, () => ({x: Math.random() * innerWidth, y: Math.random() * innerHeight, z: .4 + Math.random() * .6, p: Math.random() * 6.28}));
  }
  // The background on #lumina: the owner's wallpaper (wallpaper.js) or, with 'weather' picked, today's Lumina. Both run on
  // wallpaper.clock, which follows the Speed slider; Lumina's own periods are twice its seconds (4.72.0, the owner: "boring and slow")
  function draw(dt, tSec) {
    const fixed = tSec == null; if (fixed) tSec = 8.4;   // draw(0): one still frame (reduced motion, a slow screen, a resize)
    const lum = fixed || tSec - lastLum >= .028;         // the background and the leaves: about 30 frames a second (loop() paces them)
    let k = 0;
    if (lum) { lastLum = tSec; k = wallpaper.clock(tSec, fixed);
      if (wallpaper.preset()) wallpaper.draw(lx, innerWidth, innerHeight, k); else drawLumina(k * 2); }
    if (!parts.length) { if (lum) { cx.clearRect(0, 0, innerWidth, innerHeight); drawLeaves(k); } return; }
    cx.clearRect(0, 0, innerWidth, innerHeight);
    const snow = W.sky === 'snow', slant = Math.min(.5, W.wind / 60);
    cx.strokeStyle = 'rgba(167,182,196,.32)'; cx.fillStyle = 'rgba(230,236,241,.75)'; cx.lineWidth = 1;
    if (!snow) cx.beginPath();
    for (const q of parts) {
      if (snow) { q.y += (18 + 30 * q.z) * dt; q.p += dt; q.x += Math.sin(q.p) * 12 * dt + slant * 20 * dt; cx.globalAlpha = q.z; cx.beginPath(); cx.arc(q.x, q.y, 1 + q.z * 1.6, 0, 6.28); cx.fill(); }
      else { const v = (520 + 380 * q.z) * dt; q.y += v; q.x += v * slant; const l = 10 + 10 * q.z; cx.moveTo(q.x, q.y); cx.lineTo(q.x - l * slant, q.y - l); }
      if (q.y > innerHeight) { q.y = -10; q.x = Math.random() * innerWidth; } if (q.x > innerWidth + 20) q.x = -20;
    }
    if (!snow) cx.stroke(); cx.globalAlpha = 1;
  }
  // Rain and snow need every frame; the background alone sleeps until its next frame is due (about 30 a second, 4.72.0)
  // instead of waking the page 60 times a second. A hidden tab draws nothing: its animation frames wait until it is shown again.
  function loop(t) {
    raf = 0;
    if (still()) return motion();         // reduced motion or a slow screen came on, and no change event said so
    const dt = Math.min(.05, (t - last) / 1000 || 0); last = t;
    if (!document.hidden) draw(dt, t / 1000);
    if (W.sky === 'storm' && t > flashT) { flashT = t + 5000 + Math.random() * 9000; stormFlash(); }
    if (parts.length) raf = requestAnimationFrame(loop);
    // the sleep counts the frame just drawn and the ~4 ms a browser takes to hand over the next animation frame
    else tick = setTimeout(() => { tick = 0; raf = requestAnimationFrame(loop); }, Math.max(0, 1000 / 30 - 4 - (performance.now() - t)));
  }
  // Reduced motion, or a screen that says it updates slowly (e-ink): one still frame of Lumina + weather. Either can change
  // while the page is open (a system setting, a tablet's display mode). The scene follows at once when the browser sends a
  // change event, and within a second when it doesn't (CI's Chromium sent none for Playwright's emulateMedia, run
  // 46663346014): the loop looks before each frame, and the still frame looks again once a second, drawing nothing.
  // In e-ink mode (eink.js) the scene is hidden, so not even that one frame is drawn until the mode is off again.
  const SLOW = matchMedia('(update: slow)'), still = () => RM.matches || SLOW.matches;
  // A plugin can cover the whole scene. Stop scheduling frames, including the
  // still-frame timer. ResizeObserver also sees display:none and its reversal
  // when the owner opens and closes the wallpaper editor.
  const visibleScene = () => !eink.on() && (!plugin || SC.getClientRects().length > 0);
  if (plugin) {
    let shown;   // the plugin can mount before the observer's first measurement
    new ResizeObserver(() => {
      const next = visibleScene();
      if (next === shown) return;
      shown = next;
      if (shown) apply(); else stop();
    }).observe(SC);
  }
  function motion() {
    stop(); lastLum = -99; if (!visibleScene()) return;
    if (still()) { draw(0); tick = setTimeout(stillCheck, 1000); }
    else raf = requestAnimationFrame(loop);
  }
  function stillCheck() { tick = 0; if (still()) tick = setTimeout(stillCheck, 1000); else motion(); }
  document.addEventListener('leafy-eink', () => { fit(); motion(); }); REDUCED.addEventListener('change', motion); SLOW.addEventListener('change', motion);
  // a new wallpaper or slider value (Settings > Wallpaper): a moving scene shows it on its next frame, a still one now
  document.addEventListener('wallpaper', () => { lumSky = null; if (visibleScene() && still()) draw(0); });
  function stop() { cancelAnimationFrame(raf); clearTimeout(tick); raf = tick = 0; }
  // the massif keeps its full height: 'meet' when the screen is wide (the ranges run on past the sides), 'slice' when narrow
  function fit() {
    const o = $('.olympus', SC), r = o.getBoundingClientRect();
    o.setAttribute('preserveAspectRatio', r.width / r.height > 1600 / 440 ? 'xMidYMax meet' : 'xMidYMax slice');
    const m = o.getScreenCTM(); if (m) { SC.style.setProperty('--sx', (m.a * 800 + m.e) + 'px'); SC.style.setProperty('--sy', (m.d * 110 + m.f) + 'px'); }
  }
  function stormFlash() {
    const g = $('.skyflash', SC), b = $('.sbolt', SC);
    g.animate([{opacity: 0}, {opacity: 1, offset: .1}, {opacity: .2, offset: .3}, {opacity: .8, offset: .4}, {opacity: 0}], {duration: 900});
    b.animate([{opacity: 0}, {opacity: 1, offset: .1}, {opacity: 0, offset: .3}, {opacity: .9, offset: .4}, {opacity: 0}], {duration: 600});
  }
  function apply() {
    if (plugin && !visibleScene()) return stop();
    W = Object.assign({}, live || {sky: 'clear', night: (h => h < 6 || h >= 20)(new Date().getHours()), south: false, wind: 5, precip: 0});
    if (O.sky) W.sky = O.sky; if (O.night !== undefined) W.night = O.night;
    season = O.season || seasonOf(new Date(), W.south);
    SC.dataset.sky = W.sky; SC.dataset.season = season; SC.toggleAttribute('data-night', W.night);
    const snowy = season === 'winter' || W.sky === 'snow';
    SC.style.setProperty('--tufts', tuft(snowy ? '#9aa7b3' : '#24442f'));
    const glow = {clear: '#FFE27A', cloudy: '#E6D9A8', rain: '#9fc3ff', storm: '#cfe0ff', snow: '#ffffff', fog: '#d8dde2'}[W.sky];
    $$('.glow', SC).forEach(g => g.setAttribute('stop-color', glow));
    plant(); fit(); size(); seed(); lumSky = null;
    // Lumina moves on every page (4.71.0, Dax: livelier, battery-aware; it held a still frame off Olympus in 4.70.0, which
    // read as static), except with reduced motion or on a slow screen (motion())
    motion();
  }
  let skyAt = 0;
  async function load() {
    skyAt = Date.now();
    try { const r = await (await fetch(url('api/sky'), {cache: 'no-store'})).json();
      liveSky = r;
      if (r.sky) { live = {sky: r.sky, night: !r.is_day, south: r.south, wind: r.wind || 5, precip: r.precip || 0};
        $('#wxText').textContent = `${r.desc} · ${r.temp}°${r.unit}`; fitRealms();
        if (here === 'home') $('#sub').textContent = home.greet().join(' · ');       // the greeting was drawn before the weather came
        $('#wxText').title = `Weather from ${r.source}, updated ${new Date(r.at * 1000).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'})}${r.stale ? ' (last reading; the weather service is not answering)' : ''}`; }
    } catch (e) {}
    apply(); if ($('#liveNote')) labNote();
  }
  let rt; addEventListener('resize', () => {
    clearTimeout(rt);
    rt = setTimeout(() => {
      if (!visibleScene()) return;
      plant(); fit(); size(); seed(); if (still()) draw(0);
    }, 200);
  });   // a moving scene draws its next frame anyway
  // the weather every 20 minutes; a page nobody sees asks when it is seen again
  const due = () => { if (!document.hidden && Date.now() - skyAt >= 20 * 60 * 1000) load(); };
  load(); setInterval(due, 60 * 1000); document.addEventListener('visibilitychange', due);
  // ---- trees under the pointer (they sit behind the page, so hit-test them where nothing else covers them)
  const covered = (x, y) => { const el = document.elementFromPoint(x, y); return !!(el && el.closest('.card,.panel,.lab,.dock,button,a,input,textarea,label,.argus,.tools,.realms,.tabbar')); };
  const inside = (el, x, y, pad = 0) => { const r = el.getBoundingClientRect(); return x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad; };
  // a tree the pointer is over; stone trees only for Medusa (she turns them back)
  function treeAt(x, y, stone) {
    if (covered(x, y)) return null;
    return $$(stone ? '.tree:not(.struck)' : '.tree:not(.struck):not(.statue)').find(t => { const r = t.getBoundingClientRect(); return x >= r.left + r.width * .1 && x <= r.right - r.width * .1 && y >= r.top && y <= r.bottom; }) || null;
  }
  // something Poseidon can wash away: a charred tree, or debris (sticks, ash, scorch marks, rubble)
  function messAt(x, y) { if (covered(x, y)) return null; return $$('.tree.struck').find(t => inside(t, x, y)) || $$('.mess').find(m => inside(m, x, y, 30)) || null; }
  const MESS = {
    sticks: () => `<svg width="60" height="14" viewBox="0 0 60 14"><path d="M4 12 L26 8 M30 12 L52 6 M18 13 L36 11" stroke="#2a2018" stroke-width="3" stroke-linecap="round"/><path d="M10 11 L14 7" stroke="#2a2018" stroke-width="2" stroke-linecap="round"/></svg>`,
    ash: () => `<svg width="70" height="12" viewBox="0 0 70 12"><ellipse cx="35" cy="9" rx="33" ry="4" fill="#3b3f44"/><ellipse cx="30" cy="7" rx="16" ry="3" fill="#585d63"/></svg>`,
    scorch: () => `<svg width="90" height="16" viewBox="0 0 90 16"><defs><radialGradient id="sc"><stop offset="0" stop-color="#0d0d0d" stop-opacity=".9"/><stop offset="1" stop-color="#0d0d0d" stop-opacity="0"/></radialGradient></defs><ellipse cx="45" cy="10" rx="44" ry="7" fill="url(#sc)"/></svg>`,
    bones: () => `<svg width="50" height="12" viewBox="0 0 50 12"><path d="M6 10 L20 8 M24 11 L38 8" stroke="#E8E4D8" stroke-width="2.6" stroke-linecap="round"/><circle cx="44" cy="7.5" r="4" fill="#E8E4D8"/><circle cx="42.6" cy="7" r="1" fill="#1C2127"/><circle cx="45.4" cy="7" r="1" fill="#1C2127"/></svg>`,
    wine: () => `<svg width="64" height="10" viewBox="0 0 64 10"><ellipse cx="32" cy="6" rx="30" ry="3.6" fill="#5a1838" opacity=".85"/><ellipse cx="25" cy="5" rx="12" ry="1.6" fill="#9b2f62" opacity=".6"/></svg>`,
    rocks: () => `<svg width="56" height="16" viewBox="0 0 56 16"><path d="M4 16 L8 9 L15 8 L18 16 Z" fill="#6d7680"/><path d="M22 16 L25 6 L34 5 L37 16 Z" fill="#59626b"/><path d="M41 16 L44 11 L51 10 L53 16 Z" fill="#7d8690"/></svg>`,
  };
  function addMess(kind, x, of) { const m = document.createElement('div'); m.className = 'mess'; m.dataset.kind = kind; if (of != null) m.dataset.of = of; m.style.left = x + 'px'; m.innerHTML = MESS[kind](); $('#debris').append(m); m.animate([{opacity: 0}, {opacity: 1}], {duration: 300}); return m; }
  // ----- Olympus controls: preview any weather, season or time of day ("Live" follows the real ones)
  function labNote() {
    const r = liveSky, n = $('#liveNote'); if (!n) return;
    n.textContent = r && r.sky ? `Live right now: ${r.desc}, ${r.temp}°${r.unit}, ${seasonOf(new Date(), r.south)}. Weather from ${r.source}.` : `Live weather isn't set up on this server, so "Live" shows the season and time of day only.`;
  }
  const LBL = {sky: {clear: 'Clear', cloudy: 'Cloudy', rain: 'Rain', storm: 'Storm', snow: 'Snow', fog: 'Fog'}, season: {spring: 'Spring', summer: 'Summer', fall: 'Fall', winter: 'Winter'}};
  function labSum() { const n = $('#labNow'); if (n) n.textContent = `${O.sky ? LBL.sky[O.sky] : 'Live weather'} · ${O.season ? LBL.season[O.season] : 'live season'} · ${O.night === undefined ? 'live time' : O.night ? 'night' : 'day'}`; }
  function lab(host) {               // collapsed by default so the field stays reachable; remembers open/closed per browser
    const seg = (key, legend, opts) => { const cur = key === 'time' ? (O.night === undefined ? 'live' : O.night ? 'night' : 'day') : (O[key] || 'live');
      return `<fieldset><legend>${legend}</legend><div class="seg">${opts.map(([v, n]) => `<label><input type="radio" name="${key}" value="${v}" ${v === cur ? 'checked' : ''}><span>${n}</span></label>`).join('')}</div></fieldset>`; };
    let open = false; try { open = localStorage.getItem('olympus-lab') === 'open'; } catch (e) {}
    host.innerHTML = `<details class="lab" ${open ? 'open' : ''}><summary>Weather, season, time <span class="now" id="labNow"></span></summary>
      ${seg('sky', 'Weather', [['live', 'Live'], ['clear', 'Clear'], ['cloudy', 'Cloudy'], ['rain', 'Rain'], ['storm', 'Storm'], ['snow', 'Snow'], ['fog', 'Fog']])}
      ${seg('season', 'Season', [['live', 'Live'], ['spring', 'Spring'], ['summer', 'Summer'], ['fall', 'Fall'], ['winter', 'Winter']])}
      ${seg('time', 'Time of day', [['live', 'Live'], ['day', 'Day'], ['night', 'Night']])}
      <p class="live" id="liveNote"></p></details>`;
    $('details.lab', host).addEventListener('toggle', e => { try { localStorage.setItem('olympus-lab', e.target.open ? 'open' : 'closed'); } catch (er) {} });
    $$('.lab input', host).forEach(i => i.onchange = () => {
      if (i.name === 'time') O.night = i.value === 'live' ? undefined : i.value === 'night'; else O[i.name] = i.value === 'live' ? undefined : i.value;
      const q = new URLSearchParams(); if (O.sky) q.set('sky', O.sky); if (O.season) q.set('season', O.season); if (O.night !== undefined) q.set('night', O.night ? 1 : 0);
      history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : ''));      // the address shares this look
      apply(); labSum();
    });
    labNote(); labSum();
  }
  const gh = () => $('.ground', SC).offsetHeight, surface = () => innerHeight - gh() + 4;     // y where things land
  // everything Poseidon's tsunami sweeps away: debris, flowers, skeletons, arrows, holes, owls; trees grow back fresh (vines go with them)
  function reset() { $$('.mess,.flower,.skel,.arrowstuck,.hole,.owl', SC).forEach(e => e.remove()); plant(true); }
  return {treeAt, messAt, addMess, lab, reset, covered, inside, gh, surface, get season() { return season; }};
})();
