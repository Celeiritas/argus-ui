// The FBX probe (4.74.2, docs/mnemosyne-models.md): a module worker that reads an FBX with FBXLoader, as the previewer
// will, off the page's thread, so the page can stop it after a time limit (model.js probe()). Some FBX costs grow with
// how the file's objects are linked, not with its size: Skin Clusters each compared with every Model's links (a 7.8 MB
// file took 82 s), a skeleton bound once for every pair of links (118 KB, 12.7 s), an animation curve linked into its
// layer again and again (253 KB, 15 s). Counting each from the bytes did not converge; a clock does.
// It answers {ready} once loaded, then for the bytes it is sent {ok, ms, draws, corners, boneSlots, bones, tracks, keys}
// or {refusal, link} (a plain sentence) or {error}. What the model would draw (checkDrawn: corners and bone slots) is
// refused here too, so a file that reads fast but draws slowly is never read on the page. Nothing it builds leaves it:
// the page reads the file again once the probe has finished.
import { LoadingManager, Texture } from './vendor/three/build/three.module.js';
import { FBXLoader } from './vendor/three/examples/jsm/loaders/FBXLoader.js';
import { Refusal, cutting, drawCalls, checkDrawn } from './model-checks.js';

// A worker has no pictures to load and no window: every texture is an empty one, never fetched (the page loads the real
// ones, through its own checks), and an FBX camera's aspect falls back to a 1 × 1 window.
if (typeof self.window === 'undefined') self.window = {innerWidth: 1, innerHeight: 1};
const manager = new LoadingManager();
manager.addHandler(/[\s\S]*/, {path: '', setPath(p) { this.path = p; return this; }, load: () => new Texture()});

self.onmessage = ({data}) => {
  const t = performance.now();
  try {
    const root = cutting(() => new FBXLoader(manager).parse(data, ''));
    const {corners, boneSlots} = checkDrawn(root);
    let bones = 0, tracks = 0, keys = 0;
    root.traverse(o => { if (o.isBone) bones++; });
    for (const clip of root.animations || []) for (const track of clip.tracks) { tracks++; keys += track.times.length; }
    self.postMessage({ok: true, ms: Math.round(performance.now() - t), draws: drawCalls(root), corners, boneSlots, bones, tracks, keys});
  } catch (e) {
    self.postMessage(e instanceof Refusal ? {refusal: e.message, link: e.link || ''} : {error: String(e?.message || e).slice(0, 300)});
  }
};
self.postMessage({ready: true});
