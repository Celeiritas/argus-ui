// A binary FBX 7400 writer for the previewer checks (library-models.test.js): nodes of [name, props, children]; props are
// ['I', n] | ['L', n] | ['S', 'text'] | ['D', x] | ['R', bytes] | ['d'|'f'|'i'|'l', [..], packed] (packed: true, or the encoding flag to write)
const zlib = require('zlib');
function prop([t, v, packed]) {
  if (t === 'I') { const b = Buffer.alloc(5); b.write('I'); b.writeInt32LE(v, 1); return b; }
  if (t === 'L') { const b = Buffer.alloc(9); b.write('L'); b.writeBigInt64LE(BigInt(v), 1); return b; }
  if (t === 'D') { const b = Buffer.alloc(9); b.write('D'); b.writeDoubleLE(v, 1); return b; }
  if (t === 'R') { const b = Buffer.alloc(5); b.write('R'); b.writeUInt32LE(v.length, 1); return Buffer.concat([b, v]); }
  if (t === 'S') { const s = Buffer.from(v, 'latin1'), b = Buffer.alloc(5); b.write('S'); b.writeUInt32LE(s.length, 1); return Buffer.concat([b, s]); }
  const typed = {d: Float64Array, f: Float32Array, i: Int32Array}[t], raw = t === 'l' ? Buffer.from(new BigInt64Array(v.map(BigInt)).buffer) : Buffer.from(new typed(v).buffer);
  const data = packed ? zlib.deflateSync(raw) : raw;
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
// parents among all of a skin's clusters, n x m times (50,000 each, 4 MB, took 23 s in Node here but under 6 s on one CI runner; 200,000 each, 16 MB, is 16 times that)
const I4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const objectsOf = (objects, links) => fbx([
  ['GlobalSettings', [], [['Version', [['I', 1000]]], ['Properties70', [], []]]], ['Objects', [], objects],
  ['Connections', [], links.map(([c, p, prop]) => ['C', prop ? [['S', 'OP'], ['L', c], ['L', p], ['S', prop]] : [['S', 'OO'], ['L', c], ['L', p]]])]]);
const triGeometry = (extra = [], idx = [0, 1, -3]) => ['Geometry', [['L', 1], ['S', 'G\0\x01Geometry'], ['S', 'Mesh']],
  [['Vertices', [['d', [0, 0, 0, 1, 0, 0, 0, 1, 0], true]]], ['PolygonVertexIndex', [['i', idx, true]]], ...extra]];
const modelOf = (id, type = 'Mesh') => ['Model', [['L', id], ['S', 'M\0\x01Model'], ['S', type]], [['Version', [['I', 232]]]]];
function skinned(n, m) {
  const links = [[1, 2], [2, 0], [100, 1], [101, 100], [3, 101]];       // a bone (3) for the one cluster (101)
  // each repeat names another property, as FBXLoader keeps each: an exact repeat is refused at once (4.74.4)
  for (let i = 0; i < n; i++) links.push([102, 100, 'p' + i]);           // and a cluster with no bone, n times
  for (let i = 0; i < m; i++) links.push([2, 0, 'p' + i]);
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
// a skinned triangle whose bone moves in each of these clips (AnimationStacks, as Blender writes one per action and
// Maya one per take): a stack holds a layer, the layer the bone's translation (a curve node), the node a curve per axis
// of `keys` keyframes. FBX time counts 46,186,158,000 ticks a second.
function animated(clips, keys = 30) {
  const objects = [], links = [], props = [];
  const times = Array.from({length: keys}, (_, k) => k * 46186158000 / 30);
  clips.forEach((name, c) => {
    const stack = 300 + c, layer = 400 + c, node = 500 + c;
    objects.push(['AnimationStack', [['L', stack], ['S', name + '\0\x01AnimStack'], ['S', '']], [['Properties70', [], []]]],
      ['AnimationLayer', [['L', layer], ['S', 'BaseLayer\0\x01AnimLayer'], ['S', '']], []],
      ['AnimationCurveNode', [['L', node], ['S', 'T\0\x01AnimCurveNode'], ['S', '']], [['Properties70', [], []]]]);
    links.push([layer, stack], [node, layer]);
    props.push([node, 3, 'Lcl Translation']);
    ['X', 'Y', 'Z'].forEach((axis, a) => {
      const curve = 600 + c * 3 + a;
      objects.push(['AnimationCurve', [['L', curve], ['S', '\0\x01AnimCurve'], ['S', '']], [['Default', [['D', 0]]], ['KeyVer', [['I', 4009]]],
        ['KeyTime', [['l', times, true]]], ['KeyValueFloat', [['f', times.map((_, k) => a === c % 3 ? k / keys : 0), true]]]]]);
      props.push([curve, node, 'd|' + axis]);
    });
  });
  const base = [triGeometry(), modelOf(2), ['Deformer', [['L', 100], ['S', 'S\0\x01Deformer'], ['S', 'Skin']], []],
    ['Deformer', [['L', 101], ['S', 'C\0\x01SubDeformer'], ['S', 'Cluster']], [['Indexes', [['i', [0, 1, 2], false]]], ['Weights', [['d', [1, 1, 1], false]]],
      ['Transform', [['d', I4, false]]], ['TransformLink', [['d', I4, false]]]]], modelOf(3, 'LimbNode')];
  return fbx([
    ['GlobalSettings', [], [['Version', [['I', 1000]]], ['Properties70', [], []]]], ['Objects', [], [...base, ...objects]],
    ['Connections', [], [...[[1, 2], [2, 0], [100, 1], [101, 100], [3, 101], [3, 0], ...links].map(([c, p]) => ['C', [['S', 'OO'], ['L', c], ['L', p]]]),
      ...props.map(([c, p, what]) => ['C', [['S', 'OP'], ['L', c], ['L', p], ['S', what]]])]]]);
}
// 4.74.4 (from the review rounds of the parallel 4.74.2): what FBXLoader builds from links, not bytes. A scene of these objects and links (child, parent,
// the property an OP link names, and the link's type if not OO or OP)
const ROOT = ['GlobalSettings', [], [['Version', [['I', 1000]]], ['Properties70', [], []]]];
const scene = (objects, links) => fbx([ROOT, ['Objects', [], objects],
  ['Connections', [], links.map(([c, p, prop, type]) => ['C', prop ? [['S', type || 'OP'], ['L', c], ['L', p], ['S', prop]] : [['S', type || 'OO'], ['L', c], ['L', p]]])]]);
const ONE = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const geometry = (id, vertices, indices, extra = []) => ['Geometry', [['L', id], ['S', 'G\0\x01Geometry'], ['S', 'Mesh']],
  [['Vertices', [['d', vertices, true]]], ['PolygonVertexIndex', [['i', indices, true]]], ...extra]];
const modelNode = (id, type = 'Mesh', name = 'M') => ['Model', [['L', id], ['S', name + '\0\x01Model'], ['S', type]], [['Version', [['I', 232]]]]];
const skin = id => ['Deformer', [['L', id], ['S', 'Skin\0\x01Deformer'], ['S', 'Skin']], [['Version', [['I', 101]]]]];
const cluster = (id, indexes = [], weights = []) => ['Deformer', [['L', id], ['S', 'Cl\0\x01SubDeformer'], ['S', 'Cluster']],
  [...(indexes.length ? [['Indexes', [['i', indexes, false]]], ['Weights', [['d', weights, false]]]] : []), ['Transform', [['d', ONE, false]]], ['TransformLink', [['d', ONE, false]]]]];
const TRI = [0, 0, 0, 1, 0, 0, 0, 1, 0];
// n links of the same child to the same parent, each naming another property, so that none repeats another as FBXLoader
// reads them (4.74.2 allows 64 repeats of one link and 1,000 in all: `repeats`); FBXLoader keeps each
const relinked = (child, parent, n) => Array.from({length: n}, (_, i) => [child, parent, 'p' + i]);
// buildSkeleton compares each parent link of each Model with each Cluster of each Skin: a Model linked to the root
// `parents` times, a Cluster linked to its Skin `clusters` times
const skinLinks = (parents, clusters) => scene([geometry(1, TRI, [0, 1, -3]), modelNode(2), skin(10), cluster(11)],
  [[1, 2], [10, 1], ...relinked(2, 0, parents), ...relinked(11, 10, clusters)]);
// bindSkeleton binds a Skeleton for every pair of a Skin's links to a geometry and that geometry's links to a Model
const bindLinks = n => scene([geometry(1, TRI, [0, 1, -3]), modelNode(2), modelNode(3, 'LimbNode', 'B'), skin(10), cluster(11)],
  [[2, 0], [3, 11], ...relinked(1, 2, n), ...relinked(10, 1, n), ...relinked(11, 10, n)]);
// an animation curve of `keys` keys on one curve node, linked into its layer `times` times: each link is a track of its own
const animation = (keys, curveNode = 40) => [
  ['AnimationStack', [['L', 30], ['S', 'Take\0\x01AnimStack'], ['S', '']], []],
  ['AnimationLayer', [['L', 31], ['S', 'Base\0\x01AnimLayer'], ['S', '']], []],
  ['AnimationCurveNode', [['L', curveNode], ['S', 'T\0\x01AnimCurveNode'], ['S', '']], []],
  ['AnimationCurve', [['L', 50], ['S', '\0\x01AnimCurve'], ['S', '']], [['KeyTime', [['d', Array.from({length: keys}, (_, i) => i * 46186158000 / 30), true]]],
    ['KeyValueFloat', [['d', Array.from({length: keys}, (_, i) => Math.sin(i)), true]]]]]];
const animLinks = (keys, times) => scene([geometry(1, TRI, [0, 1, -3]), modelNode(2), ...animation(keys)],
  [[1, 2], [2, 0], [31, 30], [40, 2, 'Lcl Translation'], [50, 40, 'd|X'], ...relinked(40, 31, times)]);
// `triangles` triangles whose material alternates between two: FBXLoader makes a geometry group (a draw) of each
const materialGroups = triangles => scene([
  geometry(1, TRI, Array.from({length: triangles}, () => [0, 1, -3]).flat(), [['LayerElementMaterial', [['I', 0]], [['MappingInformationType', [['S', 'ByPolygon']]],
    ['ReferenceInformationType', [['S', 'IndexToDirect']]], ['Materials', [['i', Array.from({length: triangles}, (_, i) => i % 2), true]]]]]]),
  modelNode(2), ['Material', [['L', 5], ['S', 'A\0\x01Material'], ['S', '']], [['ShadingModel', [['S', 'phong']]]]],
  ['Material', [['L', 6], ['S', 'B\0\x01Material'], ['S', '']], [['ShadingModel', [['S', 'phong']]]]]],
  [[1, 2], [2, 0], [5, 2], [6, 2]]);
// a Skin Cluster of `n` vertex weights (all on vertex 0), packed
const skinWeights = n => scene([geometry(1, TRI, [0, 1, -3]), modelNode(2), modelNode(3, 'LimbNode', 'B'), skin(10),
  ['Deformer', [['L', 11], ['S', 'Cl\0\x01SubDeformer'], ['S', 'Cluster']], [['Indexes', [['i', new Array(n).fill(0), true]]], ['Weights', [['d', new Array(n).fill(1), true]]],
    ['Transform', [['d', ONE, false]]], ['TransformLink', [['d', ONE, false]]]]]], [[1, 2], [2, 0], [10, 1], [11, 10], [3, 11]]);
// an honest rigged model: a quad skinned to two bones, the second moved by a 30-key animation
const rigged = (more = []) => scene([geometry(1, [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], [0, 1, 2, -4]), modelNode(2), modelNode(3, 'LimbNode', 'Hip'), modelNode(4, 'LimbNode', 'Knee'),
  skin(10), cluster(11, [0, 1], [1, 1]), cluster(12, [2, 3], [1, 1]), ...animation(30)],
  [[1, 2], [2, 0], [3, 0], [4, 3], [10, 1], [11, 10], [12, 10], [3, 11], [4, 12], [31, 30], [40, 4, 'Lcl Translation'], [50, 40, 'd|X'], [40, 31], ...more]);
// 4.74.2, what it takes to draw once built. `meshes` Models sharing one geometry skinned to `bones` bones: FBXLoader
// binds a skeleton of every bone to each (bone slots: meshes × bones)
const sharedSkin = (meshes, bones) => {
  const objects = [geometry(1, TRI, [0, 1, -3]), skin(10)], links = [[10, 1]];
  for (let i = 0; i < meshes; i++) { objects.push(modelNode(100000 + i)); links.push([1, 100000 + i], [100000 + i, 0]); }
  for (let j = 0; j < bones; j++) { objects.push(modelNode(200000 + j, 'LimbNode', 'B'), cluster(300000 + j, [0], [1])); links.push([300000 + j, 10], [200000 + j, 300000 + j], [200000 + j, 0]); }
  return scene(objects, links);
};
// one geometry of `triangles` triangles drawn by `meshes` Models
const reused = (meshes, triangles) => scene([geometry(1, TRI, Array.from({length: triangles}, () => [0, 1, -3]).flat()),
  ...Array.from({length: meshes}, (_, i) => modelNode(100 + i))], Array.from({length: meshes}, (_, i) => [[1, 100 + i], [100 + i, 0]]).flat());
// `lights` light Models, all of one light attribute, next to a triangle
const lit = lights => scene([geometry(1, TRI, [0, 1, -3]), modelNode(2), ['NodeAttribute', [['L', 3], ['S', 'L\0\x01NodeAttribute'], ['S', 'Light']], [['TypeFlags', [['S', 'Light']]]]],
  ...Array.from({length: lights}, (_, i) => modelNode(100 + i, 'Light', 'L'))], [[1, 2], [2, 0], ...Array.from({length: lights}, (_, i) => [[3, 100 + i], [100 + i, 0]]).flat()]);
// a Skin Cluster of `n` weights (packed) linked into its Skin `times` times, each link naming another property (or, with
// `same`, written alike)
const relinkedWeights = (n, times, same = false) => scene([geometry(1, TRI, [0, 1, -3]), modelNode(2), modelNode(3, 'LimbNode', 'B'), skin(10),
  ['Deformer', [['L', 11], ['S', 'Cl\0\x01SubDeformer'], ['S', 'Cluster']], [['Indexes', [['i', new Array(n).fill(0), true]]], ['Weights', [['d', new Array(n).fill(1), true]]],
    ['Transform', [['d', ONE, false]]], ['TransformLink', [['d', ONE, false]]]]]], [[1, 2], [2, 0], [10, 1], [3, 11], [3, 0], ...(same ? Array(times).fill([11, 10]) : relinked(11, 10, times))]);
// a link written twice, exactly: the honest rigged model with its first Cluster linked into its Skin again
const twice = () => rigged([[11, 10]]);
// pictures inside an FBX: `uses` Textures (each of its own Material and Model) of one embedded picture (a Video's
// Content) named `file`, or `pictures` Videos of the same bytes (or of bytes[v] named file[v], given lists), each used
// once; with `unused`, the Textures are linked to no Material; with `wrapped`, Texture i is set to wrap (or clamp) its
// picture as the two low bits of i say (WrapModeU, WrapModeV: four set-ups of one picture)
const pictured = (bytes, file, uses = 1, pictures = 1, unused = false, wrapped = false) => {
  const uv = ['LayerElementUV', [['I', 0]], [['MappingInformationType', [['S', 'ByPolygonVertex']]], ['ReferenceInformationType', [['S', 'Direct']]], ['UV', [['d', [0, 0, 1, 0, 0, 1], true]]]]];
  const objects = [geometry(1, TRI, [0, 1, -3], [uv])], links = [], nameOf = v => Array.isArray(file) ? file[v] : v + file;
  for (let v = 0; v < pictures; v++) objects.push(['Video', [['L', 7000 + v], ['S', 'V\0\x01Video'], ['S', 'Clip']], [['RelativeFilename', [['S', nameOf(v)]]], ['Content', [['R', Array.isArray(bytes) ? bytes[v] : bytes]]]]]);
  for (let i = 0; i < Math.max(uses, pictures); i++) {
    objects.push(modelNode(1000 + i), ['Material', [['L', 2000 + i], ['S', 'A\0\x01Material'], ['S', '']], [['ShadingModel', [['S', 'phong']]]]],
      ['Texture', [['L', 3000 + i], ['S', 'T\0\x01Texture'], ['S', '']], [['FileName', [['S', nameOf(i % pictures)]]], ['RelativeFilename', [['S', nameOf(i % pictures)]]],
        ...(wrapped ? [['Properties70', [], [['P', [['S', 'WrapModeU'], ['S', 'enum'], ['S', ''], ['S', ''], ['I', i & 1]]], ['P', [['S', 'WrapModeV'], ['S', 'enum'], ['S', ''], ['S', ''], ['I', (i >> 1) & 1]]]]]] : [])]]);
    links.push([1, 1000 + i], [1000 + i, 0], [2000 + i, 1000 + i], [7000 + i % pictures, 3000 + i]);
    if (!unused) links.push([3000 + i, 2000 + i, 'DiffuseColor']);
  }
  return scene(objects, links);
};
// repeated links (4.74.2, review 2), as FBXLoader reads them: by both ends and the first property, the type dropped.
// An animation curve node linked into its layer `times` times, each link of another type ('O0', 'O1', …)
const typedLinks = (keys, times) => scene([geometry(1, TRI, [0, 1, -3]), modelNode(2), ...animation(keys)],
  [[1, 2], [2, 0], [31, 30], [40, 2, 'Lcl Translation'], [50, 40, 'd|X'], ...Array.from({length: times}, (_, i) => [40, 31, null, 'O' + i])]);
// `pairs` Materials each linked to one Model `times` times: each is `times` slots of the Model (FBXLoader builds its
// slots from its links in order)
const repeats = (pairs, times) => scene([geometry(1, TRI, [0, 1, -3]), modelNode(2),
  ...Array.from({length: pairs}, (_, i) => ['Material', [['L', 100 + i], ['S', 'M' + i + '\0\x01Material'], ['S', '']], [['ShadingModel', [['S', 'phong']]]]])],
  [[1, 2], [2, 0], ...Array.from({length: pairs}, (_, i) => Array(times).fill([100 + i, 2])).flat()]);
// an honest model of three triangles in a row whose materials are A, B and A again: A is linked to the Model twice, so
// that it fills its first and third slots (an exporter writes it so)
const twoSlots = () => scene([
  geometry(1, [0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0, 0, 3, 0, 0, 2, 1, 0, 4, 0, 0, 5, 0, 0, 4, 1, 0], [0, 1, -3, 3, 4, -6, 6, 7, -9], [['LayerElementMaterial', [['I', 0]],
    [['MappingInformationType', [['S', 'ByPolygon']]], ['ReferenceInformationType', [['S', 'IndexToDirect']]], ['Materials', [['i', [0, 1, 2], false]]]]]]),
  modelNode(2), ['Material', [['L', 5], ['S', 'A\0\x01Material'], ['S', '']], [['ShadingModel', [['S', 'phong']]]]],
  ['Material', [['L', 6], ['S', 'B\0\x01Material'], ['S', '']], [['ShadingModel', [['S', 'phong']]]]]],
  [[1, 2], [2, 0], [5, 2], [6, 2], [5, 2]]);
module.exports = {fbx, mesh, triangle, skinned, striped, animated, scene, skinLinks, bindLinks, animLinks, materialGroups, skinWeights, rigged, twice, sharedSkin,
  reused, lit, relinkedWeights, pictured, typedLinks, repeats, twoSlots};
