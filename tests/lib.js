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
const noOverflow = p => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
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
module.exports = {BASE, check, page, center, drag, noOverflow, shot, units, run, frame, lit, moving, stir, shade, behind, words};
