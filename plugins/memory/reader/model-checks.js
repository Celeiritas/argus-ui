// What the model previewer (model.js) and its FBX probe (fbx-probe.js, a worker: 4.74.2) check alike: a refusal's plain
// sentence, the parts a model may be drawn in, and FBXLoader's polygon cutting watched as it runs.
import { ShapeUtils } from './vendor/three/build/three.module.js';

export class Refusal extends Error { constructor(msg, link) { super(msg); this.link = link; } }     // a plain sentence for the owner

export const MAX_NODES = 20000;
export const TOO_MANY_PARTS = 'This model is made of more than 20,000 parts, too many for the previewer. Download the model file to open it in a 3D program.';
// What drawing it takes, once it is built: three.js draws each mesh, line or point cloud once, and a mesh of several
// materials once for each group of its geometry. FBXLoader starts a group wherever a polygon's material differs from the
// one before it, so a million triangles alternating two materials are a million draws (review, 4.74.1: about 0.9 s a
// frame on a desktop). Counted as the renderer counts them, held to the parts a glTF or OBJ may have.
export function drawCalls(root) {
  let n = 0;
  root.traverse(o => {
    if (!o.isMesh && !o.isLine && !o.isPoints) return;
    const groups = o.geometry?.groups?.length || 0;
    n += Array.isArray(o.material) && groups ? groups : 1;
  });
  return n;
}

// FBXLoader cuts each polygon of more than three corners into triangles with earcut, whose time grows with the square of
// a polygon's corners when they repeat or crowd together, and with their cube when its edges cross (reviews, 4.74.0
// and 4.74.1: 20,000 repeated corners took 14 s from an 874-byte file, a star of 4,096 corners 84 s). Its calls are
// watched while the FBX is read (cutting()): a convex polygon of more than 16 corners is cut as a fan, in time that
// grows with its corners (up to 200,000); another goes to earcut only up to 512 corners (0.15 s at worst on a
// desktop), and polygons that take more than 3 s in all are refused.
export const CONVEX_CORNERS = 200000, ODD_CORNERS = 512, CUTTING_MS = 3000;
export const TOO_ODD = 'This FBX has polygons with too many corners for the previewer to cut into triangles. Download the model file to open it in a 3D program.';
// 1 or -1 when the polygon turns the same way at every corner where it turns (a repeated corner or a straight one,
// within rounding, is passed, a turn straight back is not), once round (x and y each change direction at most twice); otherwise 0
function convex(c) {
  const k = c.length; let first = null, px = 0, py = 0, turn = 0, sx = 0, sy = 0, fx = 0, fy = 0, m = 0;
  for (let i = 0; i < k; i++) m = Math.max(m, Math.abs(c[i].x), Math.abs(c[i].y));
  const step = (ex, ey) => {
    if (first) {                                           // straight within rounding: points placed along a slanted edge
      const z = px * ey - py * ex, near = 1e-12 * m * (Math.hypot(px, py) + Math.hypot(ex, ey));
      if (!Number.isFinite(z)) return false;
      if (Math.abs(z) > near) { const t = Math.sign(z); if (turn && t !== turn) return false; turn = t; }
      else if (px * ex + py * ey <= 0) return false;
    } else first = [ex, ey];
    px = ex; py = ey; return true;
  };
  for (let i = 0; i < k; i++) {
    const a = c[i], b = c[(i + 1) % k], ex = b.x - a.x, ey = b.y - a.y;
    if (!Number.isFinite(ex) || !Number.isFinite(ey)) return 0;
    if (!ex && !ey) continue;
    if (!step(ex, ey)) return 0;
    if (ex) { const u = Math.sign(ex); if (sx && u !== sx) fx++; sx = u; }
    if (ey) { const u = Math.sign(ey); if (sy && u !== sy) fy++; sy = u; }
  }
  if (!first || !step(first[0], first[1])) return 0;                  // and round the corner where it started
  return fx <= 2 && fy <= 2 ? turn : 0;
}
export function cutting(read) {
  const shapes = ShapeUtils, cut = shapes.triangulateShape;
  let spent = 0;
  shapes.triangulateShape = function (contour, holes) {
    let k = contour.length;
    if (k <= 16) return cut.call(this, contour, holes);
    if (k > CONVEX_CORNERS) throw new Refusal(TOO_ODD);
    if (contour[k - 1].equals(contour[0])) { contour.pop(); k--; }        // as ShapeUtils does
    const turn = holes?.length ? 0 : convex(contour);
    if (turn) {                                            // a fan, wound as earcut winds its triangles (counter-clockwise),
      const faces = [], o = contour[0];                    // kept only when every triangle of it turns that way, within
      let ok = true, m = 0;                                // rounding (a straight run gives triangles of no area)
      for (let i = 0; i < k; i++) m = Math.max(m, Math.abs(contour[i].x), Math.abs(contour[i].y));
      for (let i = 1; i < k - 1 && ok; i++) {
        const a = contour[i], b = contour[i + 1], ax = a.x - o.x, ay = a.y - o.y, bx = b.x - o.x, by = b.y - o.y, z = ax * by - ay * bx;
        if (z * turn < -1e-12 * m * (Math.hypot(ax, ay) + Math.hypot(bx, by))) ok = false;
        faces.push(turn > 0 ? [0, i, i + 1] : [0, i + 1, i]);
      }
      if (ok) return faces;
    }
    if (k > ODD_CORNERS) throw new Refusal(TOO_ODD);
    const t = performance.now();
    try { return cut.call(this, contour, holes); } finally { if ((spent += performance.now() - t) > CUTTING_MS) throw new Refusal(TOO_ODD); }
  };
  try { return read(); } finally { shapes.triangulateShape = cut; }
}
