// Mnemosyne's model previewer (4.74.0, docs/mnemosyne-models.md): a 3D model from the library, drawn by three.js (MIT,
// vendor/THIRD-PARTY.md) only when something changes. Turn it with a drag or the arrow keys, read what it holds, swap a
// texture for this preview only, keep the model on this device. A model's own references (glTF uri, OBJ mtllib, MTL maps,
// FBX file names) resolve only inside the one file the library stores; anything else is refused, listed and never requested.
// URL: plugins/memory/reader/model.html?id=<64 hex>&revision=<64 hex>&format=glb|gltf|fbx|obj|stl|zip[&title=…][&eink=1]
// Without an id it lists the models this device keeps.
import * as THREE from './vendor/three/build/three.module.js';
import { OrbitControls } from './vendor/three/examples/jsm/controls/OrbitControls.js';
import { Inflate, Unzlib, strFromU8 } from './vendor/three/examples/jsm/libs/fflate.module.js';
import { Refusal, MAX_NODES, TOO_MANY_PARTS, MAX_CORNERS, MAX_BONE_SLOTS, TOO_MANY, TOO_MANY_BONES, drawCalls, checkDrawn, cutting } from './model-checks.js';

const HEX = /^[a-f0-9]{64}$/;
const FORMATS = ['glb', 'gltf', 'fbx', 'obj', 'stl', 'zip'];
const LABEL = {glb: 'GLB', gltf: 'glTF', fbx: 'FBX', obj: 'OBJ', stl: 'STL', zip: 'ZIP'};
const MODEL_FILE = /\.(glb|gltf|fbx|obj|stl)$/i;
const MB = 1048576, MAX_FILE = 40 * MB, MAX_UNPACKED = 160 * MB, MAX_FILES = 2000, MAX_IMAGE = 40 * MB;
const CACHE = 'mnemosyne-models-v1';                     // Cache Storage: one answer per model revision (Keep on this device)
const ZIPREF = 'mnemosyne-zip:/';                        // the loaders' path for references: never a real address
const EMPTY = 'data:application/octet-stream;base64,';   // what a refused or missing reference gets: nothing, from nowhere
const IMAGE = {png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp'};
const IMAGE_TYPES = [...new Set(Object.values(IMAGE))];
const DATA_TYPES = ['', 'application/octet-stream', 'application/gltf-buffer', ...IMAGE_TYPES];
const UNSUPPORTED = {KHR_draco_mesh_compression: 'Draco-compressed meshes', EXT_meshopt_compression: 'meshopt-compressed meshes',
  KHR_meshopt_compression: 'meshopt-compressed meshes', KHR_texture_basisu: 'KTX2 (Basis) textures'};

const $ = s => document.querySelector(s);
const query = new URLSearchParams(location.search);
const id = query.get('id') || '', revision = query.get('revision') || '', asked = query.get('format') || '';
const libraryTitle = (query.get('title') || '').replace(/\s+/g, ' ').trim().slice(0, 200);
const base = new URL('../../../', location.href);                  // <base>/ : this page is <base>/plugins/memory/reader/
const api = path => new URL('api/memory/' + path, base);
const modelURL = (i, r) => api('library/original.model?' + new URLSearchParams({id: i, revision: r})).href;
const libraryLink = new URL('memory', base).href;
const size = n => n < 1024 ? `${n} bytes` : n < MB ? `${Math.round(n / 1024)} KB` : `${(n / MB).toFixed(1)} MB`;
const number = n => Number(n).toLocaleString('en');
const when = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString(undefined, {dateStyle: 'medium', timeStyle: 'short'}); };

const SAY = {
  link: 'This link to a model is not complete. Open the model from the library.',
  offline: 'The library did not answer, so the model could not be downloaded. Try again when this device reaches the server.',
  gone: 'This model changed or is no longer in the library. Open it again from the library.',
  failed: 'The library could not send the model file. Try again in a moment.',
  broken: 'This model could not be opened: it may be damaged, or use something the previewer does not read. Download the model file to open it in a 3D program.',
  unsupported: 'The previewer cannot open how this model is compressed (see below). Download the model file to open it in a 3D program.',
  webgl: 'This browser cannot draw 3D here (WebGL is off or missing), so the model is not shown. What it holds is listed below.',
  lost: 'The 3D view stopped: the device took its graphics memory back. Choose Reset view to draw it again.',
  noKeep: 'This browser cannot keep models: open the library at its secure (https://) address to keep them on this device.',
  full: "This device's storage is full, so the model was not kept. Remove a kept model or free some space, then try again.",
  refused: 'This browser refused to keep the model (private browsing or a storage setting can stop it). Nothing was kept.',
  unchecked: 'The copy kept on this device cannot be checked while the library does not answer, so it was not opened. Try again when this device reaches the server.',
  changed: 'The copy kept on this device had changed since it was kept, so it was removed. The library did not answer, so the model could not be downloaded again: try again when this device reaches the server.',
  image: 'Choose a PNG, JPEG, WebP, GIF or BMP picture of up to 40 MB.',
  badImage: 'That picture could not be read. Choose another one.',
};
function say(msg, link = '') {
  const el = $('#say'); el.textContent = msg; el.hidden = !msg;
  const a = document.createElement('a');
  if (link === 'back') { a.href = libraryLink; a.textContent = 'Back to library'; el.append(' ', a); }
  if (link === 'download' && HEX.test(id) && HEX.test(revision)) { a.href = modelURL(id, revision); a.setAttribute('download', ''); a.textContent = 'Download the model file'; el.append(' ', a); }
}

// ---- e-ink: ?eink=1, or the library's Reading settings (the same key and "Automatic" test as page.js and reader.js)
const EINK_UA = ua => /\b(?:BOOX|Onyx)\b/i.test(ua) || /\b(?:NoteAir|NoteMax|Tab ?Ultra|Go ?10\.3|Palma|Poke ?\d|Nova ?(?:Air|Pro|\d)|Leaf ?\d)/.test(ua);
function einkWanted() {
  if (query.get('eink') === '1') return true;
  let mode = 'auto';
  try { mode = JSON.parse(localStorage.getItem('mnemosyne-reading-settings-v1') || '{}')?.eink || 'auto'; } catch (_) { /* default */ }
  return mode === 'on' || (mode === 'auto' && (matchMedia('(update: slow)').matches || matchMedia('(monochrome)').matches || EINK_UA(navigator.userAgent)));
}
const eink = einkWanted();
document.documentElement.classList.toggle('eink', eink);
const still = eink || matchMedia('(prefers-reduced-motion: reduce)').matches;     // nothing here moves on its own either way
$('#back').href = libraryLink;

// ---- references: only inside the one stored file ---------------------------------------------------------------
const dirOf = name => name.includes('/') ? name.slice(0, name.lastIndexOf('/')) : '';
const extOf = name => (/\.([a-z0-9]+)$/i.exec(name)?.[1] || '').toLowerCase();
const normal = path => path.split('/').filter(p => p && p !== '.').join('/');
const control = /[\u0000-\u001f\u007f]/;
const unsafeName = n => !n || control.test(n) || n.startsWith('/') || /^[A-Za-z]:/.test(n)
  || (n.endsWith('/') ? n.slice(0, -1) : n).split('/').some(p => p === '' || p === '.' || p === '..');
const modelsIn = names => names.filter(n => !n.endsWith('/') && !n.split('/').some(p => p.startsWith('.') || p === '__MACOSX') && MODEL_FILE.test(n)).sort();

// What a reference is (models.py classify, the same rules): data | found (a member) | missing | refused
function classify(ref, dir, files) {
  if (typeof ref !== 'string' || !ref) return {kind: 'refused', shown: '(not a file name)'};
  if (/^data:/i.test(ref)) {
    const type = ref.slice(5).split(',')[0].split(';')[0].trim().toLowerCase();
    return DATA_TYPES.includes(type) ? {kind: 'data'} : {kind: 'refused', shown: 'data:' + type.slice(0, 60)};
  }
  const shown = ref.slice(0, 200);
  if (control.test(ref)) return {kind: 'refused', shown: shown.replace(control, '?')};
  let rel = ref;
  try { rel = decodeURIComponent(ref); } catch (_) { /* a name with a bare % stays as it is */ }
  rel = rel.replace(/\\/g, '/');
  if (control.test(rel) || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(rel) || rel.startsWith('/') || rel.split('/').includes('..')) return {kind: 'refused', shown};
  const target = normal(dir ? dir + '/' + rel : rel);
  return files.has(target) ? {kind: 'found', name: target} : {kind: 'missing', shown: target};
}

// The loaders' URL modifier: ZIPREF<n>/<reference> resolves against folder n; a member becomes a blob URL of a safe type;
// data: of a safe type and this page's own blob: URLs pass; everything else gets EMPTY and is listed.
function resolver(ctx) {
  const blobFor = name => {
    if (!ctx.blobs.has(name)) {
      const url = URL.createObjectURL(new Blob([ctx.files.get(name)], {type: IMAGE[extOf(name)] || 'application/octet-stream'}));
      ctx.blobs.set(name, url); ctx.names.set(url, name);
    }
    return ctx.blobs.get(name);
  };
  const answer = (r, url) => {
    if (r.kind === 'data') return url;
    if (r.kind === 'found') return blobFor(r.name);
    ctx[r.kind].add(r.shown); return EMPTY;
  };
  return url => {
    if (url.startsWith(ZIPREF)) {
      const rest = url.slice(ZIPREF.length), cut = rest.indexOf('/'), dir = ctx.bases[Number(rest.slice(0, cut))];
      if (cut < 1 || dir === undefined) { ctx.refused.add(rest.slice(0, 200)); return EMPTY; }
      return answer(classify(rest.slice(cut + 1), dir, ctx.files), url);
    }
    if (url.startsWith('blob:' + location.origin + '/')) return url;           // made here (by a loader) from the file itself
    return answer(classify(url, '', ctx.files), url);                          // data:, or a remote or absolute name: refused
  };
}
const pathFor = (ctx, dir) => { let n = ctx.bases.indexOf(dir); if (n < 0) n = ctx.bases.push(dir) - 1; return `${ZIPREF}${n}/`; };

// ---- pictures: each decoded once, its size read first (4.74.2) ------------------------------------------------------
// Every picture a model names (a glTF image, by its uri or inside the file's buffers, an MTL map, an FBX texture, inside
// the file or the ZIP) is loaded here, not by three's TextureLoader, ImageBitmapLoader or TGALoader. Those decode a
// picture again for every texture that names it (review, 4.74.2: one TGA inside a 677 KB FBX, named by 40 Textures, was
// decoded 40 times and held the page 11.4 s and 2.76 GB; 150 glTF images of one 4096 × 4096 picture in 92 KB crashed
// the tab) and believe any size (a 4096 × 4096 TGA of one colour is 640 KB; eight PNGs of 8192 × 8192 hardly more).
// Here a picture is decoded once and shared by every texture that names it, by the address it resolves to and then by
// its bytes (glTF images of other buffer views that hold the same bytes), and its size is read before it is decoded:
// from its header (PNG, JPEG, GIF, BMP, WebP, TGA), then as the browser reads it, before any pixel is decoded.
// - A picture of more than 4096 pixels a side (the largest an honest model's maps usually are, and 64 MB once decoded)
//   is not decoded but listed, and the model opens without it.
// - So is one past eight such pictures' pixels for the whole model (134 million: one set of 4K PBR maps is four or five
//   pictures; 512 MB decoded). A TGA counts twice: TGALoader keeps its pixels in this page's memory as well as the GPU's
//   (eight TGAs of 4096 × 4096 held 724 MB of the page's own; now four at most, 268 MB).
// - Past 512 pictures in all, the rest are not fetched (review, 4.74.2: 20,000 pictures in a 7.6 MB FBX never finished
//   opening, 10,000 took 11 s). An honest model names tens, a large scene a few hundred; each costs about a
//   millisecond before its size is known, so 512 is half a second at most.
// - An FBX Texture that no material uses is never fetched: FBXLoader loads every Texture, used or not.
const MAX_SIDE = 4096, MAX_PIXELS = 8 * 4096 * 4096, MAX_PICTURES = 512;
function pictureSize(d, tga) {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength), n = d.length;
  if (tga) return n >= 18 ? [v.getUint16(12, true), v.getUint16(14, true)] : null;
  if (n >= 24 && v.getUint32(0) === 0x89504e47 && v.getUint32(12) === 0x49484452) return [v.getUint32(16), v.getUint32(20)];
  if (n >= 10 && v.getUint32(0) === 0x47494638) return [v.getUint16(6, true), v.getUint16(8, true)];
  if (n >= 26 && d[0] === 0x42 && d[1] === 0x4d) return [Math.abs(v.getInt32(18, true)), Math.abs(v.getInt32(22, true))];
  if (n >= 30 && v.getUint32(0) === 0x52494646 && v.getUint32(8) === 0x57454250) {
    const kind = text(d.subarray(12, 16));
    if (kind === 'VP8 ') return [v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff];
    if (kind === 'VP8L') { const b = v.getUint32(21, true); return [(b & 0x3fff) + 1, ((b >>> 14) & 0x3fff) + 1]; }
    if (kind === 'VP8X') return [(d[24] | d[25] << 8 | d[26] << 16) + 1, (d[27] | d[28] << 8 | d[29] << 16) + 1];
    return null;
  }
  if (n >= 4 && d[0] === 0xff && d[1] === 0xd8) {                      // a JPEG: its first frame header
    for (let p = 2; p + 9 < n;) {
      if (d[p] !== 0xff) return null;
      const m = d[p + 1];
      if (m === 0xff) { p++; continue; }
      if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) { p += 2; continue; }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [v.getUint16(p + 7), v.getUint16(p + 5)];
      p += 2 + v.getUint16(p + 2);
    }
  }
  return null;
}
// A short name for what a picture's bytes are, so that the same bytes at another address are decoded once
async function digest(d) {
  if (globalThis.crypto?.subtle) return [...new Uint8Array(await crypto.subtle.digest('SHA-256', d))].map(x => x.toString(16).padStart(2, '0')).join('');
  // Without SubtleCrypto: only a page not served securely (plain http:, as on a LAN address) has none. There two FNV-1a
  // style sums and the length stand in; a collision would only show one picture's pixels where another's were named in
  // the same model, never fetch, run or keep anything, and only a file built to collide could make one.
  let a = 0x811c9dc5, b = 0x01000193;
  for (let i = 0; i < d.length; i++) { a = Math.imul(a ^ d[i], 16777619); b = Math.imul(b ^ d[i], 2246822519) ^ (b >>> 13); }
  return `${d.length}.${a >>> 0}.${b >>> 0}`;
}
// The loader for every picture (manager.addHandler, and GLTFLoader's for pictures inside the file: gltfPictures): a
// texture at once, as three's loaders give, filled when its picture is decoded. Every texture of one picture shares one
// Source (one decode, one copy on the GPU); a picture asked for again, as a TGA or not, is the first one asked for.
class Pictures extends THREE.Loader {
  constructor(manager, ctx, TGALoader, tga) { super(manager); this.ctx = ctx; this.TGALoader = TGALoader; this.tga = tga; }
  load(url, onLoad, onProgress, onError) {
    if (this.path !== undefined) url = this.path + url;
    const full = this.manager.resolveURL(url), ctx = this.ctx;
    let e = ctx.pictures.get(full);
    const texture = e ? e.texture.clone() : this.tga ? new THREE.DataTexture() : new THREE.Texture();
    if (!e) {
      e = {texture, textures: [], waiting: [], done: false, apply: null, tga: this.tga, full, url};
      ctx.pictures.set(full, e);
      if (ctx.deferred) ctx.deferred.push(e); else this.start(e);
    }
    e.textures.push(texture);
    const settle = () => { if (e.apply) { e.apply(texture); onLoad?.(texture); } else onError?.(new Error('picture not loaded')); };
    if (e.done) queueMicrotask(settle); else e.waiting.push(settle);
    return texture;
  }
  // fetched and decoded now, or never (past MAX_PICTURES, or an FBX Texture no material uses: skip)
  start(e) {
    if (e.full === EMPTY) { this.finish(e); return; }            // a refused or missing name: listed already, nothing to load
    if (++this.ctx.started > MAX_PICTURES) { this.ctx.beyond++; this.finish(e); return; }
    this.decode(e);
  }
  skip(e) { this.finish(e); }
  // a blob: address GLTFLoader made for a picture inside the file is let go here when it gives no picture (GLTFLoader
  // lets it go only once a picture loads): a refused one would otherwise keep its bytes for as long as the page is open
  finish(e) {
    e.done = true;
    if (!e.apply && this.ctx.handed.delete(e.full)) URL.revokeObjectURL(e.full);
    for (const settle of e.waiting.splice(0)) settle();
  }
  async decode(e) {
    const ctx = this.ctx, manager = this.manager, {full, url} = e;
    manager.itemStart(full);
    const name = ctx.names.get(full) || (/^(blob|data):/i.test(url) ? `picture ${++ctx.unnamed} inside the model` : url.split('/').pop().slice(0, 200));
    const said = (w, h) => `${name} (${number(w)} × ${number(h)} pixels)`;
    const fits = (w, h) => {
      if (!(w > 0 && h > 0)) return false;
      if (w > MAX_SIDE || h > MAX_SIDE) { ctx.large.add(said(w, h)); return false; }
      const cost = w * h * (e.tga ? 2 : 1);                         // a TGA is held twice: in the page and on the GPU
      if (ctx.pixels + cost > MAX_PIXELS) { ctx.over.add(said(w, h)); return false; }
      ctx.pixels += cost; return true;
    };
    let made;
    try {
      let d = new Uint8Array(await (await fetch(full)).arrayBuffer());
      const sum = (e.tga ? 'tga ' : 'img ') + await digest(d), same = ctx.contents.get(sum);
      if (same) { e.apply = await same; return; }                  // the same bytes at another address: decoded once
      ctx.contents.set(sum, new Promise(ok => { made = ok; }));
      // every texture of the picture shares the first one's Source, which is labelled (onePerPicture: its size and name)
      const share = (fill, w, h) => { let source = null; return t => { fill(t); if (source) t.source = source; else { source = t.source; ctx.labels.set(source, {said: said(w, h), w, h}); } t.needsUpdate = true; }; };
      const head = pictureSize(d, e.tga);
      if (e.tga) {
        if (!head || !fits(...head)) return;
        const tga = new this.TGALoader(), data = tga.parse(d.buffer);
        e.apply = share(t => { tga._applyTexData(t, data); }, ...head);
        return;
      }
      d = null;                                                    // the image reads the picture from its address, not this copy
      if (head && !fits(...head)) return;                          // counted from its header, before it is loaded
      const img = new Image();
      await new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = full; });
      const w = img.naturalWidth, h = img.naturalHeight;            // as the browser reads it: nothing decoded yet
      if (head && (w > MAX_SIDE || h > MAX_SIDE || w * h > head[0] * head[1])) { ctx.unlike.add(said(w, h)); return; }  // larger than its header says
      if (!head && !fits(w, h)) return;
      await img.decode().catch(() => {});                          // decoded off this page's thread, once
      e.apply = share(t => { t.image = img; }, w, h);
    } catch (_) { /* not a picture the browser reads: the texture stays empty, as before */ } finally {
      made?.(e.apply);
      this.finish(e);
      if (e.apply) manager.itemEnd(full); else { manager.itemError(full); manager.itemEnd(full); }
    }
  }
}
// GLTFLoader loads a picture inside the file (an image of a buffer view, EXT_texture_webp and _avif too) with its own
// parser.textureLoader, not a handler; this plugin makes that loader Pictures, naming each picture by its image's name
function gltfPictures(pictures, ctx) {
  return parser => {
    parser.textureLoader = pictures;
    const load = parser.loadImageSource.bind(parser);
    parser.loadImageSource = (index, loader) => {
      const image = parser.json.images?.[index], label = typeof image?.name === 'string' && image.name ? image.name.slice(0, 200) : `image ${index + 1}`;
      if (loader !== pictures || image?.uri !== undefined) return load(index, loader);
      return load(index, {load: (url, ...rest) => {
        const full = pictures.manager.resolveURL(url);
        ctx.names.set(full, label); if (full.startsWith('blob:')) ctx.handed.add(full);
        return pictures.load(url, ...rest);
      }});
    };
    return {name: 'mnemosyne_pictures'};
  };
}
// three.js puts a picture on the GPU once for every way a texture of it is set up (its wrap, filters, flipY, mipmaps,
// colour space...: WebGLTextures' cache key), so one picture shared by many textures set up in many ways is uploaded as
// many times (review 3, 4.74.2: one 4096 × 4096 picture under 108 glTF samplers made 109 GPU textures and held the page
// 22.7 s from 90 KB; an FBX of one picture under 64 wrap settings, 64 textures and 13 s). Before the first frame, every
// texture of one picture takes the set-up of the first that uses it, all but its colour space (a colour map and a data
// map of one picture are drawn differently); a picture used in two colour spaces is uploaded twice, so it counts twice
// against the pixels a model may show (MAX_PIXELS), and past that its uses in the second are left out and listed. An
// honest model sets up a picture one way, or near enough (a tiling and a clamped use of one map: both now tile alike).
const UPLOAD = ['wrapS', 'wrapT', 'wrapR', 'magFilter', 'minFilter', 'anisotropy', 'internalFormat', 'format', 'type', 'generateMipmaps',
  'mipmapsAutoUpdate', 'premultiplyAlpha', 'flipY', 'unpackAlignment'];
function onePerPicture(root, ctx) {
  const first = new Map(), spaces = new Map();
  root.traverse(o => {
    for (const m of materialsOf(o)) for (const k of Object.keys(m)) {
      const t = m[k];
      if (!t?.isTexture || !t.source?.data) continue;
      const f = first.get(t.source);
      if (!f) { first.set(t.source, t); spaces.set(t.source, new Map()); } else for (const p of UPLOAD) t[p] = f[p];
      const uses = spaces.get(t.source);
      if (!uses.has(t.colorSpace)) uses.set(t.colorSpace, []);
      uses.get(t.colorSpace).push([m, k]);
    }
  });
  for (const [source, uses] of spaces) {
    if (uses.size < 2) continue;
    const label = ctx.labels.get(source), cost = (uses.size - 1) * (label ? label.w * label.h : 0);
    if (ctx.pixels + cost <= MAX_PIXELS) { ctx.pixels += cost; continue; }
    for (const list of [...uses.values()].slice(1)) for (const [m, k] of list) { m[k] = null; m.needsUpdate = true; }
    ctx.over.add(label ? label.said : 'a picture of this model');
  }
}
// FBX: only the pictures of Textures a material uses, once FBXLoader has built them all (ctx.deferred)
function fbxPictures(ctx, root, pictures) {
  const used = new Set();
  root.traverse(o => { for (const m of materialsOf(o)) for (const k of Object.keys(m)) if (m[k]?.isTexture) used.add(m[k]); });
  const waiting = ctx.deferred; ctx.deferred = null;
  for (const e of waiting) if (e.textures.some(t => used.has(t))) pictures.start(e); else pictures.skip(e);
}

// ---- reading the file --------------------------------------------------------------------------------------------
// A ZIP is read here, not by fflate's unzipSync: unzipSync believes each file's stated size and inflates its whole stream
// anyway, so a 1 MB ZIP stating small files that unpack to 1 GB froze the page for 7 s (review, 4.74.0). The central
// directory is counted and checked before anything is unpacked, and each file is unpacked a step at a time and stopped
// as soon as it passes its stated size. The same rules as models.py.
const ZIP_DAMAGED = 'This ZIP is damaged or incomplete, so it could not be opened.';
const INFLATE_STEP = 16384;    // compressed bytes per step: deflate unpacks at most about 1032 to 1, so a step overshoots by 17 MB at most
const u16 = (d, i) => d[i] | d[i + 1] << 8;
const u32 = (d, i) => (d[i] | d[i + 1] << 8 | d[i + 2] << 16) + d[i + 3] * 16777216;
const u64 = (d, i) => u32(d, i) + u32(d, i + 4) * 4294967296;
function zipEntries(d) {
  let e = d.length - 22;
  for (; e >= 0 && u32(d, e) !== 0x06054b50; e--) if (d.length - e > 65557) e = 0;
  if (e < 0) throw new Refusal(ZIP_DAMAGED);
  let count = u16(d, e + 10), at = u32(d, e + 16);
  if (e >= 20 && u32(d, e - 20) === 0x07064b50) {                           // ZIP64: the count and place are in its own record
    const z = u64(d, e - 12);
    if (z + 56 <= d.length && u32(d, z) === 0x06064b50) { count = u64(d, z + 32); at = u64(d, z + 48); }
  }
  if (count > MAX_FILES) throw new Refusal(`This ZIP holds more than ${MAX_FILES} files, too many for the previewer.`);
  const out = [];
  for (let i = 0; i < count; i++) {
    if (at + 46 > d.length || u32(d, at) !== 0x02014b50) throw new Refusal(ZIP_DAMAGED);
    const flags = u16(d, at + 8), method = u16(d, at + 10), nl = u16(d, at + 28), xl = u16(d, at + 30), cl = u16(d, at + 32);
    if (at + 46 + nl + xl + cl > d.length) throw new Refusal(ZIP_DAMAGED);
    let packed = u32(d, at + 20), size = u32(d, at + 24), local = u32(d, at + 42);
    if (packed === 0xffffffff || size === 0xffffffff || local === 0xffffffff) {     // ZIP64 sizes, in the extra field, in this order
      let x = at + 46 + nl, found = false;
      for (const end = x + xl; x + 4 <= end; x += 4 + u16(d, x + 2)) {
        if (u16(d, x) !== 1) continue;
        let p = x + 4; found = true;
        if (size === 0xffffffff) { size = u64(d, p); p += 8; }
        if (packed === 0xffffffff) { packed = u64(d, p); p += 8; }
        if (local === 0xffffffff) local = u64(d, p);
        break;
      }
      if (!found) throw new Refusal(ZIP_DAMAGED);
    }
    out.push({name: strFromU8(d.subarray(at + 46, at + 46 + nl), !(flags & 2048)).replace(/\\/g, '/'), flags, method, packed, size, local});
    at += 46 + nl + xl + cl;
  }
  return out;
}
function zipMember(d, f) {
  if (f.local + 30 > d.length || u32(d, f.local) !== 0x04034b50) throw new Refusal(ZIP_DAMAGED);
  const start = f.local + 30 + u16(d, f.local + 26) + u16(d, f.local + 28);
  if (start + f.packed > d.length) throw new Refusal(ZIP_DAMAGED);
  if (f.method === 0) {
    if (f.packed !== f.size) throw new Refusal(ZIP_DAMAGED);
    return d.slice(start, start + f.size);
  }
  const out = new Uint8Array(f.size);
  let got = 0, over = false;
  const inflate = new Inflate(chunk => {
    if (over || got + chunk.length > f.size) { over = true; return; }
    out.set(chunk, got); got += chunk.length;
  });
  try {
    for (let p = 0; p < f.packed && !over; p += INFLATE_STEP) {
      const end = Math.min(f.packed, p + INFLATE_STEP);
      inflate.push(d.subarray(start + p, start + end), end === f.packed);
    }
  } catch (_) { if (!over) throw new Refusal(ZIP_DAMAGED); }
  if (over) throw new Refusal(`A file in this ZIP unpacks to more than it says (${f.name.slice(0, 200).replace(control, '?')}): a ZIP made that way can freeze a phone, so the previewer stopped. Ask for the model again in an ordinary ZIP.`, 'back');
  if (got !== f.size) throw new Refusal(ZIP_DAMAGED);
  return out;
}
function unzip(bytes) {
  const list = zipEntries(bytes), seen = new Set(), keep = [];
  let declared = 0;
  for (const f of list) {                                                   // everything checked before anything is unpacked
    if (unsafeName(f.name)) throw new Refusal(`A file in this ZIP has a name that is not allowed: ${f.name.slice(0, 200).replace(control, '?')}.`);
    if (f.flags & 1) throw new Refusal('This ZIP is locked with a password, so the previewer cannot open it.');
    if (f.method !== 0 && f.method !== 8) throw new Refusal('This ZIP uses a kind of compression the previewer cannot open.');
    if (f.name.endsWith('/')) continue;
    if (seen.has(f.name.toLowerCase())) throw new Refusal(`This ZIP holds two files named ${f.name.slice(0, 200)}.`);
    seen.add(f.name.toLowerCase());
    declared += f.size;
    if (declared > MAX_UNPACKED) throw new Refusal('This ZIP would unpack to more than 160 MB, too much for the previewer. Download the model file to open it in a 3D program.');
    keep.push(f);
  }
  const models = modelsIn(keep.map(f => f.name));
  if (!models.length) throw new Refusal('This ZIP holds no model file.');
  if (models.length > 1) throw new Refusal('This ZIP holds more than one model, so the previewer cannot tell which to show.');
  const files = new Map(keep.map(f => [f.name, zipMember(bytes, f)]));
  return {files, main: models[0], unpacked: declared};
}

function cleanGltf(doc, notes) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Refusal(SAY.broken);
  for (const img of Array.isArray(doc.images) ? doc.images : []) {
    if (img && typeof img === 'object' && 'mimeType' in img && !IMAGE_TYPES.includes(img.mimeType)) img.mimeType = 'application/octet-stream';
  }
  for (const ext of Array.isArray(doc.extensionsRequired) ? doc.extensionsRequired : []) if (UNSUPPORTED[ext]) notes.add(UNSUPPORTED[ext]);
  // GLTFLoader makes an accessor with no data an array of zeros of its stated count: 268 bytes asked for 500 million
  // vertices and held the page 12 s (review, 4.74.0). What every accessor would make is counted first, sparse ones too.
  // a count GLTFLoader would coerce ("150000000") is refused, not counted as nothing (review: 281 bytes held it 100 s)
  let total = 0;
  const counted = n => { if (n === undefined) return 0; if (!Number.isSafeInteger(n) || n < 0) throw new Refusal(SAY.broken); return n; };
  const primitives = (Array.isArray(doc.meshes) ? doc.meshes : []).reduce((n, m) => n + (Array.isArray(m?.primitives) ? m.primitives.length : 0), 0);
  if ((Array.isArray(doc.nodes) && doc.nodes.length > MAX_NODES) || primitives > MAX_NODES)   // each is drawn on its own (review: 400,000 nodes used 867 MB, 600,000 primitives 746 MB)
    throw new Refusal(TOO_MANY_PARTS);
  // GLTFLoader binds a skeleton of every joint of a node's skin to each primitive of its mesh (bone slots: model-checks.js,
  // counted again once built), so they are counted before it builds them (review, 4.74.2: 10,000 × 10,000 from 698 KB)
  const list = x => Array.isArray(x) ? x : [], skins = list(doc.skins), meshes = list(doc.meshes);
  let slots = 0;
  for (const n of list(doc.nodes)) {
    if (!n || typeof n !== 'object' || !Number.isInteger(n.skin) || !Number.isInteger(n.mesh)) continue;
    if ((slots += list(skins[n.skin]?.joints).length * list(meshes[n.mesh]?.primitives).length) > MAX_BONE_SLOTS) throw new Refusal(TOO_MANY_BONES);
  }
  // GLTFLoader copies out every buffer view it reads (a slice of its buffer), so views that each span the same bytes are
  // copied once each (review 3, 4.74.2: 400 picture views over one 30 MB region of a 30 MB file crashed the tab). The
  // views of an honest file divide its buffers between them, so all of them together are held to what a file may unpack to.
  let views = 0;
  for (const v of list(doc.bufferViews)) {
    if (!v || typeof v !== 'object') continue;
    if ((views += counted(v.byteLength)) > MAX_UNPACKED) throw new Refusal('This model\'s buffer views add up to more than 160 MB, too much for the previewer. Download the model file to open it in a 3D program.');
  }
  for (const a of Array.isArray(doc.accessors) ? doc.accessors : []) {
    if (!a || typeof a !== 'object') continue;
    const item = (GLTF_ITEMS[a.type] || 16) * (GLTF_BYTES[a.componentType] || 4), sparse = a.sparse && typeof a.sparse === 'object' ? a.sparse : {};
    total += counted(a.count) * item + counted(sparse.count) * (item + 4);
    if (total > MAX_UNPACKED) throw new Refusal('This model describes more than 160 MB of geometry, too much for the previewer. Download the model file to open it in a 3D program.');
  }
  return doc;
}
const GLTF_ITEMS = {SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16}, GLTF_BYTES = {5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4};
const MAX_NAMES = 100000;
// The glTF the loader parses: its images' declared types limited to pictures (a blob it makes is never HTML or script)
function gltfInput(data, inner, notes) {
  const json = bytes => { try { return JSON.parse(new TextDecoder().decode(bytes).replace(/^﻿/, '')); } catch (_) { throw new Refusal(SAY.broken); } };
  if (inner === 'gltf') return JSON.stringify(cleanGltf(json(data), notes));
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (data.byteLength < 20 || view.getUint32(0, true) !== 0x46546C67 || view.getUint32(16, true) !== 0x4E4F534A) throw new Refusal(SAY.broken);
  const total = Math.min(view.getUint32(8, true), data.byteLength), length = view.getUint32(12, true);
  if (20 + length > total) throw new Refusal(SAY.broken);
  const js = new TextEncoder().encode(JSON.stringify(cleanGltf(json(data.subarray(20, 20 + length)), notes)));
  const padded = js.length + (-js.length & 3), rest = data.subarray(20 + length, total);
  const out = new Uint8Array(20 + padded + rest.length), w = new DataView(out.buffer);
  w.setUint32(0, 0x46546C67, true); w.setUint32(4, 2, true); w.setUint32(8, out.length, true);
  w.setUint32(12, padded, true); w.setUint32(16, 0x4E4F534A, true);
  out.set(js, 20); out.fill(0x20, 20 + js.length, 20 + padded); out.set(rest, 20 + padded);
  return out.buffer;
}
// OBJLoader and FBXLoader split a text file into lines: 160 MB of empty lines crashed the tab (review, 4.74.0). A text
// model is held to what a file of its own may be, and to a number of lines no honest file of that size has.
const MAX_LINES = 4000000, MAX_MATERIALS = 10000;
function plainText(bytes, what) {
  let lines = 0;
  for (let p = bytes.indexOf(10); p >= 0 && lines <= MAX_LINES; p = bytes.indexOf(10, p + 1)) lines++;
  if (bytes.byteLength > MAX_FILE || lines > MAX_LINES)
    throw new Refusal(`This ${what} is too large for the previewer once unpacked (more than 40 MB or 4 million lines). Download the model file to open it in a 3D program.`);
  return text(bytes);
}
const own = bytes => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
const text = bytes => new TextDecoder().decode(bytes);

// OBJLoader keeps a whole mtllib line as one name; the OBJ format allows several, separated by spaces (models.py _mtllibs).
// Only the start of a line is read, and at most LIBS names in all (review, 4.74.0: 5 million names froze the page 24 s)
const LIBS = 100, LISTED = 100;
function mtllibs(rest, dir, files) {
  rest = rest.slice(0, 4096).trim();
  if (!rest) return [];
  return classify(rest, dir, files).kind === 'found' || !rest.includes(' ') ? [rest] : rest.split(/\s+/, LIBS);
}

// FBXLoader unpacks a binary FBX's compressed arrays with no limit (unzlibSync). Each is checked first, as a ZIP member
// is: it must unpack to exactly its stated length, and all of them to at most 160 MB (review, 4.74.0: a 1 MB file that
// unpacked to 1 GB held the page 7 s)
// The arrays are zlib streams, as FBXLoader's unzlibSync reads them. Each check costs a 32 KB window, so their number
// is capped too (review, 4.74.0: 1.4 million tiny ones in 40 MB ran for minutes).
const FBX_ITEM = {f: 4, i: 4, d: 8, l: 8, b: 1, c: 1}, FBX_PLAIN = {Y: 2, C: 1, I: 4, F: 4, D: 8, L: 8}, FBX_PACKED = 25000;
function inflatesTo(src, size) {
  let got = 0, over = false;
  const inflate = new Unzlib(chunk => { got += chunk.length; if (got > size) over = true; });
  try {
    for (let p = 0; p < src.length && !over; p += INFLATE_STEP) inflate.push(src.subarray(p, Math.min(src.length, p + INFLATE_STEP)), p + INFLATE_STEP >= src.length);
  } catch (_) { return false; }
  return !over && got === size;
}
// What a model draws, counted before a loader builds it: one polygon or face of millions of corners is millions of
// triangles, whatever the file's size (review, 4.74.0: a 62 KB FBX and an 8 MB OBJ each took 2-3 GB)
const MAX_INDICES = 8000000;          // MAX_CORNERS and TOO_MANY: model-checks.js
// What FBXLoader builds from an FBX's objects, binary or text, before it builds any of it: each geometry's polygon
// indices, and again for every morph channel of a BlendShape on it (each rebuilds the geometry: review, 4.74.1: 30
// channels on a million quads took 49 s and 2.4 GB from 44 KB); Models (each is drawn on its own); NURBS curves, whose
// cost grows with their order squared and their points (an order of 1001 took 10 s from 20 KB, 2 million points 3.5 GB)
const MAX_ORDER = 16, MAX_CURVE_POINTS = 200000, MAX_REBUILDS = 20000;
const TOO_HEAVY = 'This model binds more than 8 million vertex weights to its bones, too many for the previewer. Download the model file to open it in a 3D program.';
const TOO_CURVED = 'This FBX has curves too detailed for the previewer to draw. Download the model file to open it in a 3D program.';
// Repeated links (4.74.2): FBXLoader keeps every link it reads, by its two ends and the first property it names (the
// link's type is dropped, and any property after the first), so a link repeated that way is walked again. An exporter
// may repeat one for a reason (a Material linked to its Model again for each slot it fills: FBXLoader builds the slots
// from the links in order), so a few are allowed, and counted one by one like any other link; past 64 of one link (a
// model of 64 slots of one material is far past an honest one) or 1,000 in all (hundreds of such models), it is refused.
const MAX_REPEAT = 64, MAX_REPEATS = 1000;
// Animations (review 3, 4.74.2): FBXLoader builds a track for every link of an AnimationCurveNode into an AnimationLayer,
// for every AnimationStack the layer is in, from the keys of the AnimationCurves linked to that node; so 64 allowed
// repeats of one link are 65 tracks (1.2 MB of 100,000 keys held the page over 10 minutes without a worker). A track's
// keys are matched one by one against each curve's keys (getKeyframeTrackValues' indexOf, sampleCurveValue), so its work
// grows with its keys squared. Counted per link, before FBXLoader reads the file, with or without the probe:
// - keys built into tracks: at most 4 million (each held three or four times over as it is built, about 200 MB; a
//   minute of motion capture at 30 frames a second on 60 bones is about a million);
// - keys squared, summed over the tracks (K² for a track of K keys over all its curves, the most its matching can take):
//   at most 10 billion. Measured on a desktop without a worker: 65 tracks of 30,000 keys (58 billion) took 3.4 s, 65 of
//   100,000 (650 billion) more than 10 minutes; curves of other times match more slowly, so 10 billion is a second or
//   a few at worst. That same minute of motion capture is about 5 billion;
// - and FBXLoader looks for each node's Model by walking every object of the scene, for every link into a layer: links
//   × Models at most 50 million (about half a second).
const MAX_KEYS = 4000000, MAX_KEY_WORK = 1e10, MAX_ANIM_WALK = 50000000;
const TOO_ANIMATED = 'This FBX has more animation than the previewer can build (more than 4 million keyframes, or tracks too long to match up). Download the model file to open it in a 3D program.';
const ANIMATION = new Set(['AnimationCurve', 'AnimationCurveNode', 'AnimationLayer', 'AnimationStack']);
const TOO_LINKED = 'This FBX repeats the same link between two objects far more often than 3D programs do: a file made that way can freeze a phone, so the previewer stopped. Download the model file to open it in a 3D program.';
function fbxShape() {
  const indices = new Map(), morphs = new Map(), shapes = new Map(), types = new Map(), clusters = new Map(), seen = new Map(), links = [];
  const kinds = new Map(), curveKeys = new Map();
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
    // Deformer), which FBXLoader turns into a weight for each, kept in a table per vertex. Those are held to a count of
    // their own (4.74.1 added them to the polygons', so a large honest skinned model read as too many triangles): the
    // probe's clock bounds their time, but not what the tables hold
    shape(geometry, n, deformer) {
      if (geometry === undefined) {
        if ((weights += n) > MAX_INDICES) throw new Refusal(TOO_HEAVY);
        if (deformer !== undefined) clusters.set(String(deformer), (clusters.get(String(deformer)) || 0) + n);
        return;
      }
      if ((total += n) > MAX_INDICES) throw new Refusal(TOO_MANY);
      const g = String(geometry); morphs.set(g, (morphs.get(g) || 0) + n);
    },
    // FBXLoader keeps every link it reads, so a Cluster linked into its Skin L times is walked L times (review, 4.74.2:
    // 64 KB made 48 million weights of a Cluster of 4 million): a link repeated as FBXLoader reads it (both ends and its
    // first property: MAX_REPEAT) is allowed a few times, and what links multiply is counted per link in end()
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
      // Skins (4.74.2): each Cluster linked into a Skin is a bone of it, with its weights; each link of the Skin to a
      // geometry builds those weights for it, and each link of that geometry to a Model binds a skeleton of those bones
      // (bone slots: model-checks.js, counted again once built). Counted per link, so a link repeated with another
      // property counts again, as FBXLoader reads it.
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
function fbxText(source) {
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
      if (parent === 'Objects' && (name === 'Geometry' || name === 'Deformer') && !(Number.isInteger(id) && Math.abs(id) < 1e21)) throw new Refusal(SAY.broken);
      shape.object(name, parent, id, attrs.length > 1 ? attrs[2] : '');
      stack.push({name, id}); indent++;
    } else if ((x = line.match(property))) {
      const name = unquoted(x[1]), value = unquoted(x[2]);
      if (name === 'a') array(value);
      else if (name === 'C' && stack[indent - 1]?.name === 'Connections') {
        const c = value.split(','), child = parseInt(c[1]), parent = parseInt(c[2]);
        if (!(Math.abs(child) < 1e21 && Math.abs(parent) < 1e21)) throw new Refusal(SAY.broken);
        shape.link(child, parent, c[3]?.trim().replace(/^"/, ''));         // its first property as FBXLoader reads it: one quote off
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
function objShape(source) {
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
function fbxArrays(d) {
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
  const broken = () => new Refusal(SAY.broken), shape = fbxShape();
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
      const whole = x => Number.isInteger(x) && Math.abs(x) < 1e21;      // from 1e21 String() writes 1e+21, which parseInt reads as 1
      if ((parent === 'Objects' && (name === 'Geometry' || name === 'Deformer') && !whole(vals[0]))
        || (parent === 'Connections' && name === 'C' && !(whole(vals[1]) && whole(vals[2])))) throw broken();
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

// FBXLoader's own work can grow with how an FBX's objects are linked rather than with its size (fbx-probe.js says how),
// past anything counted above. So an FBX is first read by a worker, off this page's thread, and the worker is stopped
// when it takes more than PROBE_MS; only a file it read in time is read here (the page then waits about as long as the
// worker took, once). Where this browser cannot start a module worker, the FBX is read here as before 4.74.2: every
// check above and cutting() still apply, but a file built this way can hold the page.
const PROBE_MS = 8000, PROBE_START_MS = 30000;
const TOO_SLOW = 'This model takes too long to read: the previewer stopped after 8 seconds so that this page stays usable. Download the model file to open it in a 3D program.';
function probe(buffer) {
  let worker;
  try { worker = new Worker(new URL('fbx-probe.js', import.meta.url), {type: 'module'}); } catch (_) { return Promise.resolve(null); }
  const made = performance.now();
  return new Promise((ok, fail) => {
    let timer = 0, still = 0, started = 0;
    const end = () => { clearTimeout(timer); clearTimeout(still); worker.terminate(); };
    timer = setTimeout(() => { end(); ok(null); }, PROBE_START_MS);         // the worker's own files did not load: as before
    worker.onerror = ev => { ev.preventDefault(); end(); if (started) fail(new Refusal(SAY.broken)); else ok(null); };
    worker.onmessageerror = () => { end(); fail(new Refusal(SAY.broken)); };
    worker.onmessage = ({data: m}) => {
      if (m?.ready && !started) {
        started = performance.now(); clearTimeout(timer); if (model.timing) model.timing.ready = Math.round(started - made);
        worker.postMessage(buffer, [buffer]);
        timer = setTimeout(() => { end(); fail(new Refusal(TOO_SLOW)); }, PROBE_MS);
        still = setTimeout(() => loading('Still reading the model. The previewer stops after 8 seconds.', 1, 1), 2000);
        loading('Reading the model', 1, 1);
        return;
      }
      end();
      if (m?.ok) ok({...m, waited: Math.round(performance.now() - started)});
      else if (m?.refusal) fail(new Refusal(m.refusal, m.link || undefined));
      else { console.warn('model previewer: the FBX probe said', m?.error); fail(new Refusal(SAY.broken)); }
    };
  });
}

const MAX_LIGHTS = 16;
async function parse(bytes, fmt) {
  let files = new Map(), main = '', unpacked = bytes.byteLength, inner = fmt;
  if (fmt === 'zip') { ({files, main, unpacked} = unzip(bytes)); inner = extOf(main); }
  const ctx = {files, bases: [], blobs: new Map(), names: new Map(), missing: new Set(), refused: new Set(), unsupported: new Set(),
    pictures: new Map(), contents: new Map(), labels: new Map(), handed: new Set(), unnamed: 0, large: new Set(), over: new Set(), unlike: new Set(), pixels: 0, started: 0, beyond: 0, deferred: null, made: [], lights: 0};
  model.refs = ctx; model.timing = null;
  const data = fmt === 'zip' ? files.get(main) : bytes, dir = dirOf(main);
  const manager = new THREE.LoadingManager();
  manager.setURLModifier(resolver(ctx));
  // the pictures OBJ, MTL and FBX name load after the model: counted once they have loaded or failed
  let busy = false, settle;
  const settled = new Promise(ok => { settle = ok; });
  manager.onStart = () => { busy = true; };
  manager.onLoad = () => { busy = false; settle(); };
  let pictures = null;
  if (inner !== 'stl') {                                    // every picture, in every format: Pictures (above)
    const {TGALoader} = await import('./vendor/three/examples/jsm/loaders/TGALoader.js');
    pictures = new Pictures(manager, ctx, TGALoader, false);
    manager.addHandler(/\.tga$/i, new Pictures(manager, ctx, TGALoader, true));
    manager.addHandler(/[\s\S]*/, pictures);
  }
  let root, animations = [], associations = null;
  if (inner === 'glb' || inner === 'gltf') {
    const input = gltfInput(data, inner, ctx.unsupported);
    if (ctx.unsupported.size) return {inner, main, unpacked, files: files.size || 1, root: null, animations};
    const {GLTFLoader} = await import('./vendor/three/examples/jsm/loaders/GLTFLoader.js');
    const gltf = await new Promise((ok, fail) => new GLTFLoader(manager).register(gltfPictures(pictures, ctx)).parse(input, pathFor(ctx, dir), ok, fail));
    root = gltf.scene || gltf.scenes?.[0]; animations = gltf.animations || []; associations = gltf.parser?.associations || null;
  } else if (inner === 'fbx') {
    const {FBXLoader} = await import('./vendor/three/examples/jsm/loaders/FBXLoader.js');
    const begun = performance.now();
    if (data.byteLength < 18 || text(data.subarray(0, 18)) !== 'Kaydara FBX Binary') fbxText(plainText(data, 'FBX'));
    fbxArrays(data);
    model.timing = {checks: Math.round(performance.now() - begun)};   // where an FBX's time went, for the tests (state())
    const probed = await probe(own(data));
    model.probe = probed;
    if (probed && probed.draws > MAX_NODES) throw new Refusal(TOO_MANY_PARTS);
    // FBXLoader makes a blob: address of every picture inside the file and never lets them go: kept, to be let go with
    // the model (dispose); its Textures' pictures are fetched once it has built the model, only those a material uses
    const make = URL.createObjectURL;
    ctx.deferred = [];
    URL.createObjectURL = blob => { const url = make.call(URL, blob); ctx.made.push(url); return url; };
    try { root = cutting(() => new FBXLoader(manager).parse(own(data), pathFor(ctx, dir))); } finally { URL.createObjectURL = make; }
    animations = root.animations || [];
    fbxPictures(ctx, root, pictures);
  } else if (inner === 'obj') {
    const [{OBJLoader}, {MTLLoader}] = await Promise.all([import('./vendor/three/examples/jsm/loaders/OBJLoader.js'),
      import('./vendor/three/examples/jsm/loaders/MTLLoader.js')]);
    const source = plainText(data, 'OBJ'), creators = [], read = new Set();
    let named = 0, mtlBytes = 0, materials = 0;
    objShape(source);
    for (const m of source.matchAll(/^[ \t]*mtllib[ \t]([^\r\n]*)/gm)) {             // never the whole file split into lines
      if (named >= LIBS) break;
      for (const lib of mtllibs(m[1], dir, files)) {
        if (++named > LIBS) break;
        const r = classify(lib, dir, files);
        if (r.kind !== 'found') { if (r.kind !== 'data') ctx[r.kind].add(r.shown); continue; }
        if (read.has(r.name)) continue;                     // one file named a hundred times is parsed once (review)
        read.add(r.name);
        const mtl = plainText(files.get(r.name), 'material file');
        mtlBytes += mtl.length; materials += (mtl.match(/^[ \t]*newmtl[ \t]/gim) || []).length;
        if (mtlBytes > MAX_FILE || materials > MAX_MATERIALS)      // preload() builds every material (review: a million took 859 MB)
          throw new Refusal('This model\'s material files are too large for the previewer (more than 40 MB or 10,000 materials). Download the model file to open it in a 3D program.');
        const c = new MTLLoader(manager).parse(mtl, pathFor(ctx, dirOf(r.name)));
        c.preload(); creators.push(c);
      }
    }
    const loader = new OBJLoader(manager);
    if (creators.length) loader.setMaterials({create: name => (creators.find(c => c.materialsInfo[name]) || creators[0]).create(name)});
    root = loader.parse(source);
  } else if (inner === 'stl') {
    const {STLLoader} = await import('./vendor/three/examples/jsm/loaders/STLLoader.js');
    const geometry = asciiStl(data) || binaryStl(data, STLLoader);
    if (!geometry.attributes.normal) geometry.computeVertexNormals();
    root = new THREE.Group();
    root.add(new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({name: 'STL surface', color: 0xb9b2a6, roughness: 0.8, metalness: 0,
      vertexColors: Boolean(geometry.hasColors)})));
  } else throw new Refusal(SAY.broken);
  if (drawCalls(root) > MAX_NODES) throw new Refusal(TOO_MANY_PARTS);
  checkDrawn(root);                                         // corners and bone slots, as built (model-checks.js)
  // a model's own lights are drawn with the previewer's: more than 16 made the view blank (review, 4.74.2: 3,000 FBX
  // point lights), so past that the previewer's light alone shows it, and that is said
  const lit = []; root.traverse(o => { if (o.isLight) lit.push(o); });
  if (lit.length > MAX_LIGHTS) { for (const l of lit) l.removeFromParent(); ctx.lights = lit.length; }
  if (busy) await Promise.race([settled, new Promise(ok => setTimeout(ok, 20000))]);
  onePerPicture(root, ctx);
  return {inner, main, unpacked, files: files.size || 1, root, animations, associations};
}

// An ASCII STL, read in one pass: STLLoader's lazy patterns take time growing with the square of a file that never closes
// its facets (review, 4.74.0: 655 KB took 34 s). STLLoader still reads a binary one; it decides the same way.
// Binary or ASCII is decided as the server decides (models.py _sniff): binary when its size is exactly what its
// triangle count says, otherwise ASCII when it starts with "solid" (after a byte order mark and spaces, in any case).
const exactStl = data => data.byteLength >= 84 && 84 + 50 * new DataView(data.buffer, data.byteOffset, 84).getUint32(80, true) === data.byteLength;
function binaryStl(data, STLLoader) {
  if (!exactStl(data)) throw new Refusal(SAY.broken);      // never left to STLLoader's own guess, which may read it as text
  return new STLLoader().parse(own(data));
}
function asciiStl(data) {
  if (exactStl(data) || !/^solid/i.test(text(data.subarray(0, 4096)).trimStart())) return null;
  const num = '([+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?)';
  const pattern = new RegExp(`(?:^|[ \\t])(?:facet[ \\t]+)?(normal|vertex)[ \\t]+${num}[ \\t]+${num}[ \\t]+${num}`, 'gim');
  const positions = [], normals = []; let nx = 0, ny = 0, nz = 0;
  for (const m of plainText(data, 'STL').matchAll(pattern)) {
    if (m[1].toLowerCase() === 'normal') { nx = +m[2]; ny = +m[3]; nz = +m[4]; continue; }
    positions.push(+m[2], +m[3], +m[4]); normals.push(nx, ny, nz);
  }
  const whole = positions.length - positions.length % 9;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions.slice(0, whole), 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normals.slice(0, whole), 3));
  return g;
}

// ---- what it holds -------------------------------------------------------------------------------------------------
const materialsOf = o => (Array.isArray(o.material) ? o.material : [o.material]).filter(Boolean);
// Counts that mean the same in every format (review, 4.74.0): a glTF mesh of several primitives is one mesh, as the file
// has it (three.js draws each primitive as a mesh of its own); a texture counts once it holds a picture, so a refused or
// missing one is not counted; vertices are as drawn, and OBJ, STL and FBX load with three for every triangle (said below).
function count(root, animations, associations = null) {
  let triangles = 0, vertices = 0; const meshes = new Set(), materials = new Set(), sources = new Map(), bones = new Set();
  root.traverse(o => {
    if (o.isBone) bones.add(o);
    if (o.isSkinnedMesh && o.skeleton) o.skeleton.bones.forEach(b => bones.add(b));
    if (!o.isMesh) return;
    const from = associations?.get(o)?.meshes;
    meshes.add(Number.isInteger(from) ? `gltf:${from}` : o);
    const g = o.geometry, pos = g?.attributes?.position, n = o.isInstancedMesh ? o.count : 1;
    if (pos) {
      let c = g.index ? g.index.count : pos.count;
      if (Number.isFinite(g.drawRange?.count)) c = Math.min(c, g.drawRange.count);
      triangles += Math.floor(c / 3) * n; vertices += pos.count * n;
    }
    for (const m of materialsOf(o)) {
      materials.add(m);
      for (const key of Object.keys(m)) {
        const t = m[key];
        if (!t || !t.isTexture || !t.source?.data || (t.isDataTexture && !t.source.data.data)) continue;   // a TGA not decoded: nothing
        const e = sources.get(t.source) || {source: t.source, textures: new Set(), usedBy: new Set(), name: ''};
        e.textures.add(t); e.usedBy.add(m.name || 'an unnamed material'); e.name = e.name || t.name;
        sources.set(t.source, e);
      }
    }
  });
  return {counts: {triangles, vertices, meshes: meshes.size, materials: materials.size, textures: sources.size, bones: bones.size, animations: animations.length},
    materials: [...materials], textures: [...sources.values()]};
}

// ---- the view ------------------------------------------------------------------------------------------------------
const model = {bytes: null, fmt: '', info: null, refs: null, counts: null, materials: [], textures: [], fromDevice: false, kept: false, probe: null, timing: null};
const canvas = $('#view');
let renderer = null, scene = null, camera = null, controls = null, root = null, studio = null, plain = null;
let frames = 0, pending = false, dirty = false, wireframe = false, plainLight = false, disposed = false, lastGpu = null, ro = null;

function draw() { renderer.render(scene, camera); }
function render() {
  if (!renderer || disposed) return;
  if (document.hidden) { dirty = true; return; }                     // nothing is drawn while the tab is hidden
  dirty = false; draw(); frames++;
}
function requestRender() {
  if (pending || !renderer) return;
  pending = true;
  requestAnimationFrame(() => { pending = false; render(); });
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && dirty) requestRender(); });

function makeRenderer() {
  try { renderer = new THREE.WebGLRenderer({canvas, antialias: !eink, powerPreference: 'low-power'}); }
  catch (_) { renderer = null; }
  if (!renderer) return false;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  canvas.addEventListener('webglcontextlost', ev => { ev.preventDefault(); say(SAY.lost); });
  canvas.addEventListener('webglcontextrestored', () => { say(''); requestRender(); });
  return true;
}

function lights() {
  studio = new THREE.Group(); plain = new THREE.Group();
  studio.add(new THREE.HemisphereLight(0xffffff, 0x8a8174, 1.6));
  const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(-1, 1.5, 1);          // over the viewer's left shoulder
  const aim = new THREE.Object3D(); aim.position.set(0, 0, -1); key.target = aim;
  camera.add(key, aim);
  studio.add(camera);
  plain.add(new THREE.AmbientLight(0xffffff, Math.PI));                                          // flat: each colour as it is
  plain.visible = false;
  scene.add(studio, plain);
}

function fit() {
  const box = new THREE.Box3().setFromObject(root), sphere = box.getBoundingSphere(new THREE.Sphere());
  const radius = sphere.radius > 0 && Number.isFinite(sphere.radius) ? sphere.radius : 1, center = sphere.center;
  const distance = radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.15;
  camera.near = distance / 100; camera.far = distance * 100; camera.updateProjectionMatrix();
  camera.position.copy(center).add(new THREE.Vector3(1, 0.75, 1.3).normalize().multiplyScalar(distance));
  controls.target.copy(center); controls.minDistance = radius * 0.05; controls.maxDistance = distance * 20;
  controls.update(); controls.saveState();
}

function resize() {
  if (!renderer) return;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); requestRender();
}

function show(parsed) {
  scene = new THREE.Scene();
  const dark = !eink && matchMedia('(prefers-color-scheme: dark)').matches;
  scene.background = new THREE.Color(eink ? 0xffffff : dark ? 0x262421 : 0xe9e4da);
  camera = new THREE.PerspectiveCamera(45, 1, 0.01, 1000);
  root = parsed.root; scene.add(root); lights();
  controls = new OrbitControls(camera, canvas);
  controls.enableDamping = false; controls.autoRotate = false; controls.screenSpacePanning = true;
  // e-ink: one still picture at the end of a drag; elsewhere every change is drawn (once per frame at most)
  controls.addEventListener('change', () => { if (!eink) requestRender(); });
  controls.addEventListener('end', () => { if (eink) requestRender(); });
  fit();
  ro = new ResizeObserver(resize); ro.observe(canvas); resize();
}

// The keys (on the focused view): arrows turn it 15°, Shift + arrows move it, + and − zoom, Home puts it back
const STEP = Math.PI / 12;
function orbit(dTheta, dPhi) {
  const offset = camera.position.clone().sub(controls.target), s = new THREE.Spherical().setFromVector3(offset);
  s.theta += dTheta; s.phi = Math.min(Math.PI - 0.01, Math.max(0.01, s.phi + dPhi));
  camera.position.copy(controls.target).add(offset.setFromSpherical(s)); camera.lookAt(controls.target);
}
function pan(dx, dy) {
  camera.updateMatrix();
  const d = camera.position.distanceTo(controls.target) * 0.1;
  const move = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 0).multiplyScalar(dx * d)
    .add(new THREE.Vector3().setFromMatrixColumn(camera.matrix, 1).multiplyScalar(dy * d));
  camera.position.add(move); controls.target.add(move);
}
function zoom(f) {
  const offset = camera.position.clone().sub(controls.target);
  const length = Math.min(controls.maxDistance, Math.max(controls.minDistance, offset.length() * f));
  camera.position.copy(controls.target).add(offset.setLength(length));
}
function resetView() { if (!controls) return; controls.reset(); requestRender(); }
canvas.addEventListener('keydown', ev => {
  if (!controls || ev.altKey || ev.ctrlKey || ev.metaKey) return;
  const k = ev.key;
  if (k === 'ArrowLeft') ev.shiftKey ? pan(-1, 0) : orbit(-STEP, 0);
  else if (k === 'ArrowRight') ev.shiftKey ? pan(1, 0) : orbit(STEP, 0);
  else if (k === 'ArrowUp') ev.shiftKey ? pan(0, 1) : orbit(0, -STEP);
  else if (k === 'ArrowDown') ev.shiftKey ? pan(0, -1) : orbit(0, STEP);
  else if (k === '+' || k === '=') zoom(0.8);
  else if (k === '-' || k === '_' || k === '−') zoom(1.25);
  else if (k === 'Home') { ev.preventDefault(); resetView(); return; }
  else return;
  ev.preventDefault(); controls.update(); requestRender();
});
$('#reset').addEventListener('click', resetView);
$('#wire').addEventListener('click', () => {
  wireframe = !wireframe;
  for (const m of model.materials) if ('wireframe' in m) m.wireframe = wireframe;
  $('#wire').textContent = wireframe ? 'Hide wireframe' : 'Show wireframe'; requestRender();
});
$('#light').addEventListener('click', () => {
  plainLight = !plainLight;
  if (studio) { studio.children.forEach(c => { if (!c.isCamera) c.visible = !plainLight; }); camera.children.forEach(c => { c.visible = !plainLight; }); plain.visible = plainLight; }
  $('#light').textContent = plainLight ? 'Use studio light' : 'Use plain light'; requestRender();
});

// ---- the side panel ------------------------------------------------------------------------------------------------
function factsList(parsed) {
  const c = model.counts, rows = [['Triangles', number(c.triangles)], ['Vertices', number(c.vertices)], ['Meshes', number(c.meshes)],
    ['Materials', number(c.materials)], ['Textures', number(c.textures)], ['Bones', number(c.bones)], ['Animations', number(c.animations)],
    ['Format', parsed.inner === model.fmt ? LABEL[model.fmt] : `${LABEL[parsed.inner]} in a ZIP`], ['File size', size(model.bytes.byteLength)]];
  if (model.fmt === 'zip') rows.push(['Unpacked', `${size(parsed.unpacked)} in ${number(parsed.files)} files`]);
  const dl = $('#counts'); dl.replaceChildren();
  for (const [k, v] of rows) { const dt = document.createElement('dt'), dd = document.createElement('dd'); dt.textContent = k; dd.textContent = v; dd.dataset.count = k.toLowerCase(); dl.append(dt, dd); }
  const drawn = ['obj', 'stl', 'fbx'].includes(parsed.inner), note = $('#count-note');     // their loaders give each triangle its own three
  note.hidden = !drawn;
  note.textContent = drawn ? `Vertices are counted as drawn. ${LABEL[parsed.inner]} models load with three vertices for each triangle, so the same model saved as GLB shows fewer.` : '';
}
// at most LISTED names each, then how many more (models.py LISTED)
const some = set => { const a = [...set]; return a.slice(0, LISTED).join(', ') + (a.length > LISTED ? `, and ${a.length - LISTED} more` : ''); };
function notesList() {
  const r = model.refs, items = [];
  if (r?.missing.size) items.push('Missing from its file, so not shown: ' + some(r.missing) + '.');
  if (r?.refused.size) items.push('Refused, never fetched (outside this file): ' + some(r.refused) + '.');
  if (r?.large.size) items.push(`Pictures too large for the previewer, so not shown (it shows pictures of up to ${number(MAX_SIDE)} × ${number(MAX_SIDE)} pixels): ${some(r.large)}.`);
  if (r?.over.size) items.push(`Pictures past what one model may show, so not shown (the previewer shows as many pixels in all as eight pictures of ${number(MAX_SIDE)} × ${number(MAX_SIDE)}, a TGA counting twice): ${some(r.over)}.`);
  if (r?.unlike.size) items.push(`Pictures larger than their files say, so not shown: ${some(r.unlike)}.`);
  if (r?.beyond) items.push(`This model names more than ${number(MAX_PICTURES)} pictures, so the previewer shows the first ${number(MAX_PICTURES)} and not the other ${number(r.beyond)}.`);
  if (r?.lights) items.push(`This model has ${number(r.lights)} lights of its own, more than the previewer draws (${MAX_LIGHTS}), so it is shown in the previewer's light.`);
  if (r?.unsupported.size) items.push(`The previewer cannot open ${[...r.unsupported].join(', ')}. Download the model file to open it in a 3D program.`);
  const ul = $('#note-list'); ul.replaceChildren(...items.map(t => { const li = document.createElement('li'); li.textContent = t; return li; }));
  $('#notes').hidden = !items.length;
}

const textureName = (e, n) => {
  if (e.name) {                    // GLTFLoader names a texture by its uri when it has no name: shown as the server shows it
    if (!/[\/%]/.test(e.name) || !/\.(png|jpe?g|webp|gif|bmp|tga|ktx2)$/i.test(e.name)) return e.name;   // a name of its own stays
    const last = e.name.split('/').pop();
    try { return decodeURIComponent(last); } catch (_) { return last; }
  }
  const src = e.source.data?.src || '', member = model.refs?.names.get(src);
  return member ? member.split('/').pop() : `Texture ${n + 1}`;
};
function texturesList() {
  const ul = $('#texture-list'); ul.replaceChildren();
  model.textures.forEach((e, n) => { e.label = textureName(e, n); });
  model.textures.forEach((e, n) => {
    const li = document.createElement('li'); li.className = 'tex'; li.dataset.texture = String(n);
    const name = document.createElement('span'); name.className = 'tex-name'; name.textContent = e.label;
    const img = e.source.data, meta = document.createElement('span'); meta.className = 'tex-meta';
    meta.textContent = `${img?.width ? `${img.width} × ${img.height} px · ` : ''}used by ${[...e.usedBy].join(', ')}`;
    const label = document.createElement('label'); label.textContent = 'Swap with';
    const select = document.createElement('select'); select.id = `swap-${n}`;
    model.textures.forEach((o, m) => { if (m !== n) select.add(new Option(`${o.label} (from this model)`, String(m))); });
    select.add(new Option('An image file on this device…', 'file'));
    label.append(select);
    const tools = document.createElement('div'); tools.className = 'tools';
    const swapButton = document.createElement('button'); swapButton.type = 'button'; swapButton.textContent = 'Swap texture'; swapButton.className = 'swap';
    const back = document.createElement('button'); back.type = 'button'; back.textContent = 'Put back'; back.className = 'put-back'; back.disabled = true;
    swapButton.setAttribute('aria-describedby', `tex-${n}`); back.setAttribute('aria-describedby', `tex-${n}`); name.id = `tex-${n}`;
    swapButton.addEventListener('click', () => {
      if (select.value === 'file') { pick = n; $('#texture-file').value = ''; $('#texture-file').click(); return; }
      const other = model.textures[Number(select.value)];
      if (other) swap(n, other.original || other.source.data, null);
    });
    back.addEventListener('click', () => putBack(n));
    tools.append(swapButton, back); li.append(name, meta, label, tools); ul.append(li);
  });
  $('#textures').hidden = !model.textures.length;
}
function refreshTexture(e) {
  for (const t of e.textures) { t.dispose(); t.needsUpdate = true; }          // a picture of another size needs new GPU storage
  e.source.needsUpdate = true; requestRender();
}
function release(e) {
  if (e.owned?.close) e.owned.close();
  if (e.ownedURL) URL.revokeObjectURL(e.ownedURL);
  e.owned = null; e.ownedURL = '';
}
function swap(n, image, owned, ownedURL = '') {
  const e = model.textures[n];
  if (!e || !image) return;
  if (!e.original) e.original = e.source.data;
  release(e); e.owned = owned; e.ownedURL = ownedURL;
  e.source.data = image; e.swapped = true; refreshTexture(e);
  const li = $(`#texture-list [data-texture="${n}"]`); li.querySelector('.put-back').disabled = false;
}
function putBack(n) {
  const e = model.textures[n];
  if (!e?.original) return;
  e.source.data = e.original; e.original = null; e.swapped = false; release(e); refreshTexture(e);
  const li = $(`#texture-list [data-texture="${n}"]`); li.querySelector('.put-back').disabled = true; li.querySelector('.swap').focus();
}
let pick = -1;
$('#texture-file').addEventListener('change', async () => {
  const file = $('#texture-file').files[0], n = pick; pick = -1;
  if (!file || n < 0) return;
  if (!IMAGE_TYPES.includes(file.type) || file.size > MAX_IMAGE) { say(SAY.image); return; }
  const like = model.textures[n]?.original || model.textures[n]?.source.data;
  try {
    if (typeof ImageBitmap !== 'undefined' && like instanceof ImageBitmap) {   // the same kind of picture the loader made
      const bitmap = await createImageBitmap(file, {premultiplyAlpha: 'none'}); swap(n, bitmap, bitmap);
    } else {
      const url = URL.createObjectURL(file), img = new Image(); img.src = url;
      try { await img.decode(); } catch (e) { URL.revokeObjectURL(url); throw e; }
      swap(n, img, null, url);
    }
    say('');
  } catch (_) { say(SAY.badImage); }
});

// ---- keeping it on this device ------------------------------------------------------------------------------------
const canKeep = () => typeof caches !== 'undefined' && window.isSecureContext;
const keepSay = msg => { $('#keep-say').textContent = msg; };
// A kept copy and the SHA-256 it was kept with (its own record of what it should be; review, 4.74.0)
async function keptCopy(url) {
  if (!canKeep()) return null;
  try {
    const res = await (await caches.open(CACHE)).match(url);
    if (!res) return null;
    const sha = (res.headers.get('X-Kept-Sha256') || '').toLowerCase();
    return {bytes: new Uint8Array(await res.arrayBuffer()), sha: HEX.test(sha) ? sha : ''};
  } catch (_) { return null; }
}
async function keptRows() {
  if (!canKeep() || !(await caches.has(CACHE))) return [];
  const cache = await caches.open(CACHE), rows = [];
  for (const req of await cache.keys()) {
    const res = await cache.match(req), u = new URL(req.url), h = res?.headers;
    if (!h) continue;
    let title = '';
    try { title = decodeURIComponent(h.get('X-Kept-Title') || ''); } catch (_) { /* shown without a title */ }
    rows.push({url: req.url, id: u.searchParams.get('id') || '', revision: u.searchParams.get('revision') || '', title: title || 'Model',
      format: h.get('X-Kept-Format') || '', bytes: Number(h.get('X-Kept-Bytes')) || 0, at: h.get('X-Kept-At') || ''});
  }
  return rows.filter(r => HEX.test(r.id) && HEX.test(r.revision) && FORMATS.includes(r.format)).sort((a, b) => b.at.localeCompare(a.at));
}
async function keptList() {
  const sec = $('#kept'), ul = $('#kept-list'); sec.hidden = false;
  if (!canKeep()) { $('#kept-say').textContent = SAY.noKeep; ul.replaceChildren(); return; }
  let rows = [];
  try { rows = await keptRows(); } catch (_) { $('#kept-say').textContent = SAY.refused; return; }
  const total = rows.reduce((n, r) => n + r.bytes, 0);
  $('#kept-say').textContent = rows.length ? `${rows.length} ${rows.length === 1 ? 'model' : 'models'} kept, ${size(total)} in all.`
    : 'No models are kept on this device yet. Open a model from the library and choose Keep on this device.';
  ul.replaceChildren(...rows.map(r => {
    const li = document.createElement('li'); li.className = 'kept-row';
    const what = document.createElement('span'); what.className = 'kept-what';
    const t = document.createElement('span'); t.className = 'kept-title'; t.textContent = r.title;
    const m = document.createElement('span'); m.className = 'kept-meta'; m.textContent = [LABEL[r.format], size(r.bytes), r.at && `kept ${when(r.at)}`].filter(Boolean).join(' · ');
    what.append(t, m);
    const open = document.createElement('a'); open.className = 'button'; open.textContent = 'Open';
    open.href = 'model.html?' + new URLSearchParams({id: r.id, revision: r.revision, format: r.format, title: r.title, ...(eink ? {eink: '1'} : {})});
    open.setAttribute('aria-label', `Open ${r.title}`);
    const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = 'Remove'; remove.setAttribute('aria-label', `Remove ${r.title} from this device`);
    remove.addEventListener('click', async () => { await forget(r.url); $('#kept-h').focus?.(); });
    li.append(what, open, remove); return li;
  }));
}
async function forget(url) {
  try { await (await caches.open(CACHE)).delete(url); } catch (_) { /* the list says what is still kept */ }
  if (url === modelURL(id, revision)) { model.kept = false; keepButton(); keepSay('Removed from this device.'); }
  await keptList();
}
function keepButton() { const b = $('#keep'); b.hidden = false; b.textContent = model.kept ? 'Remove from this device' : 'Keep on this device'; }
async function keep() {
  if (model.kept) return forget(modelURL(id, revision));
  if (!canKeep()) { keepSay(SAY.noKeep); return; }
  const n = model.bytes.byteLength;
  try {
    const est = await navigator.storage?.estimate?.();
    if (est && Number.isFinite(est.quota) && est.quota - (est.usage || 0) < n + MB) { keepSay(SAY.full); return; }
  } catch (_) { /* no estimate: try, and read the answer */ }
  try { await navigator.storage?.persist?.(); } catch (_) { /* best effort: the browser may still clear it under pressure */ }
  let sha;
  try { sha = await sha256(model.bytes); } catch (_) { keepSay(SAY.refused); return; }
  const headers = {'Content-Type': 'application/octet-stream', 'X-Kept-Bytes': String(n), 'X-Kept-Format': model.fmt, 'X-Kept-Sha256': sha,
    'X-Kept-Title': encodeURIComponent(($('#title').textContent || 'Model').slice(0, 200)), 'X-Kept-At': new Date().toISOString()};
  try { await (await caches.open(CACHE)).put(modelURL(id, revision), new Response(model.bytes, {headers})); }
  catch (e) { keepSay(e?.name === 'QuotaExceededError' ? SAY.full : SAY.refused); return; }
  model.kept = true; keepButton(); keepSay(`Kept on this device (${size(n)}). It opens from here next time, without downloading.`);
  await keptList();
}
$('#keep').addEventListener('click', keep);

// ---- opening -------------------------------------------------------------------------------------------------------
function loading(msg, got = 0, total = 0) {
  const box = $('#loading'), bar = $('#loading-bar');
  box.hidden = !msg; if (!msg) return;
  $('#loading-say').textContent = msg; bar.value = total ? Math.min(100, Math.round(got / total * 100)) : 100;
}
async function download(url) {
  const ctl = new AbortController();
  let res;
  try { res = await fetch(url, {signal: ctl.signal, credentials: 'same-origin', cache: 'no-store'}); } catch (_) { throw new Refusal(SAY.offline); }
  if (!res.ok) throw new Refusal(res.status === 400 || res.status === 404 ? SAY.gone : SAY.failed);
  const total = Number(res.headers.get('Content-Length')) || 0;
  const tooBig = n => new Refusal(`This model file is ${size(n)}; the previewer opens files up to 40 MB so a phone stays usable. Download the model file to open it in a 3D program.`);
  if (total > MAX_FILE) { ctl.abort(); throw tooBig(total); }
  const reader = res.body.getReader(), chunks = [];
  let got = 0, shown = -1;
  for (;;) {
    let part;
    try { part = await reader.read(); } catch (_) { throw new Refusal(SAY.offline); }
    if (part.done) break;
    got += part.value.byteLength;
    if (got > MAX_FILE) { ctl.abort(); throw tooBig(got); }
    chunks.push(part.value);
    const step = total ? Math.floor(got / total * (eink ? 10 : 100)) : 0;            // e-ink: a new line every tenth, not every chunk
    if (step !== shown) { shown = step; loading(`Downloading ${size(got)} of ${total ? size(total) : 'the model'}`, got, total); }
  }
  const out = new Uint8Array(got); let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.byteLength; }
  return out;
}
async function sha256(bytes) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...d].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function sourceInfo() {
  try {
    const res = await fetch(api('library/source?' + new URLSearchParams({id, revision})), {credentials: 'same-origin', cache: 'no-store'});
    return res.ok ? await res.json() : null;
  } catch (_) { return null; }
}

let ready;
// each mesh of several materials: the material of each of its runs of faces, by name (a material in two slots: 4.74.2)
const slotsOf = r => { const out = []; r?.traverse(o => { if (o.isMesh && Array.isArray(o.material)) out.push(o.geometry.groups.map(g => o.material[g.materialIndex]?.name ?? null)); }); return out; };
window.mnemosyneModel = {                     // for tests and the curious: what the previewer shows, read-only
  get ready() { return ready; },
  state: () => ({camera: camera ? camera.position.toArray() : null, target: controls ? controls.target.toArray() : null, frames,
    counts: model.counts, wireframe, plainLight, eink, still, webgl: Boolean(renderer), disposed, fromDevice: model.fromDevice, kept: model.kept,
    swapped: model.textures.filter(e => e.swapped).map(e => e.label), textures: model.textures.map(e => e.label),
    missing: [...(model.refs?.missing || [])], refused: [...(model.refs?.refused || [])], unsupported: [...(model.refs?.unsupported || [])],
    gpu: renderer ? {...renderer.info.memory} : lastGpu, probe: model.probe, timing: model.timing, slots: slotsOf(root)}),
  sample(x = 0.5, y = 0.5, r = 12) {           // the average colour of a square of the view, drawn now
    if (!renderer || disposed) return null;
    draw();
    const gl = renderer.getContext(), w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const side = r * 2, px = Math.max(0, Math.round(x * w) - r), py = Math.max(0, Math.round((1 - y) * h) - r), buf = new Uint8Array(side * side * 4);
    gl.readPixels(px, py, side, side, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    const sum = [0, 0, 0];
    for (let i = 0; i < buf.length; i += 4) { sum[0] += buf[i]; sum[1] += buf[i + 1]; sum[2] += buf[i + 2]; }
    return sum.map(s => Math.round(s / (side * side)));
  },
  dispose: () => dispose(),
};

async function open() {
  $('#title').textContent = libraryTitle || 'Model'; document.title = `${libraryTitle || 'Model'} · Mnemosyne`;
  $('#viewer').hidden = false; $('#side').hidden = false;
  const url = modelURL(id, revision), link = $('#download'); link.href = url; link.hidden = false;
  loading('Opening the model');
  const info = await sourceInfo();
  if (info?.title && !libraryTitle) { $('#title').textContent = info.title; document.title = `${info.title} · Mnemosyne`; }
  model.fmt = FORMATS.includes(info?.file_format) ? info.file_format : asked;
  // A kept copy opens only when it is what it was kept as, and what the library says, when the library answers;
  // with neither to check it against, it is not opened (review, 4.74.0: a changed copy opened while the library was away)
  let bytes = null;
  const copy = await keptCopy(url);
  if (copy) {
    const got = await sha256(copy.bytes), library = HEX.test(info?.original_sha256 || '') ? info.original_sha256 : '';
    if ((copy.sha && got !== copy.sha) || (library && got !== library)) {
      await forget(url);
      if (!info) throw new Refusal(SAY.changed, 'back');                     // a damaged copy: away, and download if the library is there
    } else if (!copy.sha && !library) throw new Refusal(SAY.unchecked, 'back');
    else bytes = copy.bytes;
  }
  model.fromDevice = Boolean(bytes); model.kept = Boolean(bytes);
  if (bytes) loading('Opening the copy kept on this device');
  else bytes = await download(url);
  model.bytes = bytes; loading('Opening the model', 1, 1);
  const parsed = await parse(bytes, model.fmt);
  $('#facts').hidden = false; keepButton();
  if (!parsed.root) {                                       // a compression the previewer does not decode: said, with the download
    loading(''); notesList(); $('#no-view').hidden = false; $('#no-view').textContent = SAY.unsupported; canvas.hidden = true;
    for (const b of ['#reset', '#wire', '#light']) $(b).disabled = true;
    $('#counts').replaceChildren(); return 'unsupported';
  }
  const c = count(parsed.root, parsed.animations, parsed.associations);
  model.counts = c.counts; model.materials = c.materials; model.textures = c.textures;
  factsList(parsed); notesList(); texturesList();
  if (model.fromDevice) keepSay('Opened the copy kept on this device.');
  loading('');
  if (!makeRenderer()) {
    canvas.hidden = true; $('#no-view').hidden = false; $('#no-view').textContent = SAY.webgl;
    for (const b of ['#reset', '#wire', '#light']) $(b).disabled = true;
    return 'counts-only';
  }
  show(parsed);
  return 'shown';
}

function dispose() {
  if (disposed) return;
  disposed = true; ro?.disconnect();
  root?.traverse(o => {
    o.geometry?.dispose?.();
    for (const m of materialsOf(o)) { for (const key of Object.keys(m)) if (m[key]?.isTexture) m[key].dispose(); m.dispose(); }
  });
  for (const e of model.textures) {
    if (e.original) { e.source.data = e.original; e.original = null; }
    release(e);
    if (typeof ImageBitmap !== 'undefined' && e.source.data instanceof ImageBitmap) e.source.data.close();
  }
  for (const url of [...model.refs?.blobs.values() || [], ...model.refs?.made || []]) URL.revokeObjectURL(url);
  model.refs?.blobs.clear();
  controls?.dispose();
  // what is left after the model's own geometries and textures: three.js's shared 2 KB lighting table, which goes with the context
  if (renderer) { const gl = renderer.getContext(); lastGpu = {...renderer.info.memory}; renderer.dispose(); renderer.forceContextLoss(); lastGpu.contextLost = gl.isContextLost(); renderer = null; }
  model.bytes = null;
}
addEventListener('pagehide', dispose);
addEventListener('pageshow', ev => { if (ev.persisted && disposed) location.reload(); });     // back from the history cache: draw anew
$('#back').addEventListener('click', dispose);

if (!id && !revision) {
  $('#title').textContent = 'Models kept on this device'; document.title = 'Models kept on this device · Mnemosyne';
  ready = keptList().then(() => 'kept-list');
} else if (!HEX.test(id) || !HEX.test(revision) || !FORMATS.includes(asked)) {
  $('#title').textContent = 'Model'; say(SAY.link, 'back'); ready = Promise.resolve('refused');
} else {
  ready = open().then(async r => { await keptList(); return r; }, async e => {
    loading('');
    say(e instanceof Refusal ? e.message : SAY.broken, e instanceof Refusal && (e.link || ((e.message === SAY.offline || e.message === SAY.gone) && 'back')) || 'download');
    if (!(e instanceof Refusal)) console.warn('model previewer:', e);
    $('#viewer').hidden = true; $('#side').hidden = true;
    await keptList(); return 'refused';
  });
}
