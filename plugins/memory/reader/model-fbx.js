// Mnemosyne's model previewer (4.74.2, docs/mnemosyne-models.md): an FBX's checks, shared by the page (model.js) and
// the worker that reads an FBX first under a time limit (model-worker.js), so both refuse and cut polygons alike;
// an OBJ's face count, which uses the same limits; and what any model takes to draw once it is built (4.74.3).
import * as THREE from './vendor/three/build/three.module.js';
import { Unzlib } from './vendor/three/examples/jsm/libs/fflate.module.js';

export class Refusal extends Error { constructor(msg, link) { super(msg); this.link = link; } }     // a plain sentence for the owner
export const BROKEN = 'This model could not be opened: it may be damaged, or use something the previewer does not read. Download the model file to open it in a 3D program.';
export const MB = 1048576, MAX_UNPACKED = 160 * MB;
export const INFLATE_STEP = 16384;    // compressed bytes per step: deflate unpacks at most about 1032 to 1, so a step overshoots by 17 MB at most
export const MAX_NODES = 20000, MAX_NAMES = 100000, TOO_MANY_PARTS = 'This model is made of more than 20,000 parts, too many for the previewer. Download the model file to open it in a 3D program.';
export const text = bytes => new TextDecoder().decode(bytes);

// FBXLoader unpacks a binary FBX's compressed arrays with no limit (unzlibSync). Each is checked first, as a ZIP member
// is: it must unpack to exactly its stated length, and all of them to at most 160 MB (review, 4.74.0: a 1 MB file that
// unpacked to 1 GB held the page 7 s)
// The arrays are zlib streams, as FBXLoader's unzlibSync reads them. Each check costs a 32 KB window, so their number
// is capped too (review, 4.74.0: 1.4 million tiny ones in 40 MB ran for minutes).
export const FBX_ITEM = {f: 4, i: 4, d: 8, l: 8, b: 1, c: 1}, FBX_PLAIN = {Y: 2, C: 1, I: 4, F: 4, D: 8, L: 8}, FBX_PACKED = 25000;
export function inflatesTo(src, size) {
  let got = 0, over = false;
  const inflate = new Unzlib(chunk => { got += chunk.length; if (got > size) over = true; });
  try {
    for (let p = 0; p < src.length && !over; p += INFLATE_STEP) inflate.push(src.subarray(p, Math.min(src.length, p + INFLATE_STEP)), p + INFLATE_STEP >= src.length);
  } catch (_) { return false; }
  return !over && got === size;
}
// What a model draws, counted before a loader builds it: one polygon or face of millions of corners is millions of
// triangles, whatever the file's size (review, 4.74.0: a 62 KB FBX and an 8 MB OBJ each took 2-3 GB)
export const MAX_CORNERS = 18000000, MAX_INDICES = 8000000;
export const TOO_MANY = 'This model would draw more than 6 million triangles, too many for the previewer. Download the model file to open it in a 3D program.';
// What drawing it takes, once it is built (4.74.3, from the review rounds of the parallel 4.74.2), counted on what a
// loader returns in every format, by the worker for an FBX and again on the page before the first frame:
// - draw calls: three.js draws each mesh, line or point cloud once, and a mesh of several materials once for each group
//   of its geometry. FBXLoader starts a group wherever a polygon's material differs from the one before it, so a million
//   triangles alternating two materials are a million draws (review, 4.74.1: about 0.9 s a frame on a desktop). Held to
//   the parts a glTF or OBJ may have (MAX_NODES).
export function drawCalls(root) {
  let n = 0;
  root.traverse(o => {
    if (!o.isMesh && !o.isLine && !o.isPoints) return;
    const groups = o.geometry?.groups?.length || 0;
    n += Array.isArray(o.material) && groups ? groups : 1;     // as the renderer counts them: groups only with materials to match
  });
  return n;
}
// - corners drawn: each mesh, line or point cloud draws its geometry's indices (or vertices, within its draw range) once
//   for each instance, and a geometry shared by many meshes is drawn by each (one 2-million-triangle geometry on 19,000
//   FBX Models never reached a first frame in 90 s; glTF EXT_mesh_gpu_instancing). Held to the 6 million triangles
//   counted from the file (MAX_CORNERS).
// - bone slots: a skinned mesh updates a matrix for every bone of its skeleton each frame, and FBXLoader binds a
//   Skeleton of every bone of a Skin to each Model of each geometry the Skin is on (8,000 meshes x 12,000 bones from
//   9.6 MB: 14 s to the first frame, 5 s a frame, 7 GB). 500,000 at most: about 25 ms of a desktop frame and 32 MB of
//   matrices; an honest rigged character is a few meshes x 50 to 300 bones, a crowd of a hundred stays under 100,000.
export const MAX_BONE_SLOTS = 500000;
export const TOO_MANY_BONES = 'This model binds its meshes to more than 500,000 bones in all, too many for the previewer to move. Download the model file to open it in a 3D program.';
export function checkDrawn(root) {
  let corners = 0, boneSlots = 0;
  root.traverse(o => {
    if (o.isSkinnedMesh && o.skeleton) boneSlots += o.skeleton.bones.length;
    if (!o.isMesh && !o.isLine && !o.isPoints) return;
    const g = o.geometry, pos = g?.attributes?.position;
    if (!pos) return;
    let c = g.index ? g.index.count : pos.count;
    if (Number.isFinite(g.drawRange?.count)) c = Math.min(c, g.drawRange.count);
    corners += c * (o.isInstancedMesh ? o.count : 1);
  });
  if (corners > MAX_CORNERS) throw new Refusal(TOO_MANY);
  if (boneSlots > MAX_BONE_SLOTS) throw new Refusal(TOO_MANY_BONES);
  return {corners, boneSlots};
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
export function convex(c) {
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
  const shapes = THREE.ShapeUtils, cut = shapes.triangulateShape;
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
// What FBXLoader builds from an FBX's objects, binary or text, before it builds any of it: each geometry's polygon
// indices, and again for every morph channel of a BlendShape on it (each rebuilds the geometry: review, 4.74.1: 30
// channels on a million quads took 49 s and 2.4 GB from 44 KB); Models (each is drawn on its own); NURBS curves, whose
// cost grows with their order squared and their points (an order of 1001 took 10 s from 20 KB, 2 million points 3.5 GB)
export const MAX_ORDER = 16, MAX_CURVE_POINTS = 200000, MAX_REBUILDS = 20000;
export const TOO_CURVED = 'This FBX has curves too detailed for the previewer to draw. Download the model file to open it in a 3D program.';
// 4.74.3, from the review rounds of the parallel 4.74.2: what FBXLoader multiplies by how the objects are linked, counted
// from the bytes before it reads them (in the worker, or on the page without one), so a crafted file is refused at once
// instead of running into the worker's time limit, and a page without a worker is not held by it.
// - Skin Cluster weights (Indexes in a Deformer) on a count of their own, 8 million at most (4.74.1 added them to the
//   polygons', so a large honest skinned model read as too many triangles), counted again for each link of the Cluster
//   into its Skin and of the Skin to a geometry, as FBXLoader builds them again for each (64 KB made 48 million weights).
export const TOO_HEAVY = 'This model binds more than 8 million vertex weights to its bones, too many for the previewer. Download the model file to open it in a 3D program.';
// - Repeated links: FBXLoader keeps every link it reads, by its two ends and the first property it names (the link's type
//   is dropped, and any property after the first), so a link repeated that way is walked again. An exporter may repeat
//   one for a reason (a Material linked to its Model again for each slot it fills: FBXLoader builds the slots from the
//   links in order), so a few are allowed and counted one by one like any other link; past 64 repeats of one link or
//   1,000 in all, the file is refused.
export const MAX_REPEAT = 64, MAX_REPEATS = 1000;
export const TOO_LINKED = 'This FBX repeats the same link between two objects far more often than 3D programs do: a file made that way can freeze a phone, so the previewer stopped. Download the model file to open it in a 3D program.';
// - Animations: FBXLoader builds a track for every link of an AnimationCurveNode into an AnimationLayer, for every
//   AnimationStack the layer is in, from the keys of the AnimationCurves linked to that node, and matches a track's keys
//   one by one against each curve's (getKeyframeTrackValues' indexOf), so its work grows with its keys squared (1.2 MB
//   of 100,000 keys linked 65 times held a page over 10 minutes). Counted per link: keys built into tracks at most 4
//   million (a minute of motion capture at 30 frames a second on 60 bones is about a million); keys squared, summed over
//   the tracks, at most 10 billion (that minute is about 5 billion; 58 billion took 3.4 s on a desktop); and FBXLoader
//   walks every object of the scene for each link into a layer: links x Models at most 50 million (about half a second).
export const MAX_KEYS = 4000000, MAX_KEY_WORK = 1e10, MAX_ANIM_WALK = 50000000;
export const TOO_ANIMATED = 'This FBX has more animation than the previewer can build (more than 4 million keyframes, or tracks too long to match up). Download the model file to open it in a 3D program.';
const ANIMATION = new Set(['AnimationCurve', 'AnimationCurveNode', 'AnimationLayer', 'AnimationStack']);
export function fbxShape() {
  const indices = new Map(), morphs = new Map(), shapes = new Map(), types = new Map(), links = [];
  const clusters = new Map(), seen = new Map(), kinds = new Map(), curveKeys = new Map();
  let total = 0, models = 0, points = 0, weights = 0, repeats = 0;
  return {
    polygons(geometry, n) {
      if ((total += n) > MAX_INDICES) throw new Refusal(TOO_MANY);
      const g = String(geometry); indices.set(g, (indices.get(g) || 0) + n);
    },
    // only what FBXLoader reads: objects in Objects; every type an id is given counts (a second record of the same id
    // with another type hid a BlendShape: review, 4.74.1)
    object(name, parent, id, type) {
      if (parent !== 'Objects') return;
      if (name === 'Model' && ++models > MAX_NODES) throw new Refusal(TOO_MANY_PARTS);
      if (name === 'Deformer') { const k = String(id); if (!types.has(k)) types.set(k, new Set()); types.get(k).add(type); }
      if (ANIMATION.has(name)) { const k = String(id); if (!kinds.has(k)) kinds.set(k, new Set()); kinds.get(k).add(name); }
    },
    // an AnimationCurve's KeyTime: its keys
    keys(curve, n) { if (curve !== undefined) { const k = String(curve); curveKeys.set(k, (curveKeys.get(k) || 0) + n); } },
    // Indexes: a morph shape's (in a Geometry), walked again by each channel that uses it; or a Skin Cluster's (in a
    // Deformer), a weight for each, held to a count of their own (TOO_HEAVY) and counted per link in end()
    shape(geometry, n, deformer) {
      if (geometry === undefined) {
        if ((weights += n) > MAX_INDICES) throw new Refusal(TOO_HEAVY);
        if (deformer !== undefined) clusters.set(String(deformer), (clusters.get(String(deformer)) || 0) + n);
        return;
      }
      if ((total += n) > MAX_INDICES) throw new Refusal(TOO_MANY);
      const g = String(geometry); morphs.set(g, (morphs.get(g) || 0) + n);
    },
    // a link as FBXLoader keys it (both ends and its first property: MAX_REPEAT, MAX_REPEATS); a property's link
    // ("PO", "PP") is keyed by the property's name where its parent's id would be, as FBXLoader files it
    link(child, parent, prop) {
      const key = `${child}\0${parent}\0${prop ?? ''}`, n = (seen.get(key) || 0) + 1;
      seen.set(key, n);
      if (n > 1 && (n - 1 > MAX_REPEAT || ++repeats > MAX_REPEATS)) throw new Refusal(TOO_LINKED);
      links.push(String(child), String(parent));
    },
    order(o) { if (parseInt(o) > MAX_ORDER) throw new Refusal(TOO_CURVED); },
    points(n) { if ((points += n) > MAX_CURVE_POINTS) throw new Refusal(TOO_CURVED); },
    // ids are whole numbers below 1e21 (fbxArrays and fbxText see to it), so an id and its link name the same object.
    // Each channel of a BlendShape linked to a geometry rebuilds it: the geometry's indices and the channel's shape's
    // Indexes are walked again, and the rebuilds themselves are counted, whatever they hold (review, 4.74.1: 9 million
    // rebuilds of an empty geometry took 16 s). One pass over the links per step.
    end() {
      const is = (id, type) => types.get(id)?.has(type), nch = new Map(), shaped = new Map();
      for (let i = 0; i < links.length; i += 2) if (is(links[i + 1], 'BlendShapeChannel')) shaped.set(links[i + 1], (shaped.get(links[i + 1]) || 0) + (morphs.get(links[i]) || 0));
      for (let i = 0; i < links.length; i += 2) if (is(links[i], 'BlendShapeChannel')) {
        const b = links[i + 1]; nch.set(b, (nch.get(b) || 0) + 1); shapes.set(b, (shapes.get(b) || 0) + (shaped.get(links[i]) || 0));
      }
      let built = total, rebuilds = 0;
      for (let i = 0; i < links.length; i += 2) {
        if (!is(links[i], 'BlendShape')) continue;
        const n = nch.get(links[i]) || 0;
        if ((rebuilds += n) > MAX_REBUILDS) throw new Refusal(TOO_MANY);
        if ((built += (indices.get(links[i + 1]) || 0) * n + (shapes.get(links[i]) || 0)) > MAX_INDICES) throw new Refusal(TOO_MANY);
      }
      // Skins (4.74.3): each Cluster linked into a Skin is a bone of it, with its weights; each link of the Skin to a
      // geometry builds those weights for it, and each link of that geometry to a Model binds a skeleton of those bones
      // (bone slots: checkDrawn, counted again once built). Counted per link, as FBXLoader reads them.
      const ups = new Map(), bones = new Map(), held = new Map();
      for (let i = 0; i < links.length; i += 2) ups.set(links[i], (ups.get(links[i]) || 0) + 1);
      for (let i = 0; i < links.length; i += 2) if (is(links[i], 'Cluster') && is(links[i + 1], 'Skin')) {
        const s = links[i + 1]; bones.set(s, (bones.get(s) || 0) + 1); held.set(s, (held.get(s) || 0) + (clusters.get(links[i]) || 0));
      }
      let bound = 0, slots = 0;
      for (let i = 0; i < links.length; i += 2) {
        if (!is(links[i], 'Skin')) continue;
        if ((bound += held.get(links[i]) || 0) > MAX_INDICES) throw new Refusal(TOO_HEAVY);
        if ((slots += (bones.get(links[i]) || 0) * (ups.get(links[i + 1]) || 0)) > MAX_BONE_SLOTS) throw new Refusal(TOO_MANY_BONES);
      }
      // Animations: a curve's keys go to each node it is linked to, a node's to each layer link, a layer's to each stack
      const kind = (id, name) => kinds.get(id)?.has(name), nodeKeys = new Map(), layerKeys = new Map(), layerWork = new Map();
      for (let i = 0; i < links.length; i += 2) if (kind(links[i], 'AnimationCurve') && kind(links[i + 1], 'AnimationCurveNode'))
        nodeKeys.set(links[i + 1], (nodeKeys.get(links[i + 1]) || 0) + (curveKeys.get(links[i]) || 0));
      let walks = 0;
      for (let i = 0; i < links.length; i += 2) if (kind(links[i], 'AnimationCurveNode') && kind(links[i + 1], 'AnimationLayer')) {
        const l = links[i + 1], k = nodeKeys.get(links[i]) || 0;
        if ((walks += models + 1) > MAX_ANIM_WALK) throw new Refusal(TOO_ANIMATED);
        layerKeys.set(l, Math.min((layerKeys.get(l) || 0) + k, 2 ** 52)); layerWork.set(l, Math.min((layerWork.get(l) || 0) + k * k, 2 ** 52));
      }
      let keys = 0, work = 0;
      for (let i = 0; i < links.length; i += 2) if (kind(links[i], 'AnimationLayer') && kind(links[i + 1], 'AnimationStack'))
        if ((keys += layerKeys.get(links[i]) || 0) > MAX_KEYS || (work += layerWork.get(links[i]) || 0) > MAX_KEY_WORK) throw new Refusal(TOO_ANIMATED);
    },
  };
}
// A text FBX read as FBXLoader's TextParser reads it: lines split on CR and LF, a node opened or closed by its tabs, its
// id and type from what follows its name, an "a:" value and the lines that continue it split on commas
export function fbxText(source) {
  const stack = [], said = new Map(), shape = fbxShape(); let indent = 0;
  const rules = n => said.get(n) || said.set(n, [new RegExp('^\\t{' + n + '}(\\w+):(.*){'), new RegExp('^\\t{' + n + '}(\\w+):[\\s\\t\\r\\n](.*)'),
    new RegExp('^\\t{' + (n - 1) + '}}')]).get(n);
  const values = line => { let n = 1; for (let i = 0; i < line.length; i++) if (line.charCodeAt(i) === 44) n++; return n; };
  const array = line => {
    const node = stack[indent - 1];
    if (node?.name === 'PolygonVertexIndex') shape.polygons(stack[indent - 2]?.name === 'Geometry' ? stack[indent - 2].id : undefined, values(line));
    else if (node?.name === 'Points') shape.points(values(line));
    else if (node?.name === 'KeyTime') shape.keys(stack[indent - 2]?.name === 'AnimationCurve' ? stack[indent - 2].id : undefined, values(line));
    else if (node?.name === 'Indexes') shape.shape(stack[indent - 2]?.name === 'Geometry' ? stack[indent - 2].id : undefined, values(line),
      stack[indent - 2]?.name === 'Deformer' ? stack[indent - 2].id : undefined);
  };
  const unquote = x => x.trim().replace(/^"/, '').replace(/"$/, ''), unquoted = x => x.replace(/^"/, '').replace(/"$/, '').trim();
  const lines = /[^\r\n]+/g;
  for (let m; (m = lines.exec(source));) {
    const line = m[0];
    if (/^[\s\t]*;/.test(line) || /^[\s\t]*$/.test(line)) continue;
    const [begins, property, ends] = rules(indent);
    let x;
    if ((x = line.match(begins))) {
      const name = unquote(x[1]), attrs = x[2].split(',').map(unquote), id = attrs[0] !== '' && !isNaN(parseInt(attrs[0])) ? parseInt(attrs[0]) : attrs[0];
      const parent = stack[indent - 1]?.name;
      if (parent === 'Objects' && (name === 'Geometry' || name === 'Deformer') && !(Number.isInteger(id) && Math.abs(id) < 1e21)) throw new Refusal(BROKEN);
      shape.object(name, parent, id, attrs.length > 1 ? attrs[2] : '');
      stack.push({name, id}); indent++;
    } else if ((x = line.match(property))) {
      const name = unquoted(x[1]), value = unquoted(x[2]);
      if (name === 'a') array(value);
      else if (name === 'C' && stack[indent - 1]?.name === 'Connections') {
        const c = value.split(','), child = parseInt(c[1]), parent = parseInt(c[2]);
        // a property's link ("PO", "PP") names the property third, which FBXLoader reads as NaN: linked to nothing
        const named = /^\s*"?P[OP]"?\s*$/.test(c[0]) && /^\s*"/.test(c[2] ?? '');
        if (!(Math.abs(child) < 1e21 && (Math.abs(parent) < 1e21 || named))) throw new Refusal(BROKEN);
        shape.link(child, parent, c[3]?.trim().replace(/^"/, ''));        // its first property as FBXLoader reads it: one quote off
      }
      else if (name === 'Order') shape.order(value);
    } else if (ends.test(line)) { stack.pop(); indent--; }
    else if (/^[^\s\t}]/.test(line)) array(line);
  }
  shape.end();
}
// An OBJ's faces and objects, counted on its lines as OBJLoader reads them: CRLF made LF, a line ending in \ joined to
// the next, leading space removed, the first character the keyword, values split on any space (review, 4.74.0: faces
// joined with \, written "f1" or split by \v were not counted; a million "o" lines crashed the tab)
export function objShape(source) {
  let src = source.includes('\r\n') ? source.replace(/\r\n/g, '\n') : source;
  if (src.includes('\\\n')) src = src.replace(/\\\n/g, '');
  let corners = 0, parts = 0, names = 0, named = false;
  // values as OBJLoader splits them (/\s+/ after trim): space runs counted in a loop, stopping once past the limit
  const values = rest => {
    let n = 0, word = false;
    for (let i = 0; i < rest.length; i++) {
      const c = rest.charCodeAt(i), space = c === 32 || (c >= 9 && c <= 13) || c === 160 || c === 0xfeff || c === 0x1680 || (c >= 0x2000 && c <= 0x200a) || c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000;
      if (!space && !word && ++n > MAX_CORNERS) break;
      word = !space;
    }
    return Math.max(n, 1);
  };
  for (let p = 0; p < src.length;) {
    let e = src.indexOf('\n', p); if (e < 0) e = src.length;
    const line = src.slice(p, e).trimStart(), c = line.charAt(0); p = e + 1;
    // an object (o, g) or a material group (usemtl, even of the same material) followed by faces is drawn on its own
    if (c === 'o' || c === 'g' || line.startsWith('usemtl ')) { named = true; if (++names > MAX_NAMES) throw new Refusal(TOO_MANY_PARTS); continue; }
    if (c === 'f') corners += 3 * Math.max(0, values(line.slice(1)) - 2);
    else if (c === 'l') corners += 2 * Math.max(0, values(line.slice(1)) - 1);
    else if (c === 'p') corners += values(line.slice(1));
    else continue;
    if (corners > MAX_CORNERS) throw new Refusal(TOO_MANY);
    if (named && ++parts > MAX_NODES) throw new Refusal(TOO_MANY_PARTS);
    named = false;
  }
}
// A binary FBX read as FBXLoader's BinaryParser reads it: records until the footer, a record of offset 0 skipped (a
// null record: review, 4.74.1, one hid 8 million triangles), any array of a nonzero encoding unpacked
export function fbxArrays(d) {
  if (d.byteLength < 27 || text(d.subarray(0, 18)) !== 'Kaydara FBX Binary') return;
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength), wide = v.getUint32(23, true) >= 7500, head = wide ? 25 : 13;
  const num = o => wide ? Number(v.getBigUint64(o, true)) : v.getUint32(o, true);
  const size = d.byteLength, footer = p => size % 16 === 0 ? ((p + 176) & ~0xf) >= size : p + 176 >= size;
  const int64 = o => {                                     // FBXLoader's getInt64, so that ids match as it matches them
    let low = v.getUint32(o, true), high = v.getUint32(o + 4, true);
    if (high & 0x80000000) {
      high = ~high & 0xFFFFFFFF; low = ~low & 0xFFFFFFFF;
      if (low === 0xFFFFFFFF) high = (high + 1) & 0xFFFFFFFF;
      low = (low + 1) & 0xFFFFFFFF;
      return -(high * 0x100000000 + low);
    }
    return high * 0x100000000 + low;
  };
  const READ = {Y: o => v.getInt16(o, true), C: o => d[o], I: o => v.getInt32(o, true), F: o => v.getFloat32(o, true), D: o => v.getFloat64(o, true), L: int64};
  const KEEP = new Set(['Geometry', 'Deformer', 'Model', 'C', 'Order', ...ANIMATION]);
  const broken = () => new Refusal(BROKEN), shape = fbxShape();
  let total = 0, nodes = 0, packed = 0;
  const walk = (p, end, depth, parent, geometry, deformer, curve) => {
    if (depth > 64) throw broken();
    while (depth ? p < end : !footer(p)) {
      if (p + head > end) throw broken();
      const close = num(p), props = num(p + (wide ? 8 : 4)), nameLen = d[p + head - 1];
      if (close === 0) { p += head + nameLen; continue; }                // a null record: read on, as FBXLoader does
      if (close <= p || close > end || ++nodes > 2000000) throw broken();
      let q = p + head + nameLen;
      const raw = d.subarray(p + head, q), nul = raw.indexOf(0);           // a name, too, ends at its first NUL
      const name = text(nul < 0 ? raw : raw.subarray(0, nul)), keep = KEEP.has(name), vals = [];
      for (let i = 0; i < props; i++) {
        if (q >= close) throw broken();
        const t = String.fromCharCode(d[q++]);
        // every value is kept in its place (vals[i] is FBXLoader's propertyList[i]), and must end inside its record:
        // FBXLoader reads on from where a value ends, so a value read past its record's end, or an array whose stored
        // length is not what it holds, would set it reading from elsewhere (review, 4.74.1: both hid 8 million triangles)
        if (FBX_PLAIN[t]) { if (q + FBX_PLAIN[t] > close) throw broken(); vals.push(keep ? READ[t](q) : undefined); q += FBX_PLAIN[t]; }
        else if (t === 'S' || t === 'R') {
          if (q + 4 > close) throw broken();
          const n = v.getUint32(q, true);
          if (q + 4 + n > close) throw broken();
          if (keep && t === 'S') {                         // as FBXLoader's getString reads it: up to its first NUL
            const s = d.subarray(q + 4, q + 4 + n), nul = s.indexOf(0);
            vals.push(text(nul < 0 ? s : s.subarray(0, nul)));
          } else vals.push(undefined);
          q += 4 + n;
        } else if (FBX_ITEM[t]) {
          if (q + 12 > close) throw broken();
          const n = v.getUint32(q, true), zipped = v.getUint32(q + 4, true) !== 0, len = v.getUint32(q + 8, true), want = n * FBX_ITEM[t];
          q += 12;
          if (q + len > close || (!zipped && len !== want)) throw broken();
          vals.push(undefined);
          if (name === 'PolygonVertexIndex') shape.polygons(geometry, n);
          else if (name === 'Points') shape.points(n);
          else if (name === 'Indexes') shape.shape(geometry, n, deformer);
          else if (name === 'KeyTime' && parent === 'AnimationCurve') shape.keys(curve, n);
          if (zipped) {
            total += want;
            if (++packed > FBX_PACKED) throw new Refusal('This FBX is made of more than 25,000 packed parts, too many for the previewer. Download the model file to open it in a 3D program.');
            if (total > MAX_UNPACKED) throw new Refusal('This FBX would unpack to more than 160 MB, too much for the previewer. Download the model file to open it in a 3D program.');
            if (!inflatesTo(d.subarray(q, q + len), want)) throw new Refusal('Part of this FBX unpacks to more than it says, or is damaged: a file made that way can freeze a phone, so the previewer stopped. Download the model file to open it in a 3D program.', 'back');
          }
          q += len;
        } else throw broken();
      }
      // an id of an object FBXLoader links, and each end of a link, is a whole number in every file an exporter writes;
      // any other let ids that read alike stand for many objects (review, 4.74.1: 10.000001, 10.000002, ... all linked
      // as 10 made the work grow with their square), or hid a link from the count
      // A link of a property ("PO", "PP": Maya writes them for camera and light attributes) names that property third,
      // where FBXLoader takes the parent's id: it files the link under the name, where no lookup by id finds it, as it
      // does here (the name is no whole number), so the file opens (maya_node_attribute_zoo_7500_binary.fbx from ufbx)
      const whole = x => Number.isInteger(x) && Math.abs(x) < 1e21;      // from 1e21 String() writes 1e+21, which parseInt reads as 1
      const named = name === 'C' && (vals[0] === 'PO' || vals[0] === 'PP') && typeof vals[2] === 'string';
      if ((parent === 'Objects' && (name === 'Geometry' || name === 'Deformer') && !whole(vals[0]))
        || (parent === 'Connections' && name === 'C' && !(whole(vals[1]) && (whole(vals[2]) || named)))) throw broken();
      if (name === 'C') { if (parent === 'Connections') shape.link(vals[1], vals[2], vals[3]); }
      else if (name === 'Order') shape.order(vals[0]);
      else if (keep) shape.object(name, parent, vals[0], vals[2] ?? '');
      if (q < close) walk(q, close, depth + 1, name, name === 'Geometry' ? vals[0] : geometry, name === 'Deformer' ? vals[0] : deformer,
        name === 'AnimationCurve' && parent === 'Objects' ? vals[0] : undefined);
      p = close;
    }
  };
  walk(27, size, 0, '', undefined, undefined, undefined);
  shape.end();
}
