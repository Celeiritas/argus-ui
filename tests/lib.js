// Shared helpers for the browser checks (run through tests/run.sh, which sets BASE, FIXTURES and SHOTS).
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const BASE = process.env.BASE || 'http://127.0.0.1:8097/argus/';
let failed = 0;
function check(ok, what) { console.log(`${ok ? '  ok  ' : '  FAIL'} ${what}`); if (!ok) failed++; }
async function page(b, w = 1440, h = 900) {
  const p = await b.newPage({viewport: {width: w, height: h}});
  p.errors = []; p.on('pageerror', e => p.errors.push(String(e)));
  return p;
}
const center = async loc => { const bb = await loc.first().boundingBox(); return [bb.x + bb.width / 2, bb.y + bb.height / 2]; };
// press on `from`, move to (x, y) slowly, pause, let go: a drop.  fast = list of points: a fling.
async function drag(p, from, x, y, fast) {
  const [sx, sy] = await center(p.locator(from)); await p.mouse.move(sx, sy); await p.mouse.down(); await p.mouse.move(sx + 8, sy + 8, {steps: 2});
  if (fast) for (const [fx, fy] of fast) await p.mouse.move(fx, fy); else { await p.mouse.move(x, y, {steps: 16}); await p.waitForTimeout(150); }
  await p.mouse.up();
}
// one row of S.needs (server/needs.py), for a test that breaks something in the page's own state
const needRow = (id, title) => ({id, level: 'alert', title, detail: '', place: 'argus', n: 1, also: []});
const noOverflow = p => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
// ---- measure the page at rest. A box read while a sheet still slides in, or a colour read in the middle of a fade, is one
// frame of the motion, and on CI's slow software rendering a fixed pause sometimes ends too early (da1840f: a 44 px button
// read 43.99999 px through the sheet's transform; ae65aa4: the page at 0.9966 of its fade back to 1). atRest(p, sel) waits
// until every animation and transition that has an end (CSS ones and element.animate ones), on the elements `sel` matches and
// everything inside them, or on the whole page without `sel`, has finished and a frame has been drawn after it, so a
// screenshot shows it too. Endless ones (a repeating pulse, swaying trees) and paused ones are left alone, so it cannot hang on
// them; under reduced motion it has nothing to wait for (scene.css: no animations, 1 ms transitions). Motion that starts while
// it waits (an animationend or transitionend that sets off the next) is waited for too, up to `ms` in all; past that it says
// in the test's output what was still moving (so a stuck animation shows) and resolves to that list ([] when all is still).
async function atRest(p, sel, ms = 8000) {
  const left = await still(p, sel, ms);
  if (left.length) console.log(`  note atRest(${sel || 'the page'}): still moving after ${ms} ms, measured anyway: ${left.join(', ')}`);
  return left;
}
const still = (p, sel, ms) => p.evaluate(async ([s, ms]) => {
  const nextFrame = () => new Promise(r => { requestAnimationFrame(() => r()); setTimeout(r, 100); });   // a frame (100 ms at most)
  const until = performance.now() + ms;
  const running = () => (s ? [...document.querySelectorAll(s)].flatMap(e => e.getAnimations({subtree: true})) : document.getAnimations())
    .filter(a => a.playState === 'running' && Number.isFinite(a.effect?.getComputedTiming().endTime));
  const name = a => { const t = a.effect?.target;
    return `${t ? t.tagName.toLowerCase() + (t.id ? '#' + t.id : '') : '?'} ${a.animationName || a.transitionProperty || 'animate()'}`; };
  await nextFrame(); await nextFrame();   // what a click, a key or a class change sets off has started by then (a dialog's close event too)
  for (let left; (left = until - performance.now()) > 0;) {
    const now = running(); if (!now.length) return [];
    await Promise.race([Promise.all(now.map(a => a.finished.catch(() => 0))), new Promise(r => setTimeout(r, left))]);
    await nextFrame();   // the end events come after the promises: what they set off has started by the next frame
  }
  return running().map(name);
}, [sel || '', ms]);
const shot = (p, name) => process.env.SHOTS && p.screenshot({path: path.join(process.env.SHOTS, name + '.png')});
// the fake units live in FIXTURES/units.json; edit them to make a task fail etc.
function units(edit) { const f = path.join(process.env.FIXTURES, 'units.json'), u = JSON.parse(fs.readFileSync(f)); edit(u); fs.writeFileSync(f, JSON.stringify(u, null, 1)); }
async function run(fn) {
  const b = await chromium.launch();
  try { await fn(b); } catch (e) { check(false, 'threw: ' + e.message); }
  await b.close(); process.exit(failed ? 1 : 0);
}
// ---- the light behind the scene (#lumina: Lumina or the owner's wallpaper), measured from its own pixels
const frame = p => p.evaluate(() => document.getElementById('lumina').toDataURL());
// how many sampled pixels (every 97th) hold any light at all
const lit = p => p.evaluate(() => { const c = document.getElementById('lumina'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0; for (let i = 3; i < d.length; i += 4 * 97) if (d[i]) n++; return n; });
const moving = async p => { const a = await frame(p); await p.waitForTimeout(700); return a !== await frame(p); };
// how much of the picture moves: the share (%) of sampled pixels (every 53rd) whose colour changes by 3 or more in 1.5 s
const stir = p => p.evaluate(async () => {
  const c = document.getElementById('lumina'), g = c.getContext('2d'), snap = () => g.getImageData(0, 0, c.width, c.height).data;
  const a = snap(); await new Promise(r => setTimeout(r, 1500)); const z = snap();
  let n = 0, m = 0; for (let i = 0; i < a.length; i += 4 * 53) { m++; if (Math.max(Math.abs(a[i] - z[i]), Math.abs(a[i + 1] - z[i + 1]), Math.abs(a[i + 2] - z[i + 2])) >= 3) n++; }
  return +(n / m * 100).toFixed(1); });
// how light the picture is on average (0-255 luma)
const shade = p => p.evaluate(() => { const c = document.getElementById('lumina'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let s = 0, n = 0; for (let i = 0; i < d.length; i += 4 * 101) { s += .2126 * d[i] + .7152 * d[i + 1] + .0722 * d[i + 2]; n++; } return s / n; });
// the contrast of the title and the line under it against the picture's own pixels right behind their words (WCAG 2 formula),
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
// the worst of three moments, since the light moves
const words = async p => { let worst = null;
  for (let i = 0; i < 3; i++) { const r = await behind(p); worst = worst ? worst.map((x, j) => r[j].ratio < x.ratio ? r[j] : x) : r; await p.waitForTimeout(500); }
  return worst; };
// ---- every word on screen against what is really behind it (4.72.0): `behind` reads #lumina alone; a wallpaper can put
// light under any word, so this one takes a screenshot with the words made clear (the mountain, the cards, the glass and
// its blur all in it) and blends each run of text's own colour over those pixels.
const zlib = require('zlib');
// a PNG as Playwright writes it (8-bit RGB or RGBA, not interlaced) -> {w, h, px: RGB bytes}; anything else throws
function png(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let o = 8, w = 0, h = 0, depth, type, inter; const idat = [];
  while (o < buf.length) {
    const n = buf.readUInt32BE(o), t = buf.toString('ascii', o + 4, o + 8), d = buf.subarray(o + 8, o + 8 + n);
    if (t === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); depth = d[8]; type = d[9]; inter = d[12]; }
    else if (t === 'IDAT') idat.push(d); else if (t === 'IEND') break;
    o += 12 + n;
  }
  if (depth !== 8 || (type !== 2 && type !== 6) || inter) throw new Error(`a PNG this reader does not know: depth ${depth}, colour type ${type}, interlace ${inter}`);
  const bpp = type === 6 ? 4 : 3, stride = w * bpp, raw = zlib.inflateSync(Buffer.concat(idat)), px = new Uint8Array(w * h * 3);
  let prev = new Uint8Array(stride), cur = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const s = y * (stride + 1), f = raw[s];
    for (let i = 0; i < stride; i++) {
      const x = raw[s + 1 + i], a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      let v;
      if (f === 0) v = x; else if (f === 1) v = x + a; else if (f === 2) v = x + b; else if (f === 3) v = x + ((a + b) >> 1);
      else if (f === 4) { const q = a + b - c, qa = Math.abs(q - a), qb = Math.abs(q - b), qc = Math.abs(q - c); v = x + (qa <= qb && qa <= qc ? a : qb <= qc ? b : c); }
      else throw new Error('PNG filter ' + f);
      cur[i] = v & 255;
    }
    for (let x = 0, j = y * w * 3; x < w; x++, j += 3) { px[j] = cur[x * bpp]; px[j + 1] = cur[x * bpp + 1]; px[j + 2] = cur[x * bpp + 2]; }
    [prev, cur] = [cur, prev];
  }
  return {w, h, px};
}
const LIN = Array.from({length: 256}, (_, v) => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
const lum3 = (r, g, b) => .2126 * LIN[r] + .7152 * LIN[g] + .0722 * LIN[b];
// the runs of text a person can see: not hidden, not in the scene, not under something else, not disabled (WCAG leaves
// inactive controls out); each with its colour (the canvas turns oklch and color-mix into sRGB), its alpha (with every
// ancestor's opacity), whether it is large text (24 px, the weights here are 400 and 600, so 3:1 is enough) and its line boxes
const RUNS = async () => {
  await Promise.all(document.getAnimations().filter(a => a instanceof CSSTransition).map(a => a.finished.catch(() => 0)));
  const cv = document.createElement('canvas'); cv.width = cv.height = 1; const g = cv.getContext('2d', {willReadFrequently: true});
  const rgba = col => { g.clearRect(0, 0, 1, 1); g.fillStyle = '#000'; g.fillStyle = col; g.fillRect(0, 0, 1, 1); return [...g.getImageData(0, 0, 1, 1).data]; };
  const name = e => e.id ? '#' + e.id : e.tagName.toLowerCase() + [...e.classList].map(c => '.' + c).join('');
  // a closed <details> lays out its contents but paints only its own summary, and elementFromPoint then finds the box
  // around it, so words folded away would be measured as if they sat on the bare sky (CI run 46728662252)
  const folded = x => { for (let d = x.closest('details:not([open])'); d; d = d.parentElement?.closest('details:not([open])')) {
    const s = d.querySelector(':scope > summary'); if (!s || !s.contains(x)) return true; } return false; };
  const out = [], walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const e = n.parentElement; if (!e || !n.data.trim()) continue;
    if (e.closest('dialog, #scene, svg, [aria-hidden="true"], :disabled, [aria-disabled="true"], script, style, noscript') || folded(e)) continue;
    const cs = getComputedStyle(e); if (cs.visibility !== 'visible') continue;
    let op = 1; for (let x = e; x; x = x.parentElement) op *= +getComputedStyle(x).opacity; if (op < .05) continue;
    // only the part inside the screen and inside every ancestor that clips (overflow, clip, clip-path) counts: a screen
    // reader's .sr words sit in a 1×1 clipped box, yet the range still reports their full line boxes; a fixed element
    // leaves the clipping of everything above it behind
    let cl = [0, 0, innerWidth, innerHeight];
    for (let x = e; x && x !== document.body; x = x.parentElement) {
      const s = getComputedStyle(x);
      if (s.overflowX !== 'visible' || s.overflowY !== 'visible' || s.clip !== 'auto' || s.clipPath !== 'none') {
        const c = x.getBoundingClientRect(); cl = [Math.max(cl[0], c.left), Math.max(cl[1], c.top), Math.min(cl[2], c.right), Math.min(cl[3], c.bottom)]; }
      if (s.position === 'fixed') break;
    }
    const r = document.createRange(); r.selectNodeContents(n);
    const boxes = [...r.getClientRects()].map(b => [Math.max(cl[0], b.left), Math.max(cl[1], b.top), Math.min(cl[2], b.right), Math.min(cl[3], b.bottom)])
      .filter(([l, t, rt, bt]) => rt - l >= 2 && bt - t >= 2);
    if (!boxes.length) continue;
    const seen = boxes.filter(([l, t, rt, bt]) => { const hit = document.elementFromPoint((l + rt) / 2, (t + bt) / 2); return hit && (e.contains(hit) || hit.contains(e)); });
    if (!seen.length) continue;
    const [fr, fg, fb, fa] = rgba(cs.webkitTextFillColor || cs.color), px = parseFloat(cs.fontSize);
    const path = []; for (let x = e; x && x !== document.body && path.length < 3; x = x.parentElement) path.unshift(name(x));
    out.push({sel: path.join(' > '), text: n.data.trim().slice(0, 40), fg: [fr, fg, fb], a: fa / 255 * op, big: px >= 24, boxes: seen});
  }
  return out;
};
const CLEAR = 'html.nowords *,html.nowords *::before,html.nowords *::after,html.nowords ::placeholder{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;transition:none!important}';
// nothing transitions while the words are measured, cleared and brought back: under reduced motion the page gives every
// property a 1 ms transition (scene.css), so bringing the words back started a colour transition from transparent on each
// one, and the next measurement on the same page read some of them at that first frame, as invisible (CI run 46731766190)
const NOTRANS = 'html.notrans *,html.notrans *::before,html.notrans *::after{transition:none!important}';
// -> {runs: [{sel, text, ratio, need, big}], worst}: each run's ratio is the 5th percentile over its pixels (the worst 5 %
// left out, so one bright speck drifting past does not decide it); need is 4.5, or 3 for large text (WCAG 2 AA)
async function skyWords(p) {
  await p.evaluate(css => { if (!document.getElementById('nowords')) { const s = document.createElement('style'); s.id = 'nowords'; s.textContent = css; document.head.append(s); }
    document.documentElement.classList.add('notrans'); }, CLEAR + NOTRANS);
  let runs, img;
  try {
    runs = await p.evaluate(RUNS);
    await p.evaluate(() => { document.documentElement.classList.add('nowords'); return new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); });
    try { img = png(await p.screenshot()); } finally {
      await p.evaluate(() => { document.documentElement.classList.remove('nowords'); document.body.getBoundingClientRect(); return new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); }); }
  } finally { await p.evaluate(() => document.documentElement.classList.remove('notrans')); }
  const res = runs.map(u => {
    const fl = lum3(...u.fg), rs = [];
    for (const [l, t, r, b] of u.boxes)
      for (let y = Math.floor(t); y < Math.min(img.h, Math.ceil(b)); y++)
        for (let x = Math.floor(l), j = (y * img.w + x) * 3; x < Math.min(img.w, Math.ceil(r)); x++, j += 3) {
          const pr = img.px[j], pg = img.px[j + 1], pb = img.px[j + 2], bl = lum3(pr, pg, pb);
          const f = u.a >= 1 ? fl : lum3(Math.round(u.fg[0] * u.a + pr * (1 - u.a)), Math.round(u.fg[1] * u.a + pg * (1 - u.a)), Math.round(u.fg[2] * u.a + pb * (1 - u.a)));
          rs.push((Math.max(f, bl) + .05) / (Math.min(f, bl) + .05));
        }
    rs.sort((x, y) => x - y);
    return {sel: u.sel, text: u.text, big: u.big, need: u.big ? 3 : 4.5, ratio: rs.length ? +rs[Math.floor(rs.length * .05)].toFixed(2) : 0};
  }).filter(u => u.ratio);
  return {runs: res, worst: res.reduce((w, u) => !w || u.ratio / u.need < w.ratio / w.need ? u : w, null)};
}
module.exports = {needRow, BASE, check, page, center, drag, noOverflow, atRest, shot, units, run, frame, lit, moving, stir, shade, behind, words, png, skyWords};
