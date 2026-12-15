# Mnemosyne: 3D models in the library (4.74.0)

The library keeps 3D models as sources of kind **model**, and opens any of them in a previewer that runs on the
phone as well as on a PC: turn around the model, zoom and pan, read what it holds (triangles, vertices, meshes,
materials, textures, bones, animations, file size), swap a texture for a look without changing the file, and keep
chosen models on {{PHONE}} or another device so they open again without downloading.

Models come in like every other file: through the bin (`docs/mnemosyne-bin.md`). Nothing reaches the library until
the owner approves it and holds to publish.

## Formats

| Format | Suffix | What the previewer reads |
|---|---|---|
| glTF binary | `.glb` | meshes, materials, embedded textures, skins, animations |
| glTF | `.gltf` | the same; its buffers and textures embedded (`data:`) or as files beside it in a ZIP |
| FBX | `.fbx` | binary or ASCII, version 7.0 (2011) and later; meshes, materials, skins, animations; textures beside it in a ZIP |
| OBJ | `.obj` | meshes; materials from its MTL file and their textures, beside it in a ZIP |
| STL | `.stl` | binary or ASCII; one mesh, no materials or textures |
| ZIP | `.zip` | exactly one model file of the kinds above, with the files it names |

A model whose textures or MTL are separate files goes in as **one ZIP** with the model and those files together
(folders inside are fine). The model's own references are looked up only inside that ZIP, relative to the model
file. A ZIP with no model file in it is not a model (the bin treats it as any other file); a ZIP with two or more
model files is held with their names, so make one ZIP per model.

Not opened now, said plainly with the file still downloadable: glTF compressed with Draco, meshopt or KTX2/Basis,
and FBX older than 7.0. Smash Ultimate files (`.numdlb`, `.numshb`, `.nutexb`, ...) are not taken as models yet;
the plan's phase 2 (`docs/plans/2026-12-14-mnemosyne-model-viewer.md`) has the research and a proposed importer.

## Through the bin

- **Recognised** by suffix and first bytes together (`plugins/memory/models.py`): a `.glb` starts with `glTF`, an
  FBX with its binary header or an ASCII FBX comment, and so on. A file whose bytes do not match its name is
  treated as any other file.
- **Kind**: a sorter proposes a model with kind `model` (`bin_cli.py propose <id> --add --kind model ...`). A model
  file can only be kind model, and only a model file can be ("A 3D model is added as kind model." / "Only a 3D model
  file can be kind model.").
- **Review** reads the model on the server, with the standard library only, and makes a short **model card** as its
  searchable text: the format, the file inside a ZIP, and the names of its meshes, materials, textures and
  animations (up to 40 of each). Search finds a model by those names. Notes go beside it: references missing from
  the ZIP, references refused, and compression the previewer cannot open.
- **Held, not kept** ("could not be read", with the reason, its original not stored): a file that does not read as
  its format, a glTF whose geometry (its buffers) is missing from the file or named outside it, and an unsafe ZIP: a name with `..`, an absolute name
  (`/x`, `C:\x`), two files with one name, a password, compression other than ordinary (stored or deflate), more
  than 2000 files (counted from the ZIP's directory before it is parsed), more than 160 MB unpacked, or a file that
  unpacks to more than it says ("A file in this ZIP unpacks to more than it says"): each file's stream must end
  exactly at its stated size, so a ZIP built to unpack to gigabytes is caught after one byte too many.
- **Bounded**: one review handles up to 25 items while the Memory plugin waits for it, so reading a model is bounded
  whatever the file says: under a second for every file the reviews built to be slow, and memory under about 2.5
  times the largest file in a ZIP: names are looked for in at most 20,000 places per kind (5,000 per class in a binary FBX), at most 1000 values and
  references are looked at per kind,
  a glTF's lists are read to 10,000 entries, at most 100 missing or refused names are listed, an OBJ is read for
  names in its first 4 MB and its MTL files (each once, at most 16, never the OBJ itself) in their first 1 MB
  together, a text FBX in its first 64 MB without being decoded whole, and a glTF description over 64 MB (or over
  16 MB with any character beyond ASCII) is refused.
- **Published** as a source of kind model, with its original kept in `originals/bin/` and served hash-bound to its
  revision at `api/memory/library/original.model?id=<id>&revision=<revision>`. An original that changed on disk is
  refused: "The original changed; publish its new revision before opening it."

## Limits

- A file up to 64 MB in the bin and the library (as for every file).
- A ZIP of at most 2000 files that unpack to at most 160 MB.
- The previewer opens a model file up to **40 MB**, so a phone stays usable; a larger one is refused with its size,
  before it is downloaded, and **Download the model file** is offered instead.
- The previewer also refuses an OBJ, MTL, text FBX or ASCII STL of more than 40 MB or 4 million lines (once
  unpacked, inside a ZIP), a binary FBX of more than 25,000 compressed arrays or 160 MB unpacked, a glTF whose accessors would
  make more than 160 MB of geometry, and a glTF whose buffer views add up to more than 160 MB (GLTFLoader copies out
  each view it reads, so 400 views over one 30 MB region crashed the tab; an honest file's views divide its buffers
  between them): each would freeze or crash a phone's tab. An OBJ whose faces, or an FBX
  whose polygons, would draw more than 6 million triangles (counted from the file before it is built, as the loader
  reads it, an FBX's morph targets counting its indices again for each), an FBX with a polygon of more than 512
  corners that is not convex (or more than 200,000) or whose large polygons take more than 3 s to cut into
  triangles, an FBX of more than 20,000 Models or with a NURBS curve of order more than 16 or more than 50,000 curve
  points, an OBJ of more than 20,000 parts (an `o`, `g` or `usemtl` line followed by faces) or 100,000 such lines, a glTF of more than 20,000 nodes or primitives, and MTL files of more than 40 MB or 10,000 materials
  together are refused too. An STL is binary when its size is what its triangle count says, and otherwise ASCII when
  it starts with "solid" (after a byte order mark and spaces, in any case), on the server and in the previewer alike.
- **An FBX is read first by a worker** (`fbx-probe.js`, 4.74.2), off the page's thread, after the checks above: some of
  FBXLoader's work grows with how the file's objects are linked rather than with its size (Skin Clusters compared with
  every link of every Model, a skeleton bound for every pair of links, an animation curve linked into its layer again
  and again: crafted files of 150 KB to 4.6 MB held a desktop tab 16 s to more than 30 s; the skeleton bound for every
  pair is now refused first, for its bone slots, below). The worker is stopped after
  **8 seconds** and the model refused: "This model takes too long to read: the previewer stopped after 8 seconds so that
  this page stays usable. …"; the page keeps answering all the while ("Still reading the model" after 2 s). Only a file
  the worker read in time is read again on the page, so the page waits about as long as the worker took, once. An
  honest FBX of 3 to 4 million triangles (19 to 25 MB) takes 2 to 3 s in the worker on a desktop, so on a slow phone a
  model that large may be refused. A browser that cannot start a module worker reads the FBX on the page as before
  4.74.2, with every other check.
- **Draws**: a model that would take more than 20,000 draws to show is refused as made of more than 20,000 parts, in
  any format: each mesh is one draw, and a mesh of several materials one for each group of its geometry (FBXLoader
  starts a group wherever a polygon's material differs from the one before, so 100,000 triangles alternating two
  materials are 100,000 draws; a million took 0.9 s a frame).
- **Skin weights**: an FBX whose Skin Clusters bind more than 8 million vertex weights is refused. They are counted on
  their own, no longer with the polygon indices as in 4.74.1 (which made a large honest skinned model read as too
  many triangles): the worker's clock bounds the time they take, but not the tables FBXLoader keeps for them.
  Each link of a Cluster into its Skin, and of the Skin to a geometry, counts its weights again, as FBXLoader builds
  them (4.74.2).
- **Repeated links**: FBXLoader keeps every link it reads and walks each copy (a Cluster linked into its Skin 12 times
  from 64 KB made 48 million weights; an animation curve node linked into its layer 30,000 times, each of another
  type, took more than 15 s). A link is the same as another, as FBXLoader reads it, when both ends and its first
  property are (it drops the link's type and any property after the first). An exporter may repeat one (a Material
  linked to its Model again for each slot it fills: FBXLoader builds the slots from the links in order), so up to
  **64 repeats of one link and 1,000 in all** are allowed and counted one by one like any other link (weights, bones,
  rebuilds); past that an FBX is refused ("This FBX repeats the same link between two objects far more often than 3D
  programs do …"). Links of the same two objects that name different properties (a texture used as both colour and
  transparency) are not repeats.
- **Animations** (FBX, 4.74.2): FBXLoader makes a track of every link of an animation curve node into its layer, for
  every stack the layer is in, and matches each track's keys one by one, so its work grows with the keys squared
  (100,000 keys linked 65 times, 1.2 MB, held the page more than 10 minutes without a worker). Each curve's keys are
  counted and carried along its links before the file is read, binary or text, with or without the worker: more than
  **4 million keys** in tracks, more than **10 billion keys squared** summed over the tracks (65 tracks of 30,000 keys,
  58 billion, took 3.4 s on a desktop; a minute of motion capture at 30 frames a second on 60 bones is about 5
  billion), or more than 50 million steps of FBXLoader's search for each node's Model, is refused ("This FBX has more
  animation than the previewer can build …").
- **What it draws, counted once it is built** (4.74.2), in every format, in the FBX worker and again on the page before
  the first frame: the corners each mesh, line or point cloud draws, once for every instance and for every Model that
  shares its geometry, at most 6 million triangles, or 18 million corners where points and lines are drawn (each point
  or end of a line counts as one; one 2-million-triangle geometry on 19,000 FBX Models never
  finished its first frame; a glTF mesh with `EXT_mesh_gpu_instancing` the same); and **bone slots**, the bones of
  every skinned mesh's skeleton, at most **500,000** ("This model binds its meshes to more than 500,000 bones in all,
  too many for the previewer to move."). FBXLoader binds a skeleton of all of a Skin's bones to each Model of its
  geometry, and three.js updates each bone of each every frame: 8,000 meshes × 12,000 bones (9.6 MB) took 14 s to the
  first frame, 5 s a frame and 7 GB. 500,000 is about 25 ms of a desktop frame and 32 MB of matrices; an honest
  rigged character is a few meshes × 50 to 300 bones, a crowd of a hundred of them under 100,000. Bone slots are also
  counted from an FBX's links and a glTF's skins before either is read.
- **Pictures** (4.74.2): every picture a model names goes through the previewer's own loader: a glTF image by its
  uri or inside the file's buffers (GLTFLoader's own picture loader is replaced, `EXT_texture_webp` and `_avif` too),
  an MTL map, an FBX texture, inside the file or the ZIP. Each is decoded once, however many textures name it, and
  shared by them, by its address and then by its bytes (one TGA inside a 677 KB FBX, named by 40 Textures, was decoded
  40 times: the page held 11 to 16 s and 2.8 to 3.2 GB; 150 glTF images of buffer views of one 4096 × 4096 picture's
  bytes, 92 KB, crashed the tab). Its size is read from its header (PNG, JPEG, GIF, BMP, WebP, TGA) or as the browser
  reads it, before it is decoded. A picture of more than **4096 pixels a side** ("Pictures too large for the
  previewer, so not shown …"), or past **eight such pictures' pixels for the whole model** (134 million: one set of
  4K PBR maps is four or five pictures; 512 MB decoded; "Pictures past what one model may show …"), is not decoded,
  the model opens without it, and the notes list it; so is one the browser reads larger than its header said
  ("Pictures larger than their files say …"). A TGA counts twice, as three.js's TGA loader keeps its pixels in the
  page as well as on the GPU (eight of 4096 × 4096 held 724 MB of the page's own; now four at most). Past
  **512 pictures** a model's others are not fetched, and the notes say how many (20,000 in a 7.6 MB FBX never
  finished opening; an honest model names tens, a large scene a few hundred); an FBX Texture no material uses is
  never fetched. three.js puts a picture on the GPU once for every way a texture of it is set up (wrap, filters,
  flipY, mipmaps, colour space), so before the first frame every texture of one picture takes the set-up of the first
  that uses it, all but its colour space (one 4096 × 4096 picture under 108 glTF samplers had made 109 GPU textures
  and held the page 22.7 s). A picture used both as a colour map and as a data map is on the GPU twice, so it counts
  twice against the model's pixels, and past them its data-map uses are left out and listed. Pictures inside an FBX
  with no name of their own are listed by number ("picture 3 inside the model").
- **Lights**: a model with more than 16 lights of its own (3,000 FBX point lights blanked the view) is shown in the
  previewer's light alone, and the notes say so.

## The previewer

In the Library, a model's source details show **Preview model** and **Download the model file** (never "Open
original PDF"). Browse shelves has a **3D models** kind. The previewer is its own page in the Memory plugin's
reader folder: `plugins/memory/reader/model.html?id=<id>&revision=<revision>&format=<format>` (plus `&title=` and
`&eink=1`); **Back to library** returns.

- **On open** the model is fitted to the view. A progress bar says "Downloading 3.1 of 12.0 MB".
- **Move**: drag to turn around the model, pinch or the mouse wheel to zoom, two fingers or the right mouse button to
  pan. With the keyboard the view (a focusable canvas with a visible ring) takes the arrow keys to turn 15°, Shift
  and the arrows to pan, + and − to zoom, and Home to reset; a line under the view says so. **Reset view** puts the
  camera back.
- **Show wireframe** / **Hide wireframe**; **Use plain light** (even light from everywhere, to judge textures) /
  **Use studio light**.
- **Counts**: triangles, vertices, meshes, materials, textures, bones, animations, the format, the file size (and the
  unpacked size of a ZIP). They come from the parsed model, so they show even where the browser cannot draw 3D. A glTF
  mesh of several parts counts as one mesh, as the file has it; a texture counts once it holds a picture, so a refused
  or missing one is not counted. Vertices are counted as drawn: OBJ, STL and FBX models load with three vertices for
  each triangle, so the same cube shows 36 as OBJ and 24 as GLB, and a line under the counts says so for those.
- **Textures**: each with its name, size and the materials that use it. **Swap with** another texture of the model
  or an image file on this device (PNG, JPEG, WebP, GIF or BMP), then **Swap texture**; **Put back** restores the
  model's own. A swap lives in the page only: nothing is uploaded, and the stored model never changes.
- **Plain sentences** when something is missing or refused: "Missing from its file, so not shown: …", references
  refused because they point outside the file, compression it cannot open, a damaged file, or a browser without
  WebGL ("This browser cannot draw 3D here (WebGL is off or missing), so the model is not shown. What it holds is
  listed below.").
- **Battery and calm**: it draws only when something changes (a drag, a key, a toggle, a swap) and never while the
  tab is hidden. With reduced motion nothing moves on its own (no easing, no turning by itself). In the Library's
  e-ink mode it is black and white paper and draws one still frame at the end of each drag.
- **Closing** (Back to library, or leaving the page) frees the model's geometry, materials, textures and swapped
  pictures (and the blob URLs FBXLoader made of an FBX's pictures), the controls and the renderer, and gives the
  graphics context back, so a phone does not keep the memory.

## Keep on this device

**Keep on this device** stores the model file in this browser (Cache Storage, `mnemosyne-models-v1`) with its
SHA-256, asking the browser to keep it for good. The next time it opens from this device without downloading, once
it matches the SHA-256 it was kept with, and the library's when the library answers. A copy that changed is removed
(and downloaded again when the library answers: "The copy kept on this device had changed since it was kept, so it
was removed. …"); a copy with nothing to check it against is not opened until the library answers ("The copy kept on
this device cannot be checked while the library does not answer, so it was not opened. …"). **Remove from this
device** takes it away.

The previewer opened with no model (`model.html`, or **See models kept on this device** on the Library page, shown with
"2 models kept here" when there are any) lists what this device keeps: title, size, when it was kept, **Open** and
**Remove**, and the total.

When the browser will not keep it, it says so and keeps nothing: "This device's storage is full, so the model was
not kept. …" (also when the browser's estimate says it will not fit), "This browser refused to keep the model
(private browsing or a storage setting can stop it). …", and on an address that is not secure (`http://`), where
browsers have no Cache Storage, "open the library at its secure (https://) address".

**What it does not do yet:** the page itself still comes from the server. A kept model saves the download, which is
the slow part on a phone, but the previewer does not open with the server out of reach, because the app's service
worker keeps no pages (`web/sw.js`). Making the previewer itself work offline is a separate decision.

## Safety

- A model is only ever fetched from `api/memory/library/original.model` on this server, bound to the revision's
  sha256.
- Its own references (glTF `uri`, OBJ `mtllib`, MTL `map_*`, FBX texture file names) are resolved only inside the
  same stored file: the ZIP it came in, or nothing for a single file. A remote reference (`https:`, `//host`, any
  scheme but `data:`), an absolute one (`/x`, `C:/x`) or one with `..` is refused, listed by name and never loaded;
  the reader folder's strict policy (`connect-src 'self' blob: data:`) stands behind that.
- One exception, from three.js's FBX loader: it keeps only what follows the last backslash of an FBX texture's path,
  so `C:\…\textures\wood.png` (as Windows 3D programs write it) becomes `wood.png`, looked for beside the FBX inside
  the same ZIP. It still never leaves the file. An OBJ's MTL map with such a path is refused.
- The previewer makes blob URLs only as pictures (`image/png`, `jpeg`, `webp`, `gif`, `bmp`) or
  `application/octet-stream`, never HTML, SVG or script; a glTF's own declared types are rewritten to those before it
  is read. The FBX loader makes its own picture blobs from textures embedded in a binary FBX, typed by their suffix:
  PNG, JPEG, BMP, WebP, and also TIFF (which browsers do not draw) and TGA (read by three.js's TGA loader); none is
  HTML, SVG or script. An embedded TIFF or TGA in a text FBX comes as a `data:` address of that type and is refused.
- The server sends model files as an attachment, with `X-Content-Type-Options: nosniff`,
  `Content-Security-Policy: default-src 'none'; sandbox; frame-ancestors 'none'`,
  `Cross-Origin-Resource-Policy: same-origin` and `Cache-Control: private, no-store`. Plugins may answer with exactly
  these new types: `model/gltf-binary`, `model/gltf+json`, `model/obj`, `model/stl`, `application/zip` and
  `application/octet-stream` (FBX). HTML, SVG, script, plain text, images and JSON as a file stay refused
  (`server/argus_ui.py`, `PLUGIN_FILE_TYPES`).
- A ZIP is read in memory in the previewer too, by the previewer's own reader rather than fflate's `unzipSync`: its
  directory, names, password flag, compression and the 160 MB total are checked before anything is unpacked, and each
  file is unpacked 16 KB of input at a time and stopped as soon as it passes its stated size.
- No new POST route: the previewer only reads.

## Code and licences

- `plugins/memory/models.py`: recognising and inspecting models (standard library only).
- `plugins/memory/reader/model.html`, `model.css`, `model.js`: the previewer; `model-checks.js`: what it and the FBX
  probe check alike (refusals, draws, corners and bone slots drawn, polygon cutting); `fbx-probe.js`: the worker that reads an FBX first (4.74.2).
- three.js r187 (npm `three@0.187.0`, MIT) draws the model: its core, OrbitControls, the GLTF, FBX, OBJ, MTL, STL and
  TGA loaders and the fflate it bundles (MIT). `scripts/vendor-three.sh` downloads it, checks the pinned sha512 and
  sha256, copies only those files and points their `three` import at the copied build (the strict folder allows no
  import map). Notices: `plugins/memory/reader/vendor/THIRD-PARTY.md`.
- Tests: `tests/library_models_test.py` (no browser), `tests/library-models.test.js` (the whole path in a browser),
  fixtures generated by `tests/fixtures/models/make_models.py` (tiny models of our own; no third-party assets).
