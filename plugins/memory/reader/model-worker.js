// Mnemosyne's model previewer (4.74.2, docs/mnemosyne-models.md): an FBX is checked and read here first, by the same
// checks (model-fbx.js), FBXLoader and polygon cutting as the page, in a worker the page stops once the time limit has
// passed (model.js timed()). Its packed arrays are unpacked here to be checked, off the page.
// FBXLoader has cost paths that small crafted files multiply (skin clusters, skeleton binding, animation curves and
// layers: 13-82 s from 118 KB to 7.8 MB, reviews of 4.74.0 and 4.74.1); checking them one at a time did not converge.
// Here nothing is drawn and no picture is loaded: every texture is an empty one, and nothing is requested. What comes
// back is how many draw calls the model would take, or why it was refused.
import * as THREE from './vendor/three/build/three.module.js';
import { FBXLoader } from './vendor/three/examples/jsm/loaders/FBXLoader.js';
import { Refusal, cutting, fbxArrays } from './model-fbx.js';

globalThis.window ??= {innerWidth: 1, innerHeight: 1};      // FBXLoader reads a camera's aspect from the window's size
const EMPTY = 'data:application/octet-stream;base64,';
// every texture FBXLoader asks for, by any name, is an empty texture made here: no picture is fetched or decoded
const none = {path: '', setPath(p) { this.path = p; return this; }, load: () => new THREE.Texture()};

self.onmessage = ({data}) => {
  const manager = new THREE.LoadingManager();
  manager.setURLModifier(() => EMPTY);
  manager.addHandler(/[\s\S]*/, none);
  try {
    fbxArrays(new Uint8Array(data));
    const root = cutting(() => new FBXLoader(manager).parse(data, ''));
    // three.js draws a mesh once for each of its geometry's groups: FBXLoader makes a group wherever the material
    // changes from one polygon to the next (a million groups took about 0.9 s a frame: review 3 of 4.74.1)
    let draws = 0;
    root.traverse(o => { if (o.isMesh || o.isLine || o.isPoints) draws += Math.max(1, o.geometry?.groups?.length || 0); });
    self.postMessage({draws});
  } catch (e) {
    self.postMessage(e instanceof Refusal ? {refusal: e.message, link: e.link || ''} : {broken: true});
  }
};
self.postMessage({ready: true});
