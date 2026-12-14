// A binary FBX 7400 writer for the previewer checks (library-models.test.js): nodes of [name, props, children]; props are
// ['I', n] | ['L', n] | ['S', 'text'] | ['D', x] | ['d'|'i', [..], packed] (packed: true, or the encoding flag to write)
const zlib = require('zlib');
function prop([t, v, packed]) {
  if (t === 'I') { const b = Buffer.alloc(5); b.write('I'); b.writeInt32LE(v, 1); return b; }
  if (t === 'L') { const b = Buffer.alloc(9); b.write('L'); b.writeBigInt64LE(BigInt(v), 1); return b; }
  if (t === 'D') { const b = Buffer.alloc(9); b.write('D'); b.writeDoubleLE(v, 1); return b; }
  if (t === 'S') { const s = Buffer.from(v, 'latin1'), b = Buffer.alloc(5); b.write('S'); b.writeUInt32LE(s.length, 1); return Buffer.concat([b, s]); }
  const raw = t === 'd' ? Buffer.from(new Float64Array(v).buffer) : Buffer.from(new Int32Array(v).buffer), data = packed ? zlib.deflateSync(raw) : raw;
  const b = Buffer.alloc(13); b.write(t); b.writeUInt32LE(v.length, 1); b.writeUInt32LE(packed === true ? 1 : packed || 0, 5); b.writeUInt32LE(data.length, 9);
  return Buffer.concat([b, data]);
}
function node([name, props, kids], at) {
  const ps = Buffer.concat(props.map(prop)), nm = Buffer.from(name), start = at + 13 + nm.length + ps.length;
  let body = [], p = start;
  for (const k of kids || []) { const b = node(k, p); body.push(b); p += b.length; }
  if (kids && kids.length) { body.push(Buffer.alloc(13)); p += 13; }
  const h = Buffer.alloc(13); h.writeUInt32LE(p, 0); h.writeUInt32LE(props.length, 4); h.writeUInt32LE(ps.length, 8); h[12] = nm.length;
  return Buffer.concat([h, nm, ps, ...body]);
}
function fbx(nodes) {
  const head = Buffer.concat([Buffer.from('Kaydara FBX Binary  \0'), Buffer.from([0x1a, 0]), Buffer.from(new Uint32Array([7400]).buffer)]);
  let p = head.length, out = [head];
  for (const n of nodes) { const b = node(n, p); out.push(b); p += b.length; }
  out.push(Buffer.alloc(13), Buffer.alloc(160));
  return Buffer.concat(out);
}
// one mesh of these vertices and polygon indices (a negative index, -(i + 1), closes a polygon), arrays compressed as
// every exporter writes them
const mesh = (vertices, indices, packed = true) => fbx([
  ['GlobalSettings', [], [['Version', [['I', 1000]]], ['Properties70', [], []]]],
  ['Objects', [], [
    ['Geometry', [['L', 1], ['S', 'Mesh\0\x01Geometry'], ['S', 'Mesh']], [
      ['Vertices', [['d', vertices, packed]]], ['PolygonVertexIndex', [['i', indices, packed]]]]],
    ['Model', [['L', 2], ['S', 'Mesh\0\x01Model'], ['S', 'Mesh']], [['Version', [['I', 232]]]]]]],
  ['Connections', [], [['C', [['S', 'OO'], ['L', 1], ['L', 2]]], ['C', [['S', 'OO'], ['L', 2], ['L', 0]]]]]]);
// one triangle
const triangle = (packed = true) => fbx([
  ['GlobalSettings', [], [['Version', [['I', 1000]]], ['Properties70', [], []]]],
  ['Objects', [], [
    ['Geometry', [['L', 1], ['S', 'Tri\0\x01Geometry'], ['S', 'Mesh']], [
      ['Vertices', [['d', [0, 0, 0, 1, 0, 0, 0, 1, 0], packed]]], ['PolygonVertexIndex', [['i', [0, 1, -3], packed]]]]],
    ['Model', [['L', 2], ['S', 'Tri\0\x01Model'], ['S', 'Mesh']], [['Version', [['I', 232]]]]]]],
  ['Connections', [], [['C', [['S', 'OO'], ['L', 1], ['L', 2]]], ['C', [['S', 'OO'], ['L', 2], ['L', 0]]]]]]);
// 4.74.2: what FBXLoader takes long to read, which the previewer's worker times (model-worker.js). One skin whose one
// cluster is linked to it n times, and one Model linked to the scene m times: FBXLoader looks for each of a Model's
// parents among all of a skin's clusters, n x m times (50,000 each, 4 MB, took 23 s in Node on a cloud runner)
const I4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const objectsOf = (objects, links) => fbx([
  ['GlobalSettings', [], [['Version', [['I', 1000]]], ['Properties70', [], []]]], ['Objects', [], objects],
  ['Connections', [], links.map(([c, p]) => ['C', [['S', 'OO'], ['L', c], ['L', p]]])]]);
const triGeometry = (extra = [], idx = [0, 1, -3]) => ['Geometry', [['L', 1], ['S', 'G\0\x01Geometry'], ['S', 'Mesh']],
  [['Vertices', [['d', [0, 0, 0, 1, 0, 0, 0, 1, 0], true]]], ['PolygonVertexIndex', [['i', idx, true]]], ...extra]];
const modelOf = (id, type = 'Mesh') => ['Model', [['L', id], ['S', 'M\0\x01Model'], ['S', type]], [['Version', [['I', 232]]]]];
function skinned(n, m) {
  const links = [[1, 2], [2, 0], [100, 1], [101, 100], [3, 101]];       // a bone (3) for the one cluster (101)
  for (let i = 0; i < n; i++) links.push([102, 100]);                    // and a cluster with no bone, n times
  for (let i = 0; i < m; i++) links.push([2, 0]);
  return objectsOf([triGeometry(), modelOf(2),
    ['Deformer', [['L', 100], ['S', 'S\0\x01Deformer'], ['S', 'Skin']], []],
    ['Deformer', [['L', 101], ['S', 'C\0\x01SubDeformer'], ['S', 'Cluster']], [['TransformLink', [['d', I4, false]]]]],
    ['Deformer', [['L', 102], ['S', 'D\0\x01SubDeformer'], ['S', 'Cluster']], [['TransformLink', [['d', I4, false]]]]],
    modelOf(3, 'LimbNode')], links);
}
// one mesh of n triangles and two materials, the material changing at every triangle: three.js draws each run apart
function striped(n) {
  const material = id => ['Material', [['L', id], ['S', 'm\0\x01Material'], ['S', '']], [['ShadingModel', [['S', 'phong']]]]];
  return objectsOf([triGeometry([['LayerElementMaterial', [['I', 0]], [['MappingInformationType', [['S', 'ByPolygon']]],
    ['ReferenceInformationType', [['S', 'IndexToDirect']]], ['Materials', [['i', Array.from({length: n}, (_, i) => i % 2), true]]]]]],
  Array.from({length: n}, () => [0, 1, -3]).flat()), modelOf(2), material(50), material(51)], [[1, 2], [2, 0], [50, 2], [51, 2]]);
}
module.exports = {fbx, mesh, triangle, skinned, striped};
