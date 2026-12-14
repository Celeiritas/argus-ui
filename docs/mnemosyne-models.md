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
  than 2000 files, or more than 160 MB unpacked (counted while reading, not only as declared).
- **Published** as a source of kind model, with its original kept in `originals/bin/` and served hash-bound to its
  revision at `api/memory/library/original.model?id=<id>&revision=<revision>`. An original that changed on disk is
  refused: "The original changed; publish its new revision before opening it."

## Limits

- A file up to 64 MB in the bin and the library (as for every file).
- A ZIP of at most 2000 files that unpack to at most 160 MB.
- The previewer opens a model file up to **40 MB**, so a phone stays usable; a larger one is refused with its size,
  before it is downloaded, and **Download the model file** is offered instead.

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
  unpacked size of a ZIP). They come from the parsed model, so they show even where the browser cannot draw 3D.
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
  pictures, the controls and the renderer, and gives the graphics context back, so a phone does not keep the memory.

## Keep on this device

**Keep on this device** stores the model file in this browser (Cache Storage, `mnemosyne-models-v1`), asking the
browser to keep it for good. The next time it opens from this device without downloading, after a check against the
library that it is still the same revision (a changed model is dropped and downloaded again). **Remove from this
device** takes it away.

The previewer opened with no model (`model.html`, or **Models kept on this device** on the Library page, shown with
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
  scheme but `data:`), an absolute one (`/x`, `C:\x`) or one with `..` is refused, listed by name and never loaded;
  the reader folder's strict policy (`connect-src 'self' blob: data:`) stands behind that.
- The previewer makes blob URLs only as pictures (`image/png`, `jpeg`, `webp`, `gif`, `bmp`) or
  `application/octet-stream`, never HTML, SVG or script; a glTF's own declared types are rewritten to those before it
  is read.
- The server sends model files as an attachment, with `X-Content-Type-Options: nosniff`,
  `Content-Security-Policy: default-src 'none'; sandbox; frame-ancestors 'none'`,
  `Cross-Origin-Resource-Policy: same-origin` and `Cache-Control: private, no-store`. Plugins may answer with exactly
  these new types: `model/gltf-binary`, `model/gltf+json`, `model/obj`, `model/stl`, `application/zip` and
  `application/octet-stream` (FBX). HTML, SVG, script, plain text, images and JSON as a file stay refused
  (`server/argus_ui.py`, `PLUGIN_FILE_TYPES`).
- A ZIP is read in memory in the previewer too, behind the same name rules and the 160 MB limit, checked before
  anything is inflated.
- No new POST route: the previewer only reads.

## Code and licences

- `plugins/memory/models.py`: recognising and inspecting models (standard library only).
- `plugins/memory/reader/model.html`, `model.css`, `model.js`: the previewer.
- three.js r187 (npm `three@0.187.0`, MIT) draws the model: its core, OrbitControls, the GLTF, FBX, OBJ, MTL, STL and
  TGA loaders and the fflate it bundles (MIT). `scripts/vendor-three.sh` downloads it, checks the pinned sha512 and
  sha256, copies only those files and points their `three` import at the copied build (the strict folder allows no
  import map). Notices: `plugins/memory/reader/vendor/THIRD-PARTY.md`.
- Tests: `tests/library_models_test.py` (no browser), `tests/library-models.test.js` (the whole path in a browser),
  fixtures generated by `tests/fixtures/models/make_models.py` (tiny models of our own; no third-party assets).
