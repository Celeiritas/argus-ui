# Mnemosyne model viewer: preview 3D models from the library — implementation plan

> **For agentic workers:** execute task by task. Steps use checkboxes. Tests are Linux-referenced: run them in CI (push a `ci/<name>` branch) or on {{SERVER}}, not only on Windows.

**Goal:** The owner can put 3D models (GLB/glTF, FBX, OBJ + MTL, STL) into the library through the bin, open any of them from its source details in a previewer that runs on the phone, orbit and zoom around it, read its counts (triangles, vertices, meshes, materials, textures, bones, animations, file size), swap a texture for preview only, and keep chosen models on each device so they open again without downloading.

**Owner's words (2026-12-14):** "Install a model and texture previewer inside the Mnemosyne library, so I can preview models I select to cache on my phone or other device, rotate around viewport, count tris, swap textures for preview only, etc." Use existing open-source projects, not a 3D engine of our own.

**Owner's decisions:**
1. Engine: three.js (MIT), vendored at a pinned version with checksum checks, the way `scripts/vendor-foliate.sh` vendors pdf.js. Only the files needed.
2. Formats now: GLB / glTF (embedded or sibling textures), FBX, OBJ + MTL, STL. Smash Ultimate models (`.numdlb`, `.numshb`, `.nutexb`, ...) are **phase 2**: research an optional server-side importer (findings and design below).
3. Models come in through the bin like every other file: upload or drop, a sorter proposes, the owner approves, Hold to publish. An approved model is a library source of kind `model` with its original kept and served hash-bound to its revision, like PDF and EPUB originals.
4. "Cache on my phone": **Keep on this device** stores the model and its textures in the browser; a list of what this device keeps, with sizes and **Remove**; plain words when storage is refused or full.

**Architecture:** A new `plugins/memory/models.py` (standard library only) recognises and inspects model files: format by suffix and first bytes, safe ZIP reading, the references a glTF/OBJ/MTL makes, and a short searchable "model card" text. `bin.py` takes model files in, requires kind `model` for them, and stages them with that card as their text and the file as their original. `library.py` adds the kind, the formats and `library/original.model`, which answers the checked file. The server's list of file types a plugin may answer grows by the model types only, each sent as an attachment with `nosniff` and a sandboxing policy. The previewer is a page of its own in the Memory plugin's strict open folder (`plugins/memory/reader/model.html`), beside the book reader, using vendored three.js loaders and OrbitControls; it reads a ZIP in memory (fflate, bundled with three.js) and resolves a model's references only inside that one file.

**Tech stack:** Python standard library; three.js r187 (npm `three@0.187.0`, MIT) and the fflate it bundles (MIT); plain JS modules; Cache Storage; Playwright.

## Global constraints

- Nothing reaches the library without the owner's **Approve** and **Hold to publish**; the CLI keeps no decide or publish command.
- POST stays JSON-only with the Origin / Sec-Fetch-Site checks. No new POST route: the previewer only reads.
- `PLUGIN_FILE_TYPES` (server) grows by exactly: `model/gltf-binary` (.glb), `model/gltf+json` (.gltf), `model/obj` (.obj), `model/stl` (.stl), `application/zip` (.zip) and `application/octet-stream` (.fbx, which has no registered type). Those go out `attachment` with `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox; frame-ancestors 'none'`, `Cross-Origin-Resource-Policy: same-origin`, `Cache-Control: private, no-store`. HTML, SVG, script, images and every other type stay refused (500), and a test says so for each.
- Models are never fetched from anywhere but `api/memory/library/original.model` on this server, bound to the revision's sha256. A model's own references (glTF `uri`, OBJ `mtllib`, MTL `map_*`, FBX file names) are resolved **only inside the same stored file** (the ZIP it came in, or nothing for a single file). Remote (`https:`, `//host`, any scheme but `data:`), absolute (`/x`, `C:\x`) and `..` references are refused, listed by name and never loaded; the strict folder policy (`connect-src 'self' blob: data:`) stands behind that.
- Blob URLs the previewer makes carry only `image/png|jpeg|webp|gif|bmp`, or `application/octet-stream`; never HTML, SVG or script.
- Limits: a file up to 64 MB in the bin and in the library (unchanged); a ZIP of at most 2000 files that unpack to at most 160 MB (the server holds a larger one, the previewer refuses it); the previewer opens a model file up to **40 MB** (a phone stays usable) and refuses a larger one with its size, offering the file's download instead.
- UI (docs/ux-audit-4.1.md): type 16/14/12 px, weights 400/600, 44 px targets, verb-first labels, visible focus, a keyboard path for every pointer action (SC 2.1.1), `prefers-reduced-motion` (no damping, no auto-rotate, no animated transitions), no horizontal scroll at 375 px, the Library's e-ink mode (one still frame per interaction, white paper), render on demand and nothing while the tab is hidden, GPU resources freed when the previewer closes.
- Public text uses placeholders; fixtures are tiny models generated by a committed script; no third-party or personal assets.
- VERSION 4.74.0, a CHANGELOG entry, Memory plugin 1.6.0.

## Review focus

1. **A model that names files off this server** (`https://…`, `/etc/…`, `..\..\x.png`): never fetched, listed as refused — `tests/library_models_test.py` `test_gltf_references_are_classified` and the browser check "no request leaves for a refused texture".
2. **A hostile ZIP** (`../` names, absolute names, two files with one name, encryption, a bzip2 member, a declared 1 GB member): held at review with a plain reason, original not kept; the previewer refuses the unpacked size before inflating — `test_unsafe_zips_are_held`, browser "a ZIP that would unpack past 160 MB".
3. **The file types the server sends**: the six model types pass with attachment, nosniff and the sandbox policy; HTML, SVG, JavaScript, XHTML, plain text and images are refused — `test_plugin_file_types`.
4. **An original that changed on disk** after publication: refused ("publish its new revision") — `test_model_original_is_revision_bound`.
5. **Storage refused or full** on a device: said in plain words, nothing half-kept — browser "Keep on this device when storage is full".

---

### Task 1: Vendor three.js

**Files:** Create `scripts/vendor-three.sh`, `plugins/memory/reader/vendor/three/**`. Modify `plugins/memory/reader/vendor/THIRD-PARTY.md`.

- [x] `scripts/vendor-three.sh` downloads `https://registry.npmjs.org/three/-/three-0.187.0.tgz`, checks npm's sha512 (`dist.integrity`) and a sha256, and copies only: `LICENSE`, `build/three.core.js`, `build/three.module.js`, `examples/jsm/controls/OrbitControls.js`, `examples/jsm/loaders/{GLTFLoader,FBXLoader,OBJLoader,MTLLoader,STLLoader,TGALoader}.js`, `examples/jsm/utils/{BufferGeometryUtils,SkeletonUtils}.js`, `examples/jsm/curves/{NURBSCurve,NURBSUtils}.js`, `examples/jsm/libs/fflate.module.js`.
- [x] The strict folder policy allows no inline script, so no import map: the script rewrites the bare `from 'three'` in the copied example files to the relative `build/three.module.js`, and checks that no bare import is left. Nothing else is changed. THIRD-PARTY.md says so.
- [x] Commit `Vendor three.js r187 for the model previewer`.

### Task 2: Recognise and inspect models (`models.py`)

**Files:** Create `plugins/memory/models.py`, `tests/library_models_test.py`; modify `tests/run.sh`.

**Produces:**
- `FORMATS = ('glb', 'gltf', 'fbx', 'obj', 'stl', 'zip')`, `TYPES` (format → content type above), `EXTRACTION = 'mnemosyne-model/1'`.
- `sniff(name, head, path=None) -> str | None` — `.glb` with `glTF`; `.gltf` whose first non-space byte is `{`; `.fbx` binary (`Kaydara FBX Binary`) or text (`FBXHeaderExtension` / `; FBX` near the start); `.obj` text (no NUL in the first 4 KB; a Windows COFF object has them); `.stl` binary (84 + 50·n bytes) or text (`solid`); `.zip` (`PK\x03\x04`) only when `path` is given and it holds exactly one model file. Anything else `None`.
- `inspect(path, fmt) -> dict` — `{format, inner, main, files, names{meshes, materials, textures, animations}, missing, refused, unsupported}`; `ValueError(<plain reason>)` when the file cannot be read as that format or is unsafe: a broken or encrypted ZIP, a member name with `..`, an absolute or drive path, control characters, two files with one name (case folded), a compression other than stored/deflate, more than 2000 files, more than 160 MB unpacked (declared, and checked while reading), no model or more than one, a glTF whose JSON does not parse or is not an object.
- `check(fmt, raw) -> bool` — the first-bytes check used when the original is served.
- `card(info) -> str` (searchable text: format, files, the names inside; never a damaged character) and `notes(info) -> str` (the diagnostic: missing, refused, unsupported).

- [x] Tests first (`tests/library_models_test.py`): sniff table; the fixtures inspect with their names; a glTF with `data:` buffers is complete; sibling references found inside a ZIP and missing outside; remote, absolute and `..` references refused (and no socket opened); OBJ `mtllib` and MTL `map_Kd` resolved and refused; every unsafe ZIP refused with its reason; the card passes `library.damaged()` with hostile names.
- [x] Implement; add `$PYTHON "$R/tests/library_models_test.py"` to `tests/run.sh` (memory group, and on its own as `library-models`).
- [x] Commit `Mnemosyne: recognise and inspect 3D model files`.

### Task 3: Models through the bin into the library

**Files:** Modify `plugins/memory/bin.py`, `plugins/memory/library.py`, `plugins/memory/bin_cli.py` (help text only), `tests/library_bin_test.py` (manifest version), `tests/library_models_test.py`.

- [x] `library.KINDS` + `model`; `library.FORMATS` + the six; `ORIGINAL_LIMITS` + the six suffixes at 64 MB; `model_file(db, root, sid, revision) -> (name, raw, fmt)` (a model source, a model suffix, 64 MB, the revision's sha256, `models.check`); route `library/original.model` → `(200, raw, {'type': models.TYPES[fmt], 'name': name})`.
- [x] `bin.FORMATS` + the six; `sniff` asks `models.sniff` for model suffixes (with the path, so a ZIP is looked into); `propose`: a model file is added as kind `model` and only a model file can be ("A 3D model is added as kind model." / "Only a 3D model file can be kind model."); `extract`: `models.inspect` → the card as `text.txt` (`ready`), `notes` as the diagnostic, the original kept as `bin/<sha256>.<ext>`; a `ValueError` holds it `suspect` with the reason and keeps no original (its bytes stay in the bin).
- [x] Tests: intake of each fixture and of a ZIP without a model (`other`); propose's kind rule; review and publish of the GLB (kind `model`, format `glb`, health `ready`, original stored, the search finds a mesh name); a held ZIP; `model_file` refuses a changed file, a PDF source and a wrong revision; the route's answer.
- [x] Commit `Mnemosyne: 3D models go through the bin into the library`.

### Task 4: The server sends model files, and nothing else new

**Files:** Modify `server/argus_ui.py` (`PLUGIN_FILE_TYPES`, `plugin_file_answer`); test in `tests/library_models_test.py` (a real server in the process, a temporary HOME, the Memory plugin and a fixture plugin that answers each candidate type).

- [x] PDF and EPUB keep `inline`; the model types go `attachment` with the sandboxing policy above. Refused: `text/html`, `image/svg+xml`, `text/javascript`, `application/javascript`, `application/xhtml+xml`, `text/plain`, `image/png`, `application/json` as a file.
- [x] End to end on the real server: publish the GLB through the bin, `GET api/memory/library/original.model?id&revision` → the bytes and headers; a wrong revision → 400; POSTs still refused when not JSON (415) or cross-site (403).
- [x] Commit `Server: plugins may answer with model files (attachment, nosniff, sandboxed)`.

### Task 5: Fixtures

**Files:** Create `tests/fixtures/models/make_models.py` and its outputs: `cube.glb` (a textured cube and a textured quad, two materials, two PNG textures, one animation), `cube-obj.zip` (`cube/cube.obj`, `cube/cube.mtl`, `cube/brick.png`), `cube.stl` (binary), `cube.fbx` (ASCII FBX 7.4), `expected.json` (the counts each must show). Deterministic, standard library only, a few KB each.

- [x] Commit `Tests: generated model fixtures`.

### Task 6: The previewer page

**Files:** Create `plugins/memory/reader/model.html`, `model.js`, `model.css`. Modify `plugins/memory/page.js`, `plugins/memory/page.css`.

- [x] URL `plugins/memory/reader/model.html?id=<64 hex>&revision=<64 hex>&format=<fmt>[&title=…][&eink=1]`; with no id it shows only what this device keeps.
- [x] Load: Cache Storage first (`mnemosyne-models-v1`, checked against the revision's sha256 when the server answers), else download with a progress bar and "Downloading 3.1 of 12.0 MB"; over 40 MB refused before reading the body; a ZIP read with fflate's `unzipSync` behind a filter that refuses unsafe names and more than 160 MB declared; the loader by the main file's suffix, through a `LoadingManager` whose URL modifier maps references to blob URLs of members and refuses everything else.
- [x] View: `WebGLRenderer` (low power, pixel ratio ≤ 2), fit to the model on open, OrbitControls without damping, render on demand (a change, a key, a texture) and never while hidden; e-ink renders once at the end of a drag on white; reduced motion has nothing that moves on its own.
- [x] Keyboard: the canvas is focusable (visible ring), arrows rotate 15°, Shift + arrows pan, + / − zoom, Home resets; a visible hint says so. Buttons: **Reset view**, **Show wireframe** / **Hide wireframe**, **Use plain light** / **Use studio light**, **Keep on this device** / **Remove from this device**, **Download the model file**, **Back to library**.
- [x] Counts: triangles, vertices, meshes, materials, textures, bones, animations, file size (and unpacked size for a ZIP), computed from the parsed scene, so they show without WebGL.
- [x] Textures: each with its name, size and the materials using it; **Swap with** (another texture of this model, or an image file on this device) and **Swap texture**; **Put back**. In memory only; nothing is sent.
- [x] Kept on this device: a list with title, size, date, **Open** and **Remove**, the total, and plain sentences when the browser cannot keep models (no Cache Storage), refuses, or is full (`QuotaExceededError`, or the estimate says it will not fit).
- [x] WebGL missing or lost: one sentence; counts still shown.
- [x] `dispose()` on **Back to library** and `pagehide`: geometries, materials, textures, swapped images, controls, renderer, the context, blob URLs.
- [x] Library page: **Preview model** and **Download the model file** in a model's source details (never "Open original PDF" for a non-PDF), kind filter **3D models**, "3D model" in labels and the bin's suggestions, a line "Models kept on this device" when there are any.
- [x] Commit `Mnemosyne: the model previewer`.

### Task 7: The browser check

**Files:** Create `tests/library-models.test.js`.

- [x] The whole path on the real server: the CLI drops the four fixtures and proposes them; the page approves, reviews and holds to publish; Browse shelves with 3D models; **Preview model** opens the previewer; counts equal `expected.json` for all four formats; keyboard and mouse move the camera; Reset view and Home put it back; wireframe and light; a texture swapped with the other texture and with a local file changes the pixels and **Put back** restores them, with no request sent; Keep on this device, reopened with the network refused for the file, then Remove; storage full said plainly; a refused reference never requested; a 41 MB answer and a ZIP declaring 1 GB refused; WebGL missing → sentence and counts; reduced motion; e-ink renders only at the end of a drag; hidden tab draws nothing; dispose frees the GPU; 1440 px and 375 px, 44 px targets, no sideways scroll, no page errors. If the browser has no WebGL even with `--enable-unsafe-swiftshader`, the test says so and runs every check that does not need pixels.
- [x] Commit `Tests: the model previewer in a browser`.

### Task 8: Docs and release

- [x] `docs/mnemosyne-models.md` (for the owner and sorters: formats, ZIPs, limits, what the previewer does, keeping on a device, safety, code and licences); short sections in `docs/mnemosyne-bin.md` and `docs/mnemosyne-library.md`; VERSION 4.74.0; CHANGELOG; Memory plugin 1.6.0.
- [ ] `bash scripts/check-private.sh`; the full `tests/run.sh` on spare ports.
  Not ticked: check-private finds nothing, and every check this change touches passes, but the full run in the cloud container fails in three places that fail the same way on `origin/main` there (identity_test's long header, own-origin, a memory check that is sometimes too quick). It needs a clean run in CI.

---

## Phase 2: Smash Ultimate models (research, 2026-12-14)

**What the files are.** A fighter's model folder (`fighter/<name>/model/body/c00/`) holds `model.numdlb` (Modl: which mesh object uses which material), `model.numshb` (Mesh: vertex attributes, indices, bone influences), `model.nusktb` (Skel: the bone hierarchy), `model.numatb` (Matl: shader parameters and texture slots), `model.nuhlpb` (helper bones), `model.adjb`/`.numshexb` (adjacency, extra mesh data) and textures as `*.nutexb`. Animations are `*.nuanmb` elsewhere.

**Tools found.**
- `ssbh_data_py` 0.9.1 (PyPI, 2025-10-09; Python bindings to the Rust `ssbh_data` of `ultimate-research/ssbh_lib`, MIT; wheels for CPython 3.9–3.13 on Linux, Windows, macOS). Reads and writes Modl, Mesh, Skel, Anim, Matl, Hlpb, Adj and MeshEx. It needs `numpy` and does not declare it. Checked here: installed in a scratch environment, a synthetic mesh written, read back (positions, normals, UVs, indices), a Modl entry linking it to a material, and a GLB written from those arrays with the standard library alone (`json` + `struct`), 816 bytes. So meshes, materials and the skeleton are within reach.
- It does **not** read `.nutexb` (textures). No maintained Python package for nutexb was found on PyPI (`nutexb`, `nutexb_py`, `tegra_swizzle`, `image_dds` are absent). The Rust crates exist and are MIT: `nutexb` 0.7.0 (2024-02), `tegra_swizzle` 0.4.0 (Tegra X1 block-linear tiling, 2024-08), `image_dds` 0.7.2 (BCn decoding, 2025-03). ScanMountGoat's `ultimate_tex` (MIT, GitHub releases, not on crates.io) has a command-line converter from nutexb to PNG/DDS. Writing a pure-Python decoder (deswizzle + BC1/BC3/BC5/BC7) is possible but slow and large, not a small change.
- No glTF exporter ships with `ssbh_data_py`; the conversion is ours to write (positions, normals, UV sets, indices; joints and weights from bone influences against the Skel's bind matrices; materials mapped from Matl texture slots: `Texture0` colour, `Texture4` normal, `Texture6` PRM as metalness/roughness, others left out).

**Design (an optional importer, like the DOCX one).**
- `requirements-mnemosyne-smash.txt`: `ssbh_data_py==0.9.1` and `numpy` pinned, in a dedicated environment; the server runs without them and a Smash item waits "pending" with "Smash models need the optional Smash importer on this server." (the bin's own wording style, as `NO_DOCX` does).
- Intake: a ZIP whose files include exactly one `model.numdlb` with its `.numshb` (and optionally `.nusktb`, `.numatb`, `*.nutexb`) is format `smash` (sniffed by names and the SSBH magic `HBSS` at offset 0 of each part).
- Review: `plugins/memory/smash_import.py` (imported only when present) reads the parts with `ssbh_data_py` in a subprocess with a time and memory limit (as EPUBCheck runs), writes a GLB into staging: meshes, skin, materials, and textures converted by an operator-configured `ultimate_tex` command (`ARGUS_ULTIMATE_TEX`, an argument list, no shell, 60 s per texture); without that tool the GLB has no textures and the diagnostic says so. The ZIP stays the original; the converted GLB is stored beside it as `originals/bin/<sha256-of-zip>.glb`, recorded in the revision's metadata with its own sha256, and served by `library/original.model` when the source's format is `smash`. The previewer needs no change: it opens the GLB.
- Tests: synthetic SSBH files written with `ssbh_data_py` itself (no game files in the repo, ever), skipped with a plain line when the optional package is missing, required in CI like the DOCX importer.
- Size: a new importer module (~300 lines), a requirements file, a sniff rule, a metadata field and tests. **Not small enough to fold into this change**: the texture path depends on an outside binary or a large decoder, and the skinning needs real files to check against. Recommended as its own change once the owner chooses how textures are decoded (see the questions in the report).

## Open questions for the owner

- The previewer's limit (40 MB everywhere now), or a smaller one on phones only.
- Absolute texture paths in OBJ/MTL files made on another computer (`C:\…\wood.png`): refused now; matching them by file name inside the same ZIP would show more textures. (FBX already does this: three.js's FBX loader keeps only what follows the last backslash.)
- Draco / meshopt / KTX2-compressed glTF: not opened now (said plainly; the file can be downloaded). Adding the decoders means about 1 MB more vendored code, some of it WebAssembly.
- Phase 2 texture decoding: an operator-installed `ultimate_tex` binary, a pure-Python decoder, or meshes only.
